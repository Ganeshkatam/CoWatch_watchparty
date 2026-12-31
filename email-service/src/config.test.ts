import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ZEPTOMAIL_API_URL, loadConfig } from './config.ts';

const baseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  APP_URL: 'http://localhost:5173',
  HOST_API_URL: 'http://127.0.0.1:8080',
  HOST_API_SECRET: 'c'.repeat(40),
  EMAIL_SERVICE_API_SECRET: 'e'.repeat(40),
  EMAIL_FROM_ADDRESS: 'accounts@cowatch.grkone.in',
  EMAIL_PROFILE_ROOMS_SENDER: 'rooms@cowatch.grkone.in',
  EMAIL_PROFILE_SECURITY_SENDER: 'security@cowatch.grkone.in',
  EMAIL_PROFILE_SYSTEM_SENDER: 'system@cowatch.grkone.in',
  ZEPTOMAIL_API_KEY: 'default-zeptomail-token',
  ZEPTOMAIL_API_KEY_ROOMS: 'rooms-zeptomail-token',
  ZEPTOMAIL_API_KEY_SECURITY: 'security-zeptomail-token',
  ZEPTOMAIL_API_KEY_SYSTEM: 'system-zeptomail-token',
};

test('configuration validates service secrets, URLs, ZeptoMail defaults, and bounded worker settings', () => {
  const config = loadConfig({
    ...baseEnv,
    EMAIL_WORKER_BATCH_SIZE: '12',
    EMAIL_WORKER_CONCURRENCY: '4',
  });
  assert.equal(config.defaultProvider, 'zeptomail');
  assert.equal(config.zeptomailApiUrl, DEFAULT_ZEPTOMAIL_API_URL);
  assert.equal(config.workerBatchSize, 12);
  assert.equal(config.workerConcurrency, 4);
  assert.equal(config.profileSenders.transactional_security, 'security@cowatch.grkone.in');
  assert.equal(config.zeptomailKeys.security, 'security-zeptomail-token');
  assert.equal(config.replyToAddress, 'support@cowatch.grkone.in');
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
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_FROM_ADDRESS: 'bad sender' }), /EMAIL_SENDER/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_WORKER_CONCURRENCY: '100' }), /EMAIL_WORKER_CONCURRENCY/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_PROVIDER: 'brevo' }), /EMAIL_PROVIDER/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_PROVIDER: 'resend' }), /EMAIL_PROVIDER/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_PROVIDER: 'smtp' }), /EMAIL_PROVIDER/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_BINDING_ROOMS_PROVIDER: 'brevo' }), /EMAIL_BINDING_PROVIDER/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_BINDING_ROOMS_PROVIDER: 'resend' }), /EMAIL_BINDING_PROVIDER/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_BINDING_ROOMS_PROVIDER: 'smtp' }), /EMAIL_BINDING_PROVIDER/);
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

test('ZeptoMail profiles require credentials and unique sender identities', () => {
  assert.throws(() => loadConfig({ ...baseEnv, ZEPTOMAIL_API_KEY_SECURITY: '' }), /ZEPTOMAIL_API_KEY_SECURITY/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_PROFILE_SECURITY_SENDER: 'accounts@cowatch.grkone.in' }), /EMAIL_PROFILE_SENDERS_MUST_BE_UNIQUE/);

  // Reusing a single ZeptoMail Mail Agent token across distinct bindings is allowed
  const singleAgent = loadConfig({
    ...baseEnv,
    ZEPTOMAIL_API_KEY: 'shared-agent-token',
    ZEPTOMAIL_API_KEY_ROOMS: 'shared-agent-token',
    ZEPTOMAIL_API_KEY_SECURITY: 'shared-agent-token',
    ZEPTOMAIL_API_KEY_SYSTEM: 'shared-agent-token',
  });
  assert.equal(singleAgent.zeptomailKeys.default, 'shared-agent-token');
  assert.equal(singleAgent.zeptomailKeys.security, 'shared-agent-token');
});

test('eight identities and shared ZeptoMail bindings validate cleanly', () => {
  const sharedAndEight = loadConfig({
    ...baseEnv,
    ZEPTOMAIL_API_KEY: 'shared-default-key',
    ZEPTOMAIL_API_KEY_ROOMS: '',
    ZEPTOMAIL_API_KEY_SECURITY: 'security-key',
    ZEPTOMAIL_API_KEY_SYSTEM: 'system-key',
    // rooms shares the default binding intentionally
    EMAIL_PROFILE_ROOMS_BINDING: 'default',
    // outbound noreply requires its own ZeptoMail token
    EMAIL_PROFILE_NOREPLY_SENDER: 'noreply@cowatch.grkone.in',
    ZEPTOMAIL_API_KEY_NOREPLY: 'noreply-token',
    // inbound-only identities require NO outbound API keys
    EMAIL_PROFILE_SUPPORT_SENDER: 'support@cowatch.grkone.in',
    EMAIL_PROFILE_FEEDBACK_SENDER: 'feedback@cowatch.grkone.in',
    EMAIL_PROFILE_REPORT_SENDER: 'report@cowatch.grkone.in',
  });
  assert.equal(sharedAndEight.identities.rooms?.binding, 'default');
  assert.equal(sharedAndEight.identities.noreply?.outboundCapable, true);
  assert.equal(sharedAndEight.identities.noreply?.inboundCapable, false);
  assert.equal(sharedAndEight.identities.support?.outboundCapable, false);
  assert.equal(sharedAndEight.identities.support?.inboundCapable, true);
  assert.equal(sharedAndEight.identities.report?.sender, 'report@cowatch.grkone.in');
  assert.equal(Object.keys(sharedAndEight.identities).length, 8);
});

test('shared binding rejects conflicting credentials and accepts matching credentials', () => {
  assert.throws(() => loadConfig({
    ...baseEnv,
    ZEPTOMAIL_API_KEY: 'key-a',
    ZEPTOMAIL_API_KEY_ROOMS: 'key-b',
    EMAIL_PROFILE_ROOMS_BINDING: 'default',
  }), /ZEPTOMAIL_API_KEY_CONFLICT:default/);

  const matching = loadConfig({
    ...baseEnv,
    ZEPTOMAIL_API_KEY: 'same-shared-key',
    ZEPTOMAIL_API_KEY_ROOMS: 'same-shared-key',
    EMAIL_PROFILE_ROOMS_BINDING: 'default',
  });
  assert.equal(matching.zeptomailKeys.default, 'same-shared-key');
});

test('validates custom ZeptoMail API URL and bounce address', () => {
  const custom = loadConfig({
    ...baseEnv,
    ZEPTOMAIL_API_URL: 'https://api.zeptomail.com/v1.1/email',
    ZEPTOMAIL_BOUNCE_ADDRESS: 'bounce@cowatch.grkone.in',
    ZEPTOMAIL_BOUNCE_ADDRESS_SECURITY: 'sec-bounce@cowatch.grkone.in',
  });
  assert.equal(custom.zeptomailApiUrl, 'https://api.zeptomail.com/v1.1/email');
  assert.equal(custom.zeptomailBounceAddresses.default, 'bounce@cowatch.grkone.in');
  assert.equal(custom.zeptomailBounceAddresses.security, 'sec-bounce@cowatch.grkone.in');
  assert.throws(() => loadConfig({ ...baseEnv, ZEPTOMAIL_BOUNCE_ADDRESS: 'invalid' }), /ZEPTOMAIL_BOUNCE_ADDRESS/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_REPLY_TO_ADDRESS: 'invalid' }), /EMAIL_REPLY_TO_ADDRESS/);
});
