import { ZeptoMailWebhookAdapter } from './webhooks/brevoWebhookAdapter.ts';
import { DeliveryStateService, type DeliveryStateStore } from './deliveryStateService.ts';
import type { ProviderDeliveryStatus } from './notificationTypes.ts';
import { computeEmailHash } from './suppression.ts';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error('[ZeptoMailWebhookTest] ' + message);
}

async function runZeptoMailWebhookTests(): Promise<void> {
  const recordedEvents = new Set<string>();
  const outboxUpdates: Array<{ id: string; status: string; provider?: string }> = [];
  const recordedSuppressions: Array<{ emailHash: string; reason: string; source?: string }> = [];

  const mockStore: Partial<DeliveryStateStore> = {
    async recordWebhookEventIdempotent(provider: string, eventId: string, _eventType: string): Promise<boolean> {
      const key = provider + ':' + eventId;
      if (recordedEvents.has(key)) return false;
      recordedEvents.add(key);
      return true;
    },
    async updateDeliveryStatusByProviderMessageId(
      providerMessageId: string,
      status: ProviderDeliveryStatus,
      _timestamp?: Date,
      provider?: string,
    ): Promise<boolean> {
      outboxUpdates.push({ id: providerMessageId, status, provider });
      return true;
    },
    async recordEmailSuppression(
      emailHash: string,
      reason: 'bounced' | 'complained' | 'manual',
      source?: string,
    ): Promise<void> {
      recordedSuppressions.push({ emailHash, reason, source });
    },
  };

  const adapter = new ZeptoMailWebhookAdapter();
  const deliveryService = new DeliveryStateService(mockStore);
  const messageId = 'zm-message-1';
  const deliveredRequest = {
    headers: {},
    body: {
      event_name: ['delivered'],
      webhook_request_id: 'zm-evt-delivered-1',
      event_message: [
        {
          email_info: {
            email_reference: messageId,
            to: [{ email_address: { address: 'recipient@cowatch.grkone.in' } }],
            received_time: new Date().toISOString(),
          },
        },
      ],
    },
  };
  const deliveredEvents = adapter.normalizePayload(deliveredRequest as never);
  assert(deliveredEvents.length === 1, 'Delivered event must normalize');
  assert(deliveredEvents[0].provider === 'zeptomail', 'Canonical provider must be zeptomail');
  assert(deliveredEvents[0].providerMessageId === messageId, 'Provider message ID must be retained');
  assert(deliveredEvents[0].normalizedStatus === 'DELIVERED', 'Delivered event must map to DELIVERED');

  const delivered = await deliveryService.processDeliveryEvent(deliveredEvents[0]);
  assert(delivered.status === 'processed', 'Delivered event must process');
  assert(
    outboxUpdates.some((row) => row.id === messageId && row.status === 'DELIVERED' && row.provider === 'zeptomail'),
    'Delivery update must correlate by canonical provider and message ID',
  );

  const duplicate = await deliveryService.processDeliveryEvent(deliveredEvents[0]);
  assert(duplicate.status === 'duplicate_ignored', 'Duplicate webhook event must be ignored');

  const bouncedRequest = {
    headers: {},
    body: {
      event_name: ['hardbounce'],
      webhook_request_id: 'zm-evt-bounce-1',
      event_message: [
        {
          email_info: {
            email_reference: 'zm-bounce-message-1',
            to: 'invalid-user@external-bounce.com',
            received_time: new Date().toISOString(),
          },
          bounce_info: {
            reason: '550 5.1.1 User unknown',
          },
        },
      ],
    },
  };
  const bounceEvents = adapter.normalizePayload(bouncedRequest as never);
  assert(bounceEvents.length === 1, 'Hardbounce event must normalize');
  assert(bounceEvents[0].normalizedStatus === 'BOUNCED', 'Hardbounce must map to BOUNCED');

  const bounce = await deliveryService.processDeliveryEvent(bounceEvents[0]);
  assert(bounce.status === 'processed', 'Bounce event must process');
  const expectedHash = computeEmailHash('invalid-user@external-bounce.com');
  assert(
    recordedSuppressions.some(
      (row) => row.emailHash === expectedHash && row.reason === 'bounced' && row.source === 'zeptomail_webhook',
    ),
    'Bounce must create a SHA-256 suppression record attributed to zeptomail_webhook',
  );

  console.log('ZeptoMail webhook delivery, duplicate, and suppression tests passed.');
}

runZeptoMailWebhookTests().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
