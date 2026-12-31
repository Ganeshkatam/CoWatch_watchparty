import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { loadConfig, loadLocalEnv, type EmailServiceConfig } from './config.ts';
import { HostApiClient } from './apiClient.ts';
import { EmailProviderRegistry } from './providers.ts';
import { createEmailServiceServer, createUnconfiguredEmailServiceServer } from './server.ts';
import { startEmailWorker } from './worker.ts';

function resolveBindAddress(): { host: string; port: number } {
  const host = process.env.HOST?.trim() || '0.0.0.0';
  const rawPort = Number(process.env.PORT);
  const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 8090;
  return { host, port };
}

async function listen(server: Server, port: number, host: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
}

async function main(): Promise<void> {
  loadLocalEnv();
  if (!process.env.NODE_ENV?.trim()) {
    process.env.NODE_ENV = 'production';
  }

  let config: EmailServiceConfig | null = null;
  let configError: string | null = null;
  try {
    config = loadConfig();
  } catch (error: unknown) {
    configError = error instanceof Error ? error.message : 'INVALID_CONFIGURATION';
  }

  let server: Server;
  let providers: EmailProviderRegistry | null = null;
  let workerStop: (() => Promise<void>) | null = null;

  if (!config) {
    const { host, port } = resolveBindAddress();
    console.warn('[EmailService] Starting in degraded unconfigured mode:', configError);
    server = createUnconfiguredEmailServiceServer(configError || 'INVALID_CONFIGURATION');
    await listen(server, port, host);
    console.log('[EmailService] Degraded listener active on ' + host + ':' + port);
  } else {
    providers = new EmailProviderRegistry(config);
    const api = new HostApiClient(config);

    try {
      await providers.validateConfiguredProviders();
      server = createEmailServiceServer(config, providers);
      await listen(server, config.port, config.host);
    } catch (error) {
      await providers.close();
      throw error;
    }

    workerStop = startEmailWorker({
      api,
      providers,
      config,
      workerId: 'email-service-' + randomUUID(),
    });
    console.log('[EmailService] Listening on ' + config.host + ':' + config.port);
  }

  let shutdown: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    if (shutdown) return shutdown;
    shutdown = (async () => {
      console.log('[EmailService] Graceful shutdown started');
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (workerStop) await workerStop();
      if (providers) await providers.close();
      console.log('[EmailService] Shutdown complete');
    })();
    return shutdown;
  };

  process.once('SIGTERM', () => { void stop(); });
  process.once('SIGINT', () => { void stop(); });
}

main().catch((error: unknown) => {
  console.error('[EmailService] Startup failed:', error instanceof Error ? error.message : 'UNKNOWN_ERROR');
  process.exitCode = 1;
});
