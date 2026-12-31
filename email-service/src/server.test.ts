import test from 'node:test';
import assert from 'node:assert/strict';
import type { EmailServiceConfig } from './config.ts';
import { createEmailServiceServer, createUnconfiguredEmailServiceServer } from './server.ts';

const config: EmailServiceConfig = {
  nodeEnv: 'test', host: '127.0.0.1', port: 0, appUrl: 'https://cowatch.grkone.in',
  hostApiUrl: 'https://api.cowatch.grkone.in', hostApiSecret: 'x'.repeat(32),
  serviceApiSecret: 'y'.repeat(32), workerIntervalMs: 15000, workerBatchSize: 10,
  workerConcurrency: 5, defaultProvider: 'zeptomail',
  fromName: 'CoWatch', replyToAddress: 'support@cowatch.grkone.in',
  identities: {},
  profileSenders: {
    transactional_default: 'noreply@cowatch.grkone.in',
    transactional_security: 'security@cowatch.grkone.in',
    transactional_invitation: 'rooms@cowatch.grkone.in',
    transactional_system: 'noreply@cowatch.grkone.in',
  },
  profileBindings: {
    transactional_default: 'noreply', transactional_security: 'security',
    transactional_invitation: 'rooms', transactional_system: 'noreply',
  },
  bindingProviders: {},
  zeptomailApiUrl: 'https://api.zeptomail.in/v1.1/email',
  zeptomailKeys: {},
  zeptomailApiUrls: {},
  zeptomailBounceAddresses: {},
};

test('service API rejects unauthenticated and malformed security alert requests', async () => {
  let sent = 0;
  let capturedFrom: string | undefined;
  let capturedReplyTo: string | undefined;
  const provider = {
    name: 'zeptomail:security',
    providerId: 'zeptomail' as const,
    verifyConfiguration: async () => {},
    send: async (msg: { from: string; replyTo?: string }) => {
      sent += 1;
      capturedFrom = msg.from;
      capturedReplyTo = msg.replyTo;
      return { accepted: true, provider: 'zeptomail', providerMessageId: 'zm-security-1' };
    },
    classifyError: (error: unknown) => error,
  };
  const registry = {
    getProviderForProfile: () => provider,
  };
  const server = createEmailServiceServer(config, registry as never);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = 'http://127.0.0.1:' + address.port;

  try {
    const headHealthy = await fetch(baseUrl + '/healthz', { method: 'HEAD' });
    assert.equal(headHealthy.status, 200);
    assert.equal(await headHealthy.text(), '');

    const unauthorized = await fetch(baseUrl + '/internal/send/duplicate-signup-alert', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'person@example.com',
        attemptedAt: '2026-09-15T12:00:00.000Z',
      }),
    });
    assert.equal(unauthorized.status, 401);

    const invalid = await fetch(baseUrl + '/internal/send/duplicate-signup-alert', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + config.serviceApiSecret,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        email: 'person@example.com',
        attemptedAt: '2026-09-15T12:00:00.000Z',
        html: '<script>alert(1)</script>',
      }),
    });
    assert.equal(invalid.status, 400);
    assert.equal(sent, 0);

    const accepted = await fetch(baseUrl + '/internal/send/duplicate-signup-alert', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + config.serviceApiSecret,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        email: 'person@example.com',
        ipAddress: '192.0.2.1',
        attemptedAt: '2026-09-15T12:00:00.000Z',
      }),
    });
    assert.equal(accepted.status, 200);
    assert.deepEqual(await accepted.json(), {
      accepted: true,
      provider: 'zeptomail',
      providerMessageId: 'zm-security-1',
    });
    assert.equal(sent, 1);
    assert.equal(capturedFrom, '"CoWatch Security" <security@cowatch.grkone.in>');
    assert.equal(capturedReplyTo, undefined);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('unconfigured service server reports 503 degraded on /healthz and returns 503 for alerts', async () => {
  const server = createUnconfiguredEmailServiceServer('INVALID_CONFIGURATION:ZEPTOMAIL_API_KEY_ROOMS');
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = 'http://127.0.0.1:' + address.port;

  try {
    const headHealth = await fetch(baseUrl + '/healthz', { method: 'HEAD' });
    assert.equal(headHealth.status, 503);
    assert.equal(await headHealth.text(), '');

    const health = await fetch(baseUrl + '/healthz');
    assert.equal(health.status, 503);
    assert.deepEqual(await health.json(), {
      status: 'degraded',
      configured: false,
      reason: 'INVALID_CONFIGURATION:ZEPTOMAIL_API_KEY_ROOMS',
    });

    const alert = await fetch(baseUrl + '/internal/send/duplicate-signup-alert', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'person@example.com', attemptedAt: '2026-09-15T12:00:00.000Z' }),
    });
    assert.equal(alert.status, 503);
    assert.deepEqual(await alert.json(), {
      error: 'EMAIL_SERVICE_NOT_CONFIGURED',
      reason: 'INVALID_CONFIGURATION:ZEPTOMAIL_API_KEY_ROOMS',
    });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
