import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ZEPTOMAIL_API_URL, loadConfig } from './config.ts';

const baseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  APP_URL: 'http://localhost:5173',
  HOST_API_URL: 'http://127.0.0.1:8080',
  HOST_API_SECRET: 'c'.repeat(40),
  EMAIL_SERVICE_API_SECRET: 'e'.repeat(40),
  EMAIL_PROFILE_SYSTEM_SENDER: 'system@cowatch.grkone.in',
  ZEPTOMAIL_API_KEY_SYSTEM: 'system-zeptomail-token',
  EMAIL_PROFILE_NOREPLY_SENDER: 'noreply@cowatch.grkone.in',
  ZEPTOMAIL_API_KEY_NOREPLY: 'noreply-zeptomail-token',
  EMAIL_PROFILE_ROOMS_SENDER: 'rooms@cowatch.grkone.in',
  ZEPTOMAIL_API_KEY_ROOMS: 'rooms-zeptomail-token',
};

test('configuration maps transactional profiles to noreply@, room messages to rooms@, and informational notices to system@', () => {
  const config = loadConfig({
    ...baseEnv,
    EMAIL_WORKER_BATCH_SIZE: '12',
    EMAIL_WORKER_CONCURRENCY: '4',
  });
  assert.equal(config.defaultProvider, 'zeptomail');
  assert.equal(config.zeptomailApiUrl, DEFAULT_ZEPTOMAIL_API_URL);
  assert.equal(config.workerBatchSize, 12);
  assert.equal(config.workerConcurrency, 4);
  assert.equal(config.replyToAddress, 'support@cowatch.grkone.in');

  for (const profile of ['transactional_default', 'transactional_security'] as const) {
    assert.equal(config.profileSenders[profile], 'noreply@cowatch.grkone.in');
    assert.equal(config.profileBindings[profile], 'noreply');
  }
  assert.equal(config.profileSenders.transactional_invitation, 'rooms@cowatch.grkone.in');
  assert.equal(config.profileBindings.transactional_invitation, 'rooms');
  assert.equal(config.profileSenders.transactional_system, 'system@cowatch.grkone.in');
  assert.equal(config.profileBindings.transactional_system, 'system');
  assert.equal(config.zeptomailKeys.noreply, 'noreply-zeptomail-token');
  assert.equal(config.zeptomailKeys.rooms, 'rooms-zeptomail-token');
  assert.equal(config.zeptomailKeys.system, 'system-zeptomail-token');
});

test('production rejects insecure upstream URLs and short credentials', () => {
  assert.throws(() => loadConfig({ ...baseEnv, NODE_ENV: 'production', APP_URL: 'https://cowatch.grkone.in' }), /HOST_API_URL_REQUIRES_HTTPS/);
  assert.throws(() => loadConfig({ ...baseEnv, HOST_API_SECRET: 'short' }), /HOST_API_SECRET/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_SERVICE_API_SECRET: 'short' }), /EMAIL_SERVICE_API_SECRET/);
  assert.throws(() => loadConfig({
    ...baseEnv,
    NODE_ENV: 'production',
    APP_URL: 'https://cowatch.grkone.in',
    HOST_API_URL: 'https://api.cowatch.grkone.in',
    ZEPTOMAIL_API_URL: 'http://api.zeptomail.in/v1.1/email',
  }), /ZEPTOMAIL_API_URL_REQUIRES_HTTPS/);
});

test('configuration rejects unsafe sender identities, non-zeptomail providers, and out-of-range concurrency', () => {
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_PROFILE_SYSTEM_SENDER: 'bad sender' }), /EMAIL_SENDER/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_WORKER_CONCURRENCY: '100' }), /EMAIL_WORKER_CONCURRENCY/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_PROVIDER: 'brevo' }), /EMAIL_PROVIDER/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_PROVIDER: 'resend' }), /EMAIL_PROVIDER/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_PROVIDER: 'smtp' }), /EMAIL_PROVIDER/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_BINDING_SYSTEM_PROVIDER: 'brevo' }), /EMAIL_BINDING_PROVIDER/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_BINDING_NOREPLY_PROVIDER: 'resend' }), /EMAIL_BINDING_PROVIDER/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_BINDING_SYSTEM_PROVIDER: 'smtp' }), /EMAIL_BINDING_PROVIDER/);
});

test('defaults NODE_ENV to production when omitted', () => {
  const { NODE_ENV: _omitted, ...envWithoutNodeEnv } = baseEnv;
  assert.throws(() => loadConfig({ ...envWithoutNodeEnv, APP_URL: 'https://cowatch.grkone.in' }), /HOST_API_URL_REQUIRES_HTTPS/);
  const prodConfig = loadConfig({
    ...envWithoutNodeEnv,
    APP_URL: 'https://cowatch.grkone.in',
    HOST_API_URL: 'https://api.cowatch.grkone.in',
  });
  assert.equal(prodConfig.nodeEnv, 'production');
});

