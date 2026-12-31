import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from './config.ts';
import {
  EmailProviderError,
  EmailProviderRegistry,
  ZeptoMailEmailProvider,
  getDeliveryProfile,
} from './providers.ts';

const baseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  APP_URL: 'https://cowatch.grkone.in',
  HOST_API_URL: 'https://api.cowatch.grkone.in',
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
  EMAIL_PROFILE_SUPPORT_SENDER: 'support@cowatch.grkone.in',
  ZEPTOMAIL_API_KEY_SUPPORT: 'support-zeptomail-token',
  EMAIL_FROM_NAME: 'CoWatch',
};

const message = {
  to: 'person@example.com',
  from: '"CoWatch" <system@cowatch.grkone.in>',
  subject: 'Contract test',
  html: '<p>Test</p>',
  text: 'Test',
  idempotencyKey: 'contract-test-1',
};

test('ZeptoMailEmailProvider satisfies send contract in dry-run mode', async () => {
  const config = loadConfig(baseEnv);
  const zeptomail = new ZeptoMailEmailProvider(config, 'zeptomail:system', '');
  const result = await zeptomail.send(message);
  assert.equal(result.accepted, true);
  assert.equal(result.provider, 'zeptomail');
  assert.equal(result.providerMessageId, 'dry-run:zeptomail:contract-test-1');
});

test('ZeptoMail error classification distinguishes retryable and permanent failures', () => {
  const config = loadConfig(baseEnv);
  const zeptomail = new ZeptoMailEmailProvider(config, 'zeptomail:system', '');

  assert.equal(zeptomail.classifyError({ status: 408 }).code, 'ZEPTOMAIL_TRANSIENT_408');
  assert.equal(zeptomail.classifyError({ status: 408 }).retryable, true);

  assert.equal(zeptomail.classifyError({ status: 429 }).code, 'ZEPTOMAIL_TRANSIENT_429');
  assert.equal(zeptomail.classifyError({ status: 429 }).retryable, true);

  assert.equal(zeptomail.classifyError({ status: 401 }).code, 'ZEPTOMAIL_AUTH_401');
  assert.equal(zeptomail.classifyError({ status: 401 }).retryable, false);

  assert.equal(zeptomail.classifyError({ status: 403 }).code, 'ZEPTOMAIL_AUTH_403');
  assert.equal(zeptomail.classifyError({ status: 403 }).retryable, false);

  assert.equal(zeptomail.classifyError({ status: 400 }).code, 'ZEPTOMAIL_PAYLOAD_400');
  assert.equal(zeptomail.classifyError({ status: 400 }).retryable, false);

  assert.equal(zeptomail.classifyError({ status: 500 }).code, 'ZEPTOMAIL_TRANSIENT_FAILURE');
  assert.equal(zeptomail.classifyError({ status: 500 }).retryable, true);
});

test('ZeptoMailEmailProvider sends REST v1.1 payload with Zoho-enczapikey authorization', async () => {
  const config = loadConfig({
    ...baseEnv,
    ZEPTOMAIL_API_URL: 'https://api.zeptomail.in/v1.1/email',
    ZEPTOMAIL_BOUNCE_ADDRESS: 'bounce@cowatch.grkone.in',
  });
  let capturedUrl = '';
  let capturedAuth = '';
  let capturedBody: Record<string, unknown> = {};
  const fetcher: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedAuth = new Headers(init?.headers).get('authorization') || '';
    capturedBody = JSON.parse(String(init?.body || '{}'));
    return new Response(JSON.stringify({
      data: [{ code: 'EM_104', message: 'Email request received' }],
      message: 'OK',
      request_id: 'zm_req_12345',
    }), { status: 201, headers: { 'content-type': 'application/json' } });
  };
  const registry = new EmailProviderRegistry(config, fetcher);
  const provider = registry.getProviderForProfile('transactional_invitation');
  assert.equal(provider.providerId, 'zeptomail');
  assert.equal(provider.name, 'zeptomail:rooms');

  const result = await provider.send({ ...message, from: '"CoWatch Rooms" <rooms@cowatch.grkone.in>', replyTo: 'rooms@cowatch.grkone.in' });
  assert.equal(result.accepted, true);
  assert.equal(result.provider, 'zeptomail');
  assert.equal(result.providerMessageId, 'zm_req_12345');
  assert.equal(capturedUrl, 'https://api.zeptomail.in/v1.1/email');
  assert.equal(capturedAuth, 'Zoho-enczapikey rooms-zeptomail-token');
  assert.deepEqual(capturedBody.from, { address: 'rooms@cowatch.grkone.in', name: 'CoWatch Rooms' });
  assert.deepEqual(capturedBody.to, [{ email_address: { address: 'person@example.com' } }]);
  assert.deepEqual(capturedBody.reply_to, [{ address: 'rooms@cowatch.grkone.in' }]);
  assert.equal(capturedBody.bounce_address, 'bounce@cowatch.grkone.in');
  assert.equal(capturedBody.client_reference, 'contract-test-1');
  assert.equal(capturedBody.htmlbody, '<p>Test</p>');
  assert.equal(capturedBody.textbody, 'Test');
  await registry.close();
});

