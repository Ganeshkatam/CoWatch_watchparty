import { HostApiClient, type EmailJob } from './apiClient.ts';
import { isSupportedDeliveryProfile, type EmailServiceConfig, type DeliveryProfileId } from './config.ts';
import { EmailProviderError, EmailProviderRegistry, getDeliveryProfile } from './providers.ts';
import { isTemplateAllowedForProfile, renderEmailTemplate } from './templates.ts';

export interface EmailWorkerDependencies {
  api: Pick<HostApiClient, 'claimJobs' | 'markDispatchStarted' | 'markSent' | 'markFailed' | 'heartbeat'>;
  providers: Pick<EmailProviderRegistry, 'getProviderForProfile'>;
  config: EmailServiceConfig;
  workerId: string;
}

async function processJob(job: EmailJob, dependencies: EmailWorkerDependencies): Promise<void> {
  if (!isSupportedDeliveryProfile(job.deliveryProfile)) {
    await dependencies.api.markFailed(job, 'INVALID_DELIVERY_PROFILE', false);
    return;
  }

  const profileId = job.deliveryProfile as DeliveryProfileId;
  let rendered: ReturnType<typeof renderEmailTemplate>;
  try {
    rendered = renderEmailTemplate(job.templateKey, job.payload, dependencies.config.nodeEnv, {
      support: dependencies.config.replyToAddress || dependencies.config.identities?.support?.sender,
      rooms: dependencies.config.identities?.rooms?.sender,
      security: dependencies.config.identities?.security?.sender,
    });
  } catch {
    await dependencies.api.markFailed(job, 'INVALID_TEMPLATE_PAYLOAD', false);
    return;
  }
  if (!rendered) {
    await dependencies.api.markFailed(job, 'TEMPLATE_NOT_FOUND', false);
    return;
  }
  if (!isTemplateAllowedForProfile(job.templateKey, profileId)) {
    await dependencies.api.markFailed(job, 'TEMPLATE_PROFILE_MISMATCH', false);
    return;
  }

  let provider: ReturnType<EmailProviderRegistry['getProviderForProfile']>;
  try {
    provider = dependencies.providers.getProviderForProfile(profileId);
  } catch {
    await dependencies.api.markFailed(job, 'INVALID_PROVIDER_CONFIGURATION', false);
    return;
  }

  let providerAccepted = false;
  try {
    const profile = getDeliveryProfile(profileId, dependencies.config);
    await dependencies.api.markDispatchStarted(job);
    const result = await provider.send({
      to: job.recipientEmail,
      from: '"' + profile.fromName + '" <' + profile.fromAddress + '>',
      ...(profile.replyTo ? { replyTo: profile.replyTo } : {}),
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      idempotencyKey: job.idempotencyKey,
    });
    if (!result.accepted || !result.providerMessageId) {
      throw new EmailProviderError('Provider did not confirm message acceptance', 'PROVIDER_NOT_ACCEPTED', true);
    }
    providerAccepted = true;
    try {
      await dependencies.api.markSent(job, result.provider, result.providerMessageId);
      console.log('[EmailWorker] Delivered job ' + job.id + ' via ' + result.provider);
    } catch (error) {
      console.error('[EmailWorker] Delivery acknowledgement uncertain for job ' + job.id + ':',
        error instanceof Error ? error.message : 'UNKNOWN_ERROR');
    }
  } catch (error) {
    if (providerAccepted) return;
    const classified = provider.classifyError(error);
    console.error('[EmailWorker] Job ' + job.id + ' failed (' + classified.code + ', retryable=' + classified.retryable + ')');
    try {
      await dependencies.api.markFailed(job, classified.code, classified.retryable);
    } catch (ackError) {
      console.error('[EmailWorker] Failure acknowledgement uncertain for job ' + job.id + ':',
        ackError instanceof Error ? ackError.message : 'UNKNOWN_ERROR');
    }
  }
}
export async function runWorkerCycle(dependencies: EmailWorkerDependencies): Promise<void> {
  const startedAt = Date.now();
  try {
    const jobs = await dependencies.api.claimJobs(
      dependencies.workerId,
      dependencies.config.workerBatchSize,
    );
    let nextIndex = 0;
    const workerCount = Math.min(dependencies.config.workerConcurrency, jobs.length);
    await Promise.all(Array.from({ length: workerCount }, async () => {
      while (nextIndex < jobs.length) {
        const job = jobs[nextIndex++];
        try {
          await processJob(job, dependencies);
        } catch (error) {
          console.error('[EmailWorker] Unhandled job error ' + job.id + ':',
            error instanceof Error ? error.message : 'UNKNOWN_ERROR');
        }
      }
    }));
  } catch (error) {
    console.error('[EmailWorker] Cycle failed:', error instanceof Error ? error.message : 'UNKNOWN_ERROR');
  } finally {
    try {
      await dependencies.api.heartbeat(Date.now() - startedAt);
    } catch {
      // Health reporting must not affect queued delivery.
    }
  }
}

export function startEmailWorker(dependencies: EmailWorkerDependencies): () => Promise<void> {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;

  const schedule = (): void => {
    if (stopped) return;
    timer = setTimeout(() => {
      running = runWorkerCycle(dependencies).finally(() => {
        running = undefined;
        schedule();
      });
    }, dependencies.config.workerIntervalMs);
  };

  running = runWorkerCycle(dependencies).finally(() => {
    running = undefined;
    schedule();
  });

  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    await running;
  };
}
