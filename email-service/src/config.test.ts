import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from './config.ts';

const baseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  APP_URL: 'http://localhost:5173',
  HOST_API_URL: 'http://127.0.0.1:8080',
  HOST_API_SECRET: 'c'.repeat(40),
  EMAIL_SERVICE_API_SECRET: 'e'.repeat(40),
  EMAIL_FROM_ADDRESS: 'accounts@example.com',
  EMAIL_PROFILE_ROOMS_SENDER: 'rooms@example.com',
  EMAIL_PROFILE_SECURITY_SENDER: 'security@example.com',
  EMAIL_PROFILE_SYSTEM_SENDER: 'notifications@example.com',
};

test('configuration validates service secrets, URLs, and bounded worker settings', () => {
  const config = loadConfig({
    ...baseEnv,
    EMAIL_WORKER_BATCH_SIZE: '12',
    EMAIL_WORKER_CONCURRENCY: '4',
    EMAIL_SMTP_PORT: '465',
    EMAIL_SMTP_SECURE: 'false',
  });
  assert.equal(config.workerBatchSize, 12);
  assert.equal(config.workerConcurrency, 4);
  assert.equal(config.smtp.secure, true);
  assert.equal(config.profileSenders.transactional_security, 'security@example.com');
});

test('production rejects insecure upstream URLs and short credentials', () => {
  assert.throws(() => loadConfig({ ...baseEnv, NODE_ENV: 'production', APP_URL: 'https://cowatch.example' }), /HOST_API_URL_REQUIRES_HTTPS/);
  assert.throws(() => loadConfig({ ...baseEnv, HOST_API_SECRET: 'short' }), /HOST_API_SECRET/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_SERVICE_API_SECRET: 'short' }), /EMAIL_SERVICE_API_SECRET/);
});

test('configuration rejects unsafe sender identities and out-of-range concurrency', () => {
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_FROM_ADDRESS: 'bad sender' }), /EMAIL_SENDER/);
  assert.throws(() => loadConfig({ ...baseEnv, EMAIL_WORKER_CONCURRENCY: '100' }), /EMAIL_WORKER_CONCURRENCY/);
});

test('defaults NODE_ENV to production when omitted', () => {
  const { NODE_ENV: _omitted, ...envWithoutNodeEnv } = baseEnv;
  assert.throws(() => loadConfig({ ...envWithoutNodeEnv, APP_URL: 'https://cowatch.example' }), /HOST_API_URL_REQUIRES_HTTPS/);
  const prodConfig = loadConfig({
    ...envWithoutNodeEnv,
    APP_URL: 'https://cowatch.example',
    HOST_API_URL: 'https://api.cowatch.example',
  });
  assert.equal(prodConfig.nodeEnv, 'production');
});

test('Brevo profiles require independent credentials and unique sender identities', () => {
  const brevoEnv = {
    ...baseEnv,
    EMAIL_PROVIDER: 'brevo',
    BREVO_API_KEY: 'default-account-key',
    BREVO_API_KEY_ROOMS: 'rooms-account-key',
    BREVO_API_KEY_SECURITY: 'security-account-key',
    BREVO_API_KEY_SYSTEM: 'system-account-key',
  };
  assert.equal(loadConfig(brevoEnv).brevoKeys.security, 'security-account-key');
  assert.throws(() => loadConfig({ ...brevoEnv, BREVO_API_KEY_SECURITY: '' }), /BREVO_API_KEY_SECURITY/);
  assert.throws(() => loadConfig({ ...brevoEnv, BREVO_API_KEY_SECURITY: 'default-account-key' }), /BREVO_API_KEYS_MUST_BE_UNIQUE/);
  assert.throws(() => loadConfig({ ...brevoEnv, EMAIL_PROFILE_SECURITY_SENDER: 'accounts@example.com' }), /EMAIL_PROFILE_SENDERS_MUST_BE_UNIQUE/);
});

