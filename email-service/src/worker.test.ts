import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorkerCycle, type EmailWorkerDependencies } from './worker.ts';
import { EmailProviderError } from './providers.ts';
import type { EmailServiceConfig } from './config.ts';
import type { EmailJob } from './apiClient.ts';

const config: EmailServiceConfig = {
  nodeEnv: 'test', host: '127.0.0.1', port: 8090, appUrl: 'https://cowatch.example',
  hostApiUrl: 'https://api.cowatch.example', hostApiSecret: 'x'.repeat(32),
  serviceApiSecret: 'y'.repeat(32), workerIntervalMs: 15000, workerBatchSize: 10,
  workerConcurrency: 2, defaultProvider: 'zeptomail',
  fromAddress: 'system@cowatch.grkone.in', fromName: 'CoWatch', replyToAddress: 'support@cowatch.grkone.in',
  identities: {},
  profileSenders: {
    transactional_default: 'system@cowatch.grkone.in',
    transactional_security: 'system@cowatch.grkone.in',
    transactional_invitation: 'system@cowatch.grkone.in',
    transactional_system: 'noreply@cowatch.grkone.in',
  },
  profileBindings: {
    transactional_default: 'system', transactional_security: 'system',
    transactional_invitation: 'system', transactional_system: 'noreply',
  },
  bindingProviders: {},
  zeptomailApiUrl: 'https://api.zeptomail.in/v1.1/email',
  zeptomailKeys: {},
  zeptomailApiUrls: {},
  zeptomailBounceAddresses: {},
};

function job(id: string, deliveryProfile: string, templateKey = 'ROOM_STARTED'): EmailJob {
  return {
    id, recipientEmail: 'person@example.com', templateKey,
    payload: { roomTitle: 'Movie Night', roomUrl: 'https://cowatch.example/join/room-1', body: 'Scheduled maintenance complete.' },
    deliveryProfile, attemptCount: 1, idempotencyKey: 'notify:' + id, leaseToken: 'lease:' + id,
  };
}

function dependencies(
  jobs: EmailJob[],
  overrides: Partial<EmailWorkerDependencies['api']> = {},
): { deps: EmailWorkerDependencies; sends: string[]; froms: string[]; replyTos: Array<string | undefined>; failures: Array<{ id: string; code: string; retryable: boolean }> } {
  const sends: string[] = [];
  const froms: string[] = [];
  const replyTos: Array<string | undefined> = [];
  const failures: Array<{ id: string; code: string; retryable: boolean }> = [];
  const api: EmailWorkerDependencies['api'] = {
    claimJobs: async () => jobs,
    markDispatchStarted: async () => {},
    markSent: async () => {},
    markFailed: async (item, code, retryable) => { failures.push({ id: item.id, code, retryable }); },
    heartbeat: async () => {},
    ...overrides,
  };
  const deps: EmailWorkerDependencies = {
    api,
    providers: {
      getProviderForProfile: (profile) => ({
        name: 'provider-' + profile,
        providerId: 'zeptomail' as const,
        verifyConfiguration: async () => {},
        close: async () => {},
        send: async (message) => {
          sends.push(profile + ':' + message.to);
          froms.push(message.from);
          replyTos.push(message.replyTo);
          return { accepted: true, provider: 'zeptomail', providerMessageId: 'zm-' + profile };
        },
        classifyError: (error) => error instanceof EmailProviderError
          ? error
          : new EmailProviderError('Unknown', 'UNKNOWN', true),
      }),
    },
    config,
    workerId: 'test-worker',
  };
  return { deps, sends, froms, replyTos, failures };
}

test('worker routes each job using its own delivery profile', async () => {
  const state = dependencies([
    job('1', 'transactional_invitation', 'ROOM_STARTED'),
    job('2', 'transactional_system', 'SYSTEM_ANNOUNCEMENT'),
  ]);
  await runWorkerCycle(state.deps);
  assert.deepEqual(state.sends, [
    'transactional_invitation:person@example.com',
    'transactional_system:person@example.com',
  ]);
  assert.deepEqual(state.froms, [
    '"CoWatch" <system@cowatch.grkone.in>',
    '"CoWatch" <noreply@cowatch.grkone.in>',
  ]);
  assert.deepEqual(state.replyTos, [
    'support@cowatch.grkone.in',
    'support@cowatch.grkone.in',
  ]);
  assert.equal(state.failures.length, 0);
});

test('worker rejects unsupported profile and template-profile mismatches permanently', async () => {
  const state = dependencies([
    job('3a', 'transactional_support', 'ROOM_STARTED'),
    job('3b', 'transactional_default', 'ROOM_STARTED'),
  ]);
  await runWorkerCycle(state.deps);
  assert.equal(state.sends.length, 0);
  assert.deepEqual(state.failures, [
    { id: '3a', code: 'INVALID_DELIVERY_PROFILE', retryable: false },
    { id: '3b', code: 'TEMPLATE_PROFILE_MISMATCH', retryable: false },
  ]);
});

test('unknown templates fail permanently and are never sent', async () => {
  const state = dependencies([job('3', 'transactional_default', 'UNKNOWN_TEMPLATE')]);
  await runWorkerCycle(state.deps);
  assert.equal(state.sends.length, 0);
  assert.deepEqual(state.failures, [{ id: '3', code: 'TEMPLATE_NOT_FOUND', retryable: false }]);
});

test('provider failure is classified and reported for retry', async () => {
  const state = dependencies([job('4', 'transactional_invitation')]);
  state.deps.providers.getProviderForProfile = () => ({
    name: 'mock',
    providerId: 'zeptomail' as const,
    verifyConfiguration: async () => {},
    close: async () => {},
    send: async () => { throw new EmailProviderError('temporary', 'TEMPORARY', true); },
    classifyError: (error) => error instanceof EmailProviderError
      ? error
      : new EmailProviderError('unknown', 'UNKNOWN', true),
  });
  await runWorkerCycle(state.deps);
  assert.deepEqual(state.failures, [{ id: '4', code: 'TEMPORARY', retryable: true }]);
});

test('lost success acknowledgement does not incorrectly mark an accepted email failed', async () => {
  const state = dependencies([job('5', 'transactional_invitation')], {
    markSent: async () => { throw new Error('ack timeout'); },
  });
  await runWorkerCycle(state.deps);
  assert.equal(state.sends.length, 1);
  assert.equal(state.failures.length, 0);
});
