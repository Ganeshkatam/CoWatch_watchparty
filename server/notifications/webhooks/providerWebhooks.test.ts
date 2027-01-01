/**
 * ZeptoMail Webhook Adapter Authentication, Normalization & Sole-Provider Test
 *
 * Verifies that:
 *   1. ZeptoMail webhook payloads normalize to canonical EmailDeliveryEvents.
 *   2. HMAC-SHA256 `producer-signature` verification and replay protection work.
 *   3. Multi-secret bearer token fallback works.
 *   4. Only the `zeptomail` adapter is registered in ProviderWebhookRouter.
 */

import crypto from 'node:crypto';
import { ZeptoMailWebhookAdapter } from './brevoWebhookAdapter.ts';
import { ProviderWebhookRouter } from './providerWebhookRouter.ts';
import { computeEmailHash } from '../suppression.ts';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`[WebhookTestAssertion] ${message}`);
  }
}

async function runProviderWebhookTests(): Promise<void> {
  console.log('=== ZeptoMail Webhook & Normalization Tests ===\n');

  const adapter = new ZeptoMailWebhookAdapter();

  // 1. Normalization of hardbounce, softbounce, feedback_loop, delivered, and ignored processed event
  console.log('Case 1: Testing ZeptoMail webhook payload normalization...');
  const hardbounceReq: any = {
    headers: {},
    body: {
      event_name: ['hardbounce'],
      webhook_request_id: 'zm-req-1',
      event_message: [
        {
          email_info: {
            email_reference: 'zm_msg_123',
            to: [{ email_address: { address: 'bounced@cowatch.grkone.in' } }],
            received_time: '2026-12-31T05:00:00.000Z',
          },
          bounce_info: {
            reason: '550 5.1.1 User unknown',
            type: 'Hard',
          },
        },
      ],
    },
  };
  const bounceEvents = adapter.normalizePayload(hardbounceReq);
  assert(bounceEvents.length === 1, 'hardbounce must normalize to 1 event');
  assert(bounceEvents[0].provider === 'zeptomail', 'provider must be zeptomail');
  assert(bounceEvents[0].providerMessageId === 'zm_msg_123', 'email_reference must map to providerMessageId');
  assert(bounceEvents[0].normalizedStatus === 'BOUNCED', 'hardbounce must map to BOUNCED');
  assert(bounceEvents[0].recipientEmail === 'bounced@cowatch.grkone.in', 'recipient email must be preserved');
  assert(bounceEvents[0].rawReason === '550 5.1.1 User unknown', 'bounce reason must be preserved');

  const softbounceReq: any = {
    headers: {},
    body: {
      event_name: ['softbounce'],
      webhook_request_id: 'zm-req-2',
      event_message: [
        {
          email_info: { email_reference: 'zm_msg_456', to: 'delayed@cowatch.grkone.in' },
          bounce_info: { reason: '452 Mailbox full' },
        },
      ],
    },
  };
  const softEvents = adapter.normalizePayload(softbounceReq);
  assert(softEvents.length === 1 && softEvents[0].normalizedStatus === 'DELIVERY_DELAYED', 'softbounce must map to DELIVERY_DELAYED');

  const complaintReq: any = {
    headers: {},
    body: {
      event_name: ['feedback_loop'],
      webhook_request_id: 'zm-req-3',
      event_message: [
        {
          email_info: { email_reference: 'zm_msg_789' },
          email_address: 'spam@cowatch.grkone.in',
        },
      ],
    },
  };
  const complaintEvents = adapter.normalizePayload(complaintReq);
  assert(complaintEvents.length === 1 && complaintEvents[0].normalizedStatus === 'COMPLAINED', 'feedback_loop must map to COMPLAINED');
  assert(complaintEvents[0].recipientEmail === 'spam@cowatch.grkone.in', 'direct email_address must be extracted');

  const processedReq: any = {
    headers: {},
    body: {
      event_name: ['processed'],
      webhook_request_id: 'zm-req-4',
      event_message: [{ email_info: { email_reference: 'zm_msg_000' } }],
    },
  };
  assert(adapter.normalizePayload(processedReq).length === 0, 'processed event must be ignored');

  const expectedHash = computeEmailHash(bounceEvents[0].recipientEmail!);
  assert(expectedHash.length === 64, 'Recipient email hash must be 64 characters');
  console.log('  PASS: ZeptoMail webhook payloads normalized correctly');

  // 2. HMAC-SHA256 producer-signature verification & replay protection
  console.log('Case 2: Testing ZeptoMail producer-signature HMAC-SHA256 verification...');
  const secret1 = 'zm_webhook_secret_one';
  const secret2 = 'zm_webhook_secret_two';
  const sigAdapter = new ZeptoMailWebhookAdapter(`${secret1},${secret2}`);
  const rawBody = JSON.stringify(hardbounceReq.body);
  const nowTs = String(Date.now());
  const sig1 = encodeURIComponent(
    crypto.createHmac('sha256', secret1).update(rawBody, 'utf8').digest('base64'),
  );
  const sig2 = crypto.createHmac('sha256', secret2).update(rawBody, 'utf8').digest('base64');

  assert(
    sigAdapter.authenticate({
      headers: { 'producer-signature': `ts=${nowTs};s=${sig1};s-algorithm=HmacSHA256` },
      rawBody,
      body: hardbounceReq.body,
      query: {},
    } as any) === true,
    'Valid URL-encoded producer-signature with secret 1 must authenticate',
  );
  assert(
    sigAdapter.authenticate({
      headers: { 'producer-signature': `ts=${nowTs};s=${sig2};s-algorithm=HmacSHA256` },
      rawBody,
      body: hardbounceReq.body,
      query: {},
    } as any) === true,
    'Valid producer-signature with secret 2 must authenticate',
  );
  assert(
    sigAdapter.authenticate({
      headers: { 'producer-signature': `ts=${nowTs};s=invalid;s-algorithm=HmacSHA256` },
      rawBody,
      body: hardbounceReq.body,
      query: {},
    } as any) === false,
    'Invalid producer-signature must be rejected',
  );
  assert(
    sigAdapter.authenticate({
      headers: { 'producer-signature': `ts=${Date.now() - 600_000};s=${sig2};s-algorithm=HmacSHA256` },
      rawBody,
      body: hardbounceReq.body,
      query: {},
    } as any) === false,
    'Expired producer-signature must be rejected',
  );
  assert(
    sigAdapter.authenticate({ headers: { authorization: `Bearer ${secret1}` }, query: {} } as any) === true,
    'Bearer token fallback must authenticate when producer-signature is absent',
  );
  assert(
    sigAdapter.authenticate({ headers: { authorization: 'Bearer wrong_secret' }, query: {} } as any) === false,
    'Invalid bearer token must be rejected',
  );
  const emptySecretAdapter = new ZeptoMailWebhookAdapter('');
  assert(
    emptySecretAdapter.authenticate({ headers: {}, query: {} } as any) === false,
    'Missing webhook secret must fail closed even outside production',
  );
  console.log('  PASS: ZeptoMail signature, fail-closed missing secret, and fallback authentication verified');

  // 3. Ensure only zeptomail route is registered (brevo, resend, smtp return 404)
  console.log('Case 3: Testing ProviderWebhookRouter rejects legacy providers...');
  const router = new ProviderWebhookRouter();
  for (const legacy of ['brevo', 'resend', 'smtp']) {
    let statusCode = 0;
    let payload: any = null;
    const res: any = {
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(body: any) {
        payload = body;
        return res;
      },
    };
    await router.handleWebhook({ params: { provider: legacy }, headers: {}, body: {} } as any, res);
    assert(statusCode === 404 && payload?.error === 'UNKNOWN_WEBHOOK_PROVIDER', `Legacy provider ${legacy} must return 404`);
  }
  console.log('  PASS: Legacy provider webhook routes return 404');

  console.log('\nAll ZeptoMail Webhook and Sole-Provider tests passed successfully!\n');
}

runProviderWebhookTests().catch((err) => {
  console.error('Provider webhook test failure:', err);
  process.exit(1);
});