test('Resend profiles validate per-profile API keys and binding provider names', () => {
  const resendConfig = loadConfig({
    ...baseEnv,
    EMAIL_PROFILE_ROOMS_BINDING: 'rooms',
    EMAIL_BINDING_ROOMS_PROVIDER: 'resend',
    RESEND_API_KEY_ROOMS: 're_test_rooms_key',
  });
  assert.equal(resendConfig.bindingProviders.rooms, 'resend');
  assert.equal(resendConfig.resendKeys.rooms, 're_test_rooms_key');
  assert.throws(() => loadConfig({
    ...baseEnv,
    EMAIL_PROFILE_ROOMS_BINDING: 'rooms',
    EMAIL_BINDING_ROOMS_PROVIDER: 'resend',
  }), /RESEND_API_KEY_ROOMS/);
  assert.throws(() => loadConfig({
    ...baseEnv,
    EMAIL_PROFILE_ROOMS_BINDING: 'rooms',
    EMAIL_BINDING_ROOMS_PROVIDER: 'resend.',
  }), /EMAIL_BINDING_PROVIDER/);
});

test('eight identities and shared provider bindings validate cleanly', () => {
  const sharedAndEight = loadConfig({
    ...baseEnv,
    EMAIL_PROVIDER: 'brevo',
    BREVO_API_KEY: 'shared-default-key',
    BREVO_API_KEY_SECURITY: 'security-key',
    BREVO_API_KEY_SYSTEM: 'system-key',
    // rooms shares the default binding intentionally (no conflicting BREVO_API_KEY_ROOMS)
    EMAIL_PROFILE_ROOMS_BINDING: 'default',
    // outbound noreply requires its own provider credentials
    EMAIL_PROFILE_NOREPLY_SENDER: 'noreply@example.com',
    EMAIL_BINDING_NOREPLY_PROVIDER: 'resend',
    RESEND_API_KEY_NOREPLY: 're_noreply_key',
    // inbound-only identities require NO outbound API keys or provider bindings
    EMAIL_PROFILE_SUPPORT_SENDER: 'support@example.com',
    EMAIL_PROFILE_FEEDBACK_SENDER: 'feedback@example.com',
    EMAIL_PROFILE_REPORT_SENDER: 'report@example.com',
  });
  assert.equal(sharedAndEight.identities.rooms?.binding, 'default');
  assert.equal(sharedAndEight.identities.noreply?.outboundCapable, true);
  assert.equal(sharedAndEight.identities.noreply?.inboundCapable, false);
  assert.equal(sharedAndEight.identities.support?.outboundCapable, false);
  assert.equal(sharedAndEight.identities.support?.inboundCapable, true);
  assert.equal(sharedAndEight.identities.report?.sender, 'report@example.com');
  assert.equal(Object.keys(sharedAndEight.identities).length, 8);
});

test('shared binding rejects conflicting credentials and accepts matching credentials', () => {
  assert.throws(() => loadConfig({
    ...baseEnv,
    EMAIL_PROVIDER: 'brevo',
    BREVO_API_KEY: 'key-a',
    BREVO_API_KEY_ROOMS: 'key-b',
    BREVO_API_KEY_SECURITY: 'security-key',
    BREVO_API_KEY_SYSTEM: 'system-key',
    EMAIL_PROFILE_ROOMS_BINDING: 'default',
  }), /BREVO_API_KEY_CONFLICT:default/);

  assert.throws(() => loadConfig({
    ...baseEnv,
    EMAIL_PROVIDER: 'resend',
    RESEND_API_KEY: 're_a',
    RESEND_API_KEY_ROOMS: 're_b',
    RESEND_API_KEY_SECURITY: 're_sec',
    RESEND_API_KEY_SYSTEM: 're_sys',
    EMAIL_PROFILE_ROOMS_BINDING: 'default',
  }), /RESEND_API_KEY_CONFLICT:default/);

  const matching = loadConfig({
    ...baseEnv,
    EMAIL_PROVIDER: 'brevo',
    BREVO_API_KEY: 'same-shared-key',
    BREVO_API_KEY_ROOMS: 'same-shared-key',
    BREVO_API_KEY_SECURITY: 'security-key',
    BREVO_API_KEY_SYSTEM: 'system-key',
    EMAIL_PROFILE_ROOMS_BINDING: 'default',
  });
  assert.equal(matching.brevoKeys.default, 'same-shared-key');
});