test('ZeptoMailEmailProvider does not double-prefix Zoho-enczapikey tokens', async () => {
  const config = loadConfig({
    ...baseEnv,
    ZEPTOMAIL_API_KEY_NOREPLY: 'Zoho-enczapikey already-prefixed-token',
  });
  let capturedAuth = '';
  const fetcher: typeof fetch = async (_input, init) => {
    capturedAuth = new Headers(init?.headers).get('authorization') || '';
    return new Response(JSON.stringify({ request_id: 'zm_req_prefixed' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const registry = new EmailProviderRegistry(config, fetcher);
  await registry.getProviderForProfile('transactional_default').send(message);
  assert.equal(capturedAuth, 'Zoho-enczapikey already-prefixed-token');
  await registry.close();
});

test('each delivery profile uses its own dedicated ZeptoMail identity and API key', async () => {
  const config = loadConfig(baseEnv);
  const authHeaders: string[] = [];
  const fetcher: typeof fetch = async (_input, init) => {
    authHeaders.push(new Headers(init?.headers).get('authorization') || '');
    return new Response(JSON.stringify({ request_id: 'zm-msg-' + authHeaders.length }), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    });
  };
  const registry = new EmailProviderRegistry(config, fetcher);
  const profiles = [
    'transactional_default',
    'transactional_security',
    'transactional_invitation',
    'transactional_system',
  ] as const;
  const providers = profiles.map((profile) => registry.getProviderForProfile(profile));
  assert.deepEqual(providers.map((p) => p.name), [
    'zeptomail:noreply',
    'zeptomail:security',
    'zeptomail:rooms',
    'zeptomail:noreply',
  ]);
  assert.equal(new Set(providers).size, 3);

  assert.equal(getDeliveryProfile('transactional_default', config).fromAddress, 'noreply@cowatch.grkone.in');
  assert.equal(getDeliveryProfile('transactional_default', config).replyTo, 'support@cowatch.grkone.in');
  assert.equal(getDeliveryProfile('transactional_security', config).fromAddress, 'security@cowatch.grkone.in');
  assert.equal(getDeliveryProfile('transactional_security', config).replyTo, undefined);
  assert.equal(getDeliveryProfile('transactional_invitation', config).fromAddress, 'rooms@cowatch.grkone.in');
  assert.equal(getDeliveryProfile('transactional_invitation', config).replyTo, undefined);
  assert.equal(getDeliveryProfile('transactional_system', config).fromAddress, 'noreply@cowatch.grkone.in');
  assert.equal(getDeliveryProfile('transactional_system', config).replyTo, 'support@cowatch.grkone.in');
  assert.equal(config.identities.system?.inboundCapable, false);

  for (const provider of providers) await provider.send(message);
  assert.deepEqual(authHeaders, [
    'Zoho-enczapikey noreply-zeptomail-token',
    'Zoho-enczapikey security-zeptomail-token',
    'Zoho-enczapikey rooms-zeptomail-token',
    'Zoho-enczapikey noreply-zeptomail-token',
  ]);
  await registry.close();
});

test('all 8 identities resolve independent ZeptoMail provider instances', async () => {
  const config = loadConfig({
    ...baseEnv,
    EMAIL_PROFILE_ACCOUNTS_SENDER: 'accounts@cowatch.grkone.in',
    ZEPTOMAIL_API_KEY_ACCOUNTS: 'accounts-zeptomail-token',
    EMAIL_PROFILE_FEEDBACK_SENDER: 'feedback@cowatch.grkone.in',
    ZEPTOMAIL_API_KEY_FEEDBACK: 'feedback-zeptomail-token',
    EMAIL_PROFILE_REPORT_SENDER: 'report@cowatch.grkone.in',
    ZEPTOMAIL_API_KEY_REPORT: 'report-zeptomail-token',
  });
  const registry = new EmailProviderRegistry(config);
  const ids = ['accounts', 'support', 'security', 'rooms', 'feedback', 'report', 'system', 'noreply'] as const;
  const instances = ids.map((id) => registry.getProviderForIdentity(id));
  assert.equal(new Set(instances).size, 8);
  assert.deepEqual(instances.map((p) => p.name), ids.map((id) => 'zeptomail:' + id));
  await registry.validateConfiguredProviders();
  await registry.close();
});

test('provider failures retain typed retry semantics', () => {
  const error = new EmailProviderError('Temporary', 'TEMPORARY', true);
  assert.equal(error.code, 'TEMPORARY');
  assert.equal(error.retryable, true);
});
