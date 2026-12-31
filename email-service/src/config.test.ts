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
  EMAIL_PROFILE_SECURITY_SENDER: 'security@cowatch.grkone.in',
  ZEPTOMAIL_API_KEY_SECURITY: 'security-zeptomail-token',
  EMAIL_PROFILE_ROOMS_SENDER: 'rooms@cowatch.grkone.in',
  ZEPTOMAIL_API_KEY_ROOMS: 'rooms-zeptomail-token',
  EMAIL_PROFILE_NOREPLY_SENDER: 'noreply@cowatch.grkone.in',
  ZEPTOMAIL_API_KEY_NOREPLY: 'noreply-zeptomail-token',
};

test('configuration maps each delivery profile to its dedicated identity and unique key', () => {
  const config = loadConfig({
    ...baseEnv,
    EMAIL_WORKER_BATCH_SIZE: '12',
    EMAIL_WORKER_CONCURRENCY: '4',
  });
  assert.equal(config.defaultProvider, 'zeptomail');
  assert.equal(config.zeptomailApiUrl, DEFAULT_ZEPTOMAIL_API_URL);
  assert.equal(config.workerBatchSize, 12);
  assert.equal(config.workerConcurrency, 4);
  assert.equal(config.replyToAddress, undefined);

  assert.equal(config.profileSenders.transactional_default, 'noreply@cowatch.grkone.in');
  assert.equal(config.profileBindings.transactional_default, 'noreply');
  assert.equal(config.profileSenders.transactional_security, 'security@cowatch.grkone.in');
  assert.equal(config.profileBindings.transactional_security, 'security');
  assert.equal(config.profileSenders.transactional_invitation, 'rooms@cowatch.grkone.in');
  assert.equal(config.profileBindings.transactional_invitation, 'rooms');
  assert.equal(config.profileSenders.transactional_system, 'noreply@cowatch.grkone.in');
  assert.equal(config.profileBindings.transactional_system, 'noreply');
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
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_BINDING_ROOMS_PROVIDER: 'smtp' }), /EMAIL_BINDING_PROVIDER/);
});

test('auto-configures NODE_ENV, HOST, and PORT when omitted or blank and honors platform PORT', () => {
  const { NODE_ENV: _omitted, ...envWithoutNodeEnv } = baseEnv;
  assert.throws(() => loadConfig({ ...envWithoutNodeEnv, APP_URL: 'https://cowatch.grkone.in' }), /HOST_API_URL_REQUIRES_HTTPS/);
  const prodConfig = loadConfig({
    ...envWithoutNodeEnv,
    HOST: '   ',
    PORT: '',
    APP_URL: 'https://cowatch.grkone.in',
    HOST_API_URL: 'https://api.cowatch.grkone.in',
  });
  assert.equal(prodConfig.nodeEnv, 'production');
  assert.equal(prodConfig.host, '0.0.0.0');
  assert.equal(prodConfig.port, 8090);

  const renderConfig = loadConfig({
    ...envWithoutNodeEnv,
    PORT: '10000',
    APP_URL: 'https://cowatch.grkone.in',
    HOST_API_URL: 'https://api.cowatch.grkone.in',
  });
  assert.equal(renderConfig.port, 10000);
});

test('all 8 identities require their own dedicated ZeptoMail API key and unique binding', () => {
  const allEightEnv: NodeJS.ProcessEnv = {
    ...baseEnv,
    EMAIL_PROFILE_ACCOUNTS_SENDER: 'accounts@cowatch.grkone.in',
    ZEPTOMAIL_API_KEY_ACCOUNTS: 'accounts-zeptomail-token',
    EMAIL_PROFILE_SUPPORT_SENDER: 'support@cowatch.grkone.in',
    ZEPTOMAIL_API_KEY_SUPPORT: 'support-zeptomail-token',
    EMAIL_PROFILE_FEEDBACK_SENDER: 'feedback@cowatch.grkone.in',
    ZEPTOMAIL_API_KEY_FEEDBACK: 'feedback-zeptomail-token',
    EMAIL_PROFILE_REPORT_SENDER: 'report@cowatch.grkone.in',
    ZEPTOMAIL_API_KEY_REPORT: 'report-zeptomail-token',
  };
  const loaded = loadConfig(allEightEnv);
  assert.equal(Object.keys(loaded.identities).length, 8);
  assert.equal(Object.keys(loaded.bindingProviders).length, 8);
  assert.equal(loaded.replyToAddress, 'support@cowatch.grkone.in');
  assert.equal(new Set(Object.values(loaded.zeptomailKeys)).size, 8);
  for (const id of Object.values(loaded.identities)) {
    assert.equal(id.outboundCapable, true);
  }

  assert.throws(() => loadConfig({ ...allEightEnv, ZEPTOMAIL_API_KEY_FEEDBACK: '' }), /ZEPTOMAIL_API_KEY_FEEDBACK/);
  assert.throws(() => loadConfig({ ...allEightEnv, ZEPTOMAIL_API_KEY_REPORT: '' }), /ZEPTOMAIL_API_KEY_REPORT/);
  assert.throws(() => loadConfig({
    ...allEightEnv,
    EMAIL_PROFILE_NOREPLY_BINDING: 'system',
    ZEPTOMAIL_API_KEY_NOREPLY: 'system-zeptomail-token',
  }), /EMAIL_PROFILE_BINDINGS_MUST_BE_UNIQUE/);
  assert.throws(() => loadConfig({
    ...allEightEnv,
    ZEPTOMAIL_API_KEY_NOREPLY: 'system-zeptomail-token',
  }), /ZEPTOMAIL_API_KEYS_MUST_BE_UNIQUE/);
  assert.throws(() => loadConfig({
    ...allEightEnv,
    EMAIL_PROFILE_ROOMS_BINDING: 'custom_rooms',
    ZEPTOMAIL_API_KEY_CUSTOM_ROOMS: 'token-a',
    ZEPTOMAIL_API_KEY_ROOMS: 'token-b',
  }), /ZEPTOMAIL_API_KEY_CONFLICT:custom_rooms/);
  assert.throws(() => loadConfig({
    ...allEightEnv,
    EMAIL_PROFILE_NOREPLY_SENDER: 'system@cowatch.grkone.in',
  }), /EMAIL_PROFILE_SENDERS_MUST_BE_UNIQUE/);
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
