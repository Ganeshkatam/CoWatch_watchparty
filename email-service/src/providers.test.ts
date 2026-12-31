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
  EMAIL_FROM_ADDRESS: 'accounts@cowatch.grkone.in',
  EMAIL_PROFILE_ROOMS_SENDER: 'rooms@cowatch.grkone.in',
  EMAIL_PROFILE_SECURITY_SENDER: 'security@cowatch.grkone.in',
  EMAIL_PROFILE_SYSTEM_SENDER: 'system@cowatch.grkone.in',
  EMAIL_FROM_NAME: 'CoWatch',
  ZEPTOMAIL_API_KEY: 'default-zeptomail-token',
  ZEPTOMAIL_API_KEY_ROOMS: 'rooms-zeptomail-token',
  ZEPTOMAIL_API_KEY_SECURITY: 'security-zeptomail-token',
  ZEPTOMAIL_API_KEY_SYSTEM: 'system-zeptomail-token',
};

const message = {
  to: 'person@example.com',
  from: '"CoWatch" <accounts@cowatch.grkone.in>',
  subject: 'Contract test',
  html: '<p>Test</p>',
  text: 'Test',
  idempotencyKey: 'contract-test-1',
};

test('ZeptoMailEmailProvider satisfies send contract in dry-run mode', async () => {
  const config = loadConfig(baseEnv);
  const zeptomail = new ZeptoMailEmailProvider(config, 'zeptomail:default', '');
  const result = await zeptomail.send(message);
  assert.equal(result.accepted, true);
  assert.equal(result.provider, 'zeptomail');
  assert.equal(result.providerMessageId, 'dry-run:zeptomail:contract-test-1');
});

test('ZeptoMail error classification distinguishes retryable and permanent failures', () => {
  const config = loadConfig(baseEnv);
  const zeptomail = new ZeptoMailEmailProvider(config, 'zeptomail:default', '');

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

  const result = await provider.send({ ...message, replyTo: 'support@cowatch.grkone.in' });
  assert.equal(result.accepted, true);
  assert.equal(result.provider, 'zeptomail');
  assert.equal(result.providerMessageId, 'zm_req_12345');
  assert.equal(capturedUrl, 'https://api.zeptomail.in/v1.1/email');
  assert.equal(capturedAuth, 'Zoho-enczapikey rooms-zeptomail-token');
  assert.deepEqual(capturedBody.from, { address: 'accounts@cowatch.grkone.in', name: 'CoWatch' });
  assert.deepEqual(capturedBody.to, [{ email_address: { address: 'person@example.com' } }]);
  assert.deepEqual(capturedBody.reply_to, [{ address: 'support@cowatch.grkone.in' }]);
  assert.equal(capturedBody.bounce_address, 'bounce@cowatch.grkone.in');
  assert.equal(capturedBody.client_reference, 'contract-test-1');
  assert.equal(capturedBody.htmlbody, '<p>Test</p>');
  assert.equal(capturedBody.textbody, 'Test');
  await registry.close();
});

test('ZeptoMailEmailProvider does not double-prefix Zoho-enczapikey tokens', async () => {
  const config = loadConfig({
    ...baseEnv,
    ZEPTOMAIL_API_KEY: 'Zoho-enczapikey already-prefixed-token',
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

test('each delivery profile uses only its own ZeptoMail credentials', async () => {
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
    'transactional_invitation',
    'transactional_security',
    'transactional_system',
  ] as const;
  const providers = profiles.map((profile) => registry.getProviderForProfile(profile));
  assert.deepEqual(providers.map((provider) => provider.name), [
    'zeptomail:default',
    'zeptomail:rooms',
    'zeptomail:security',
    'zeptomail:system',
  ]);
  assert.equal(new Set(providers).size, 4);
  for (const provider of providers) await provider.send(message);
  assert.deepEqual(authHeaders, [
    'Zoho-enczapikey default-zeptomail-token',
    'Zoho-enczapikey rooms-zeptomail-token',
    'Zoho-enczapikey security-zeptomail-token',
    'Zoho-enczapikey system-zeptomail-token',
  ]);
  await registry.close();
});

test('shared binding reuses a single cached provider instance across identities', async () => {
  const config = loadConfig({
    ...baseEnv,
    ZEPTOMAIL_API_KEY_ROOMS: '',
    EMAIL_PROFILE_ROOMS_BINDING: 'default',
  });
  const registry = new EmailProviderRegistry(config);
  const defaultProvider = registry.getProviderForProfile('transactional_default');
  const roomsProvider = registry.getProviderForProfile('transactional_invitation');
  const securityProvider = registry.getProviderForProfile('transactional_security');
  assert.equal(defaultProvider, roomsProvider);
  assert.notEqual(defaultProvider, securityProvider);
  assert.equal(getDeliveryProfile('transactional_invitation', config).fromAddress, 'rooms@cowatch.grkone.in');
  for (const id of [
    'transactional_default',
    'transactional_invitation',
    'transactional_security',
    'transactional_system',
  ] as const) {
    assert.equal(getDeliveryProfile(id, config).replyTo, 'support@cowatch.grkone.in');
  }
  await registry.close();
});

test('inbound-only identities cannot be used for outbound dispatch while noreply can', async () => {
  const config = loadConfig({
    ...baseEnv,
    EMAIL_PROFILE_SUPPORT_SENDER: 'support@cowatch.grkone.in',
    EMAIL_PROFILE_NOREPLY_SENDER: 'noreply@cowatch.grkone.in',
    ZEPTOMAIL_API_KEY_NOREPLY: 'noreply-token',
  });
  const registry = new EmailProviderRegistry(config);
  assert.throws(
    () => registry.getProviderForIdentity('support'),
    { code: 'INBOUND_ONLY_IDENTITY' },
  );
  const noreplyProvider = registry.getProviderForIdentity('noreply');
  assert.equal(noreplyProvider.providerId, 'zeptomail');
  assert.equal(noreplyProvider.name, 'zeptomail:noreply');
  await registry.validateConfiguredProviders();
  await registry.close();
});

test('provider failures retain typed retry semantics', () => {
  const error = new EmailProviderError('Temporary', 'TEMPORARY', true);
  assert.equal(error.code, 'TEMPORARY');
  assert.equal(error.retryable, true);
});
