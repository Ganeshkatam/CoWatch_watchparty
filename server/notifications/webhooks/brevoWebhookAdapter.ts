/**
 * NOTIFY-002 Brevo Webhook Adapter
 *
 * Authenticates incoming Brevo transactional email webhooks and translates
 * native Brevo event schemas into canonical EmailDeliveryEvents.
 */

import crypto from 'node:crypto';
import type { Request } from 'express';
import config from '../../config.ts';
import type { ProviderWebhookAdapter } from './providerWebhookAdapter.ts';
import type { EmailDeliveryEvent, EmailDeliveryEventType } from '../emailDeliveryEvent.ts';

export class BrevoWebhookAdapter implements ProviderWebhookAdapter {
  readonly provider = 'brevo';
  private readonly secretOverride?: string;

  constructor(secretOverride?: string) {
    this.secretOverride = secretOverride;
  }

  private get configuredSecrets(): string[] {
    if (this.secretOverride !== undefined) {
      return this.secretOverride
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    const raw = [
      ...(config.BREVO_WEBHOOK_SECRET || '').split(','),
      config.BREVO_WEBHOOK_SECRET_DEFAULT || '',
      config.BREVO_WEBHOOK_SECRET_SECURITY || '',
      config.BREVO_WEBHOOK_SECRET_SUPPORT || '',
      config.BREVO_WEBHOOK_SECRET_ROOMS || '',
      config.BREVO_WEBHOOK_SECRET_SYSTEM || '',
      config.BREVO_WEBHOOK_SECRET_NOREPLY || '',
      config.BREVO_WEBHOOK_SECRET_FEEDBACK || '',
      config.BREVO_WEBHOOK_SECRET_REPORT || '',
    ];
    return Array.from(new Set(raw.map((s) => s.trim()).filter(Boolean)));
  }

  authenticate(req: Request): boolean {
    const secrets = this.configuredSecrets;

    // If secret(s) are configured, require match via header or query token
    if (secrets.length > 0) {
      const headerToken =
        req.headers['x-brevo-webhook-token'] ||
        req.headers['x-webhook-token'] ||
        req.headers['authorization']?.replace(/^Bearer\s+/i, '');

      const queryToken = req.query?.token as string | undefined;
      const provided = String(headerToken || queryToken || '').trim();

      if (!provided) {
        return false;
      }

      const providedBuf = Buffer.from(provided);
      for (const secret of secrets) {
        const secretBuf = Buffer.from(secret);
        if (providedBuf.length !== secretBuf.length) {
          continue;
        }
        try {
          if (crypto.timingSafeEqual(providedBuf, secretBuf)) {
            return true;
          }
        } catch {
          continue;
        }
      }
      return false;
    }

    // In production without configured secret, reject unauthorized inbound webhooks
    if (process.env.NODE_ENV === 'production') {
      return false;
    }

    return true;
  }

  normalizePayload(req: Request): EmailDeliveryEvent[] {
    const rawBody = req.body;
    if (!rawBody) {
      throw new Error('MISSING_WEBHOOK_BODY');
    }

    const eventsList = Array.isArray(rawBody) ? rawBody : [rawBody];
    const normalized: EmailDeliveryEvent[] = [];

    for (const item of eventsList) {
      if (!item || typeof item !== 'object') continue;

      const rawEvent = String(item.event ?? '').toLowerCase();
      let normalizedStatus: EmailDeliveryEventType | null = null;

      switch (rawEvent) {
        case 'delivered':
          normalizedStatus = 'DELIVERED';
          break;
        case 'deferred':
          normalizedStatus = 'DELIVERY_DELAYED';
          break;
        case 'hard_bounce':
        case 'soft_bounce':
        case 'blocked':
        case 'invalid_email':
          normalizedStatus = 'BOUNCED';
          break;
        case 'spam':
        case 'complaint':
          normalizedStatus = 'COMPLAINED';
          break;
        default:
          // Ignore non-terminal or non-tracked events (e.g. 'request', 'opened', 'click')
          continue;
      }

      const messageId = String(
        item['message-id'] || item.messageId || item.message_id || '',
      );

      const eventId = String(
        item.id || item.event_id || `${messageId}-${rawEvent}-${item.date || Date.now()}`,
      );

      const occurredAt = item.date ? new Date(item.date) : new Date();
      const recipientEmail = item.email ? String(item.email) : undefined;
      const rawReason = item.reason ? String(item.reason) : undefined;

      normalized.push({
        provider: this.provider,
        providerMessageId: messageId,
        eventId,
        eventType: normalizedStatus,
        normalizedStatus,
        occurredAt,
        recipientEmail,
        rawReason,
      });
    }

    return normalized;
  }
}