test('ZeptoMail requires tokens for system@ and noreply@ and unique sender addresses', () => {
  assert.throws(() => loadConfig({ ...baseEnv, ZEPTOMAIL_API_KEY_SYSTEM: '' }), /ZEPTOMAIL_API_KEY_SYSTEM/);
  assert.throws(() => loadConfig({ ...baseEnv, ZEPTOMAIL_API_KEY_NOREPLY: '' }), /ZEPTOMAIL_API_KEY_NOREPLY/);
  assert.throws(() => loadConfig({
    ...baseEnv,
    EMAIL_PROFILE_NOREPLY_SENDER: 'system@cowatch.grkone.in',
  }), /EMAIL_PROFILE_SENDERS_MUST_BE_UNIQUE/);
});

test('enforces exactly 4 Zoho mailboxes, 2 Zoho aliases, and 2 automated ZeptoMail sender identities', () => {
  const allEight = loadConfig({
    ...baseEnv,
    EMAIL_FROM_ADDRESS: 'accounts@cowatch.grkone.in',
    EMAIL_PROFILE_SUPPORT_SENDER: 'support@cowatch.grkone.in',
    EMAIL_PROFILE_SECURITY_SENDER: 'security@cowatch.grkone.in',
    EMAIL_PROFILE_FEEDBACK_SENDER: 'feedback@cowatch.grkone.in',
    EMAIL_PROFILE_REPORT_SENDER: 'report@cowatch.grkone.in',
  });
  const identities = Object.values(allEight.identities);
  const mailboxes = identities.filter((id) => id.inboundCapable && !id.aliasOf);
  const aliases = identities.filter((id) => id.inboundCapable && Boolean(id.aliasOf));
  const automatedSenders = identities.filter((id) => id.outboundCapable && !id.inboundCapable);

  assert.equal(mailboxes.length, 4);
  assert.deepEqual(mailboxes.map((m) => m.id).sort(), ['accounts', 'rooms', 'security', 'support']);
  assert.equal(allEight.identities.rooms?.outboundCapable, true);
  assert.equal(allEight.identities.rooms?.inboundCapable, true);
  assert.equal(aliases.length, 2);
  assert.equal(allEight.identities.feedback?.aliasOf, 'support');
  assert.equal(allEight.identities.report?.aliasOf, 'security');
  assert.equal(automatedSenders.length, 2);
  assert.deepEqual(automatedSenders.map((s) => s.id).sort(), ['noreply', 'system']);
});

test('each outbound sender requires its own unique binding and unique ZeptoMail API key', () => {
  assert.throws(() => loadConfig({
    ...baseEnv,
    EMAIL_PROFILE_NOREPLY_BINDING: 'system',
    ZEPTOMAIL_API_KEY_NOREPLY: 'system-zeptomail-token',
  }), /EMAIL_PROFILE_BINDINGS_MUST_BE_UNIQUE/);

  assert.throws(() => loadConfig({
    ...baseEnv,
    ZEPTOMAIL_API_KEY_NOREPLY: 'same-reused-token',
    ZEPTOMAIL_API_KEY_SYSTEM: 'same-reused-token',
  }), /ZEPTOMAIL_API_KEYS_MUST_BE_UNIQUE/);

  assert.throws(() => loadConfig({
    ...baseEnv,
    EMAIL_PROFILE_ROOMS_BINDING: 'custom_rooms',
    ZEPTOMAIL_API_KEY_CUSTOM_ROOMS: 'token-a',
    ZEPTOMAIL_API_KEY_ROOMS: 'token-b',
  }), /ZEPTOMAIL_API_KEY_CONFLICT:custom_rooms/);
});

test('validates custom ZeptoMail API URL, bounce address, and reply-to address', () => {
  const custom = loadConfig({
    ...baseEnv,
    ZEPTOMAIL_API_URL: 'https://api.zeptomail.com/v1.1/email',
    ZEPTOMAIL_BOUNCE_ADDRESS: 'bounce@cowatch.grkone.in',
  });
  assert.equal(custom.zeptomailApiUrl, 'https://api.zeptomail.com/v1.1/email');
  assert.equal(custom.zeptomailBounceAddresses.system, 'bounce@cowatch.grkone.in');
  assert.equal(custom.zeptomailBounceAddresses.noreply, 'bounce@cowatch.grkone.in');
  assert.throws(() => loadConfig({ ...baseEnv, ZEPTOMAIL_BOUNCE_ADDRESS: 'invalid' }), /ZEPTOMAIL_BOUNCE_ADDRESS/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_REPLY_TO_ADDRESS: 'invalid' }), /EMAIL_REPLY_TO_ADDRESS/);
});
