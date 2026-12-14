/**
 * NOTIFY-002 Resend Webhook Adapter
 *
 * Authenticates incoming Resend (Svix-signed) webhooks and translates
 * native Resend event schemas into canonical EmailDeliveryEvents.
 */

import crypto from 'node:crypto';
import type { Request } from 'express';
import config from '../../config.ts';
import type { ProviderWebhookAdapter } from './providerWebhookAdapter.ts';
import type { EmailDeliveryEvent, EmailDeliveryEventType } from '../emailDeliveryEvent.ts';

const SVIX_TOLERANCE_SECONDS = 300;

export class ResendWebhookAdapter implements ProviderWebhookAdapter {
  readonly provider = 'resend';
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
      ...(config.RESEND_WEBHOOK_SECRET || '').split(','),
      config.RESEND_WEBHOOK_SECRET_DEFAULT || '',
      config.RESEND_WEBHOOK_SECRET_SUPPORT || '',
      config.RESEND_WEBHOOK_SECRET_ROOMS || '',
      config.RESEND_WEBHOOK_SECRET_SECURITY || '',
      config.RESEND_WEBHOOK_SECRET_SYSTEM || '',
      config.RESEND_WEBHOOK_SECRET_NOREPLY || '',
      config.RESEND_WEBHOOK_SECRET_FEEDBACK || '',
      config.RESEND_WEBHOOK_SECRET_REPORT || '',
    ];
    return Array.from(new Set(raw.map((s) => s.trim()).filter(Boolean)));
  }

  authenticate(req: Request): boolean {
    const secrets = this.configuredSecrets;
    if (secrets.length === 0) {
      return process.env.NODE_ENV !== 'production';
    }

    const svixId = String(req.headers['svix-id'] || '').trim();
    const svixTimestamp = String(req.headers['svix-timestamp'] || '').trim();
    const svixSignature = String(req.headers['svix-signature'] || '').trim();

    if (!svixId || !svixTimestamp || !svixSignature) {
      return false;
    }

    const ts = Number(svixTimestamp);
    if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > SVIX_TOLERANCE_SECONDS) {
      return false;
    }

    const rawBody = (req as Request & { rawBody?: Buffer | string }).rawBody;
    const payload =
      rawBody !== undefined
        ? (Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody))
        : (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));

    const signatures = svixSignature.split(/\s+/);
    const signedContent = `${svixId}.${svixTimestamp}.${payload}`;

    for (const secret of secrets) {
      const encodedSecret = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
      let keyBytes: Buffer;
      try {
        keyBytes = Buffer.from(encodedSecret, 'base64');
      } catch {
        continue;
      }
      if (keyBytes.length === 0) {
        continue;
      }

      const expectedSig = crypto
        .createHmac('sha256', keyBytes)
        .update(signedContent)
        .digest('base64');

      for (const entry of signatures) {
        const [version, sig] = entry.split(',', 2);
        if (version !== 'v1' || !sig) continue;
        const a = Buffer.from(sig);
        const b = Buffer.from(expectedSig);
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
          return true;
        }
      }
    }

    return false;
  }

  normalizePayload(req: Request): EmailDeliveryEvent[] {
    const rawBody = req.body;
    if (!rawBody || typeof rawBody !== 'object') {
      throw new Error('MISSING_WEBHOOK_BODY');
    }

    const body = rawBody as Record<string, unknown>;
    const rawType = String(body.type ?? '').toLowerCase();
    let normalizedStatus: EmailDeliveryEventType | null = null;

    switch (rawType) {
      case 'email.delivered':
        normalizedStatus = 'DELIVERED';
        break;
      case 'email.delivery_delayed':
        normalizedStatus = 'DELIVERY_DELAYED';
        break;
      case 'email.bounced':
        normalizedStatus = 'BOUNCED';
        break;
      case 'email.complained':
        normalizedStatus = 'COMPLAINED';
        break;
      default:
        return [];
    }

    const data = (body.data && typeof body.data === 'object' ? body.data : {}) as Record<string, unknown>;
    const messageId = String(data.email_id || data.message_id || data.id || '');
    const svixId = req.headers['svix-id'] ? String(req.headers['svix-id']) : '';
    const occurredAt = body.created_at ? new Date(String(body.created_at)) : new Date();
    const eventId = svixId || `${messageId}-${rawType}-${occurredAt.toISOString()}`;

    let recipientEmail: string | undefined;
    if (Array.isArray(data.to) && data.to.length > 0) {
      recipientEmail = String(data.to[0]);
    } else if (typeof data.to === 'string' && data.to) {
      recipientEmail = data.to;
    }

    const bounce = data.bounce && typeof data.bounce === 'object' ? (data.bounce as Record<string, unknown>) : null;
    const rawReason = bounce?.message
      ? String(bounce.message)
      : (data.reason ? String(data.reason) : undefined);

    return [
      {
        provider: this.provider,
        providerMessageId: messageId,
        eventId,
        eventType: normalizedStatus,
        normalizedStatus,
        occurredAt,
        recipientEmail,
        rawReason,
      },
    ];
  }
}
