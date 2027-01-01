/**
 * ZeptoMail Webhook Adapter (sole supported email provider)
 *
 * Authenticates incoming ZeptoMail webhooks via `producer-signature`
 * (HMAC-SHA256 over the raw request body) or configured webhook token fallback,
 * and translates native ZeptoMail event payloads into canonical EmailDeliveryEvents.
 *
 * Note: Kept at this path in accordance with repository rules against deleting files.
 */

import crypto from 'node:crypto';
import type { Request } from 'express';
import config from '../../config.ts';
import type { ProviderWebhookAdapter } from './providerWebhookAdapter.ts';
import type { EmailDeliveryEvent, EmailDeliveryEventType } from '../emailDeliveryEvent.ts';

const SIGNATURE_TOLERANCE_MS = 300_000;

interface ParsedProducerSignature {
  ts: string;
  s: string;
  algorithm: string;
}

function parseProducerSignature(headerValue: string): ParsedProducerSignature | null {
  const parts = headerValue.split(';').map((part) => part.trim()).filter(Boolean);
  let ts = '';
  let s = '';
  let algorithm = '';
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    const val = part.slice(eq + 1).trim();
    if (key === 'ts') ts = val;
    else if (key === 's') s = val;
    else if (key === 's-algorithm') algorithm = val;
  }
  if (!s) return null;
  let decodedSig = s;
  try {
    decodedSig = decodeURIComponent(s);
  } catch {
    decodedSig = s;
  }
  return { ts, s: decodedSig, algorithm: algorithm || 'HmacSHA256' };
}

function extractRecipientEmail(item: Record<string, unknown>, emailInfo: Record<string, unknown>): string | undefined {
  const direct = item.email_address;
  if (typeof direct === 'string' && direct.includes('@')) return direct;
  if (direct && typeof direct === 'object') {
    const addr = (direct as Record<string, unknown>).address;
    if (typeof addr === 'string' && addr.includes('@')) return addr;
  }

  const eventData = Array.isArray(item.event_data) ? item.event_data : [];
  for (const entry of eventData) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const details = Array.isArray(rec.details) ? rec.details : [];
    for (const detail of details) {
      if (!detail || typeof detail !== 'object') continue;
      const bounced = (detail as Record<string, unknown>).bounced_recipient;
      if (typeof bounced === 'string' && bounced.includes('@')) return bounced;
    }
  }

  const toField = emailInfo.to;
  if (typeof toField === 'string' && toField.includes('@')) return toField;
  if (Array.isArray(toField)) {
    for (const entry of toField) {
      if (typeof entry === 'string' && entry.includes('@')) return entry;
      if (entry && typeof entry === 'object') {
        const emailAddr = (entry as Record<string, unknown>).email_address;
        if (emailAddr && typeof emailAddr === 'object') {
          const addr = (emailAddr as Record<string, unknown>).address;
          if (typeof addr === 'string' && addr.includes('@')) return addr;
        }
        const addr = (entry as Record<string, unknown>).address;
        if (typeof addr === 'string' && addr.includes('@')) return addr;
      }
    }
  }
  return undefined;
}

function extractReason(item: Record<string, unknown>): string | undefined {
  if (typeof item.bounce_reason === 'string' && item.bounce_reason.trim()) return item.bounce_reason.trim();
  if (item.bounce_info && typeof item.bounce_info === 'object') {
    const reason = (item.bounce_info as Record<string, unknown>).reason;
    if (typeof reason === 'string' && reason.trim()) return reason.trim();
  }
  const eventData = Array.isArray(item.event_data) ? item.event_data : [];
  for (const entry of eventData) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const details = Array.isArray(rec.details) ? rec.details : [];
    for (const detail of details) {
      if (!detail || typeof detail !== 'object') continue;
      const d = detail as Record<string, unknown>;
      const reason = d.diagnostic_message ?? d.reason ?? d.description;
      if (typeof reason === 'string' && reason.trim()) return reason.trim();
    }
    if (typeof rec.object === 'string' && rec.object.trim()) return rec.object.trim();
  }
  return undefined;
}

function mapEventName(rawEvent: string): EmailDeliveryEventType | null {
  switch (rawEvent.toLowerCase()) {
    case 'delivered':
      return 'DELIVERED';
    case 'softbounce':
    case 'soft_bounce':
      return 'DELIVERY_DELAYED';
    case 'hardbounce':
    case 'hard_bounce':
    case 'bounce':
    case 'email_bounce':
      return 'BOUNCED';
    case 'feedback_loop':
    case 'complaint':
    case 'spam':
      return 'COMPLAINED';
    default:
      // Ignore non-terminal or non-tracked events (e.g. 'processed', 'open', 'click')
      return null;
  }
}

export class ZeptoMailWebhookAdapter implements ProviderWebhookAdapter {
  readonly provider = 'zeptomail';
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
      ...(config.ZEPTOMAIL_WEBHOOK_SECRET || '').split(','),
      config.ZEPTOMAIL_WEBHOOK_SECRET_DEFAULT || '',
      config.ZEPTOMAIL_WEBHOOK_SECRET_SECURITY || '',
      config.ZEPTOMAIL_WEBHOOK_SECRET_SUPPORT || '',
      config.ZEPTOMAIL_WEBHOOK_SECRET_ROOMS || '',
      config.ZEPTOMAIL_WEBHOOK_SECRET_SYSTEM || '',
      config.ZEPTOMAIL_WEBHOOK_SECRET_NOREPLY || '',
      config.ZEPTOMAIL_WEBHOOK_SECRET_FEEDBACK || '',
      config.ZEPTOMAIL_WEBHOOK_SECRET_REPORT || '',
    ];
    return Array.from(new Set(raw.map((s) => s.trim()).filter(Boolean)));
  }

  authenticate(req: Request): boolean {
    const secrets = this.configuredSecrets;
    if (secrets.length === 0) {
      // Fail closed whenever no webhook secret is configured (prevents forged bounces/suppressions).
      return false;
    }

    const producerSigHeader = req.headers['producer-signature'];
    const producerSigRaw = Array.isArray(producerSigHeader)
      ? producerSigHeader[0]
      : producerSigHeader;

    if (typeof producerSigRaw === 'string' && producerSigRaw.trim()) {
      const parsed = parseProducerSignature(producerSigRaw);
      if (!parsed || parsed.algorithm.toLowerCase() !== 'hmacsha256') {
        return false;
      }

      if (!parsed.ts) {
        return false;
      }
      const tsMs = Number(parsed.ts);
      if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > SIGNATURE_TOLERANCE_MS) {
        return false;
      }

      const rawBody = (req as Request & { rawBody?: Buffer | string }).rawBody;
      const payload =
        rawBody !== undefined
          ? (Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody))
          : (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));

      const providedBuf = Buffer.from(parsed.s);
      for (const secret of secrets) {
        const expected = crypto
          .createHmac('sha256', secret)
          .update(payload, 'utf8')
          .digest('base64');
        const expectedBuf = Buffer.from(expected);
        if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) {
          return true;
        }
      }
      return false;
    }

    // Fallback: static webhook token accepted ONLY via headers (never query params to avoid log leakage)
    const headerToken =
      req.headers['x-zeptomail-webhook-token'] ||
      req.headers['x-webhook-token'] ||
      (typeof req.headers['authorization'] === 'string'
        ? req.headers['authorization'].replace(/^Bearer\s+/i, '')
        : undefined);
    const provided = String(headerToken || '').trim();
    if (!provided) {
      return false;
    }

    const providedBuf = Buffer.from(provided);
    for (const secret of secrets) {
      const secretBuf = Buffer.from(secret);
      if (providedBuf.length !== secretBuf.length) continue;
      if (crypto.timingSafeEqual(providedBuf, secretBuf)) {
        return true;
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
    const rawEventNames = Array.isArray(body.event_name)
      ? body.event_name
      : (typeof body.event_name === 'string' ? [body.event_name] : []);
    const eventMessages = Array.isArray(body.event_message) ? body.event_message : [];
    const webhookRequestId = typeof body.webhook_request_id === 'string'
      ? body.webhook_request_id.trim()
      : '';

    const normalized: EmailDeliveryEvent[] = [];

    for (let msgIdx = 0; msgIdx < eventMessages.length; msgIdx++) {
      const item = eventMessages[msgIdx];
      if (!item || typeof item !== 'object') continue;
      const msg = item as Record<string, unknown>;
      const emailInfo = (msg.email_info && typeof msg.email_info === 'object')
        ? msg.email_info as Record<string, unknown>
        : {};

      const providerMessageId = String(emailInfo.email_reference || '').trim();
      const recipientEmail = extractRecipientEmail(msg, emailInfo);
      const rawReason = extractReason(msg);

      const timeCandidate =
        msg.action_time ??
        emailInfo.received_time ??
        emailInfo.processed_time;
      const occurredAt = timeCandidate !== undefined && timeCandidate !== null && String(timeCandidate).trim() !== ''
        ? new Date(typeof timeCandidate === 'number' ? timeCandidate : String(timeCandidate))
        : new Date();
      const validOccurredAt = Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt;

      const messageEvents: string[] = [];
      if (Array.isArray(msg.event_data)) {
        for (const entry of msg.event_data) {
          if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).object === 'string') {
            messageEvents.push(String((entry as Record<string, unknown>).object));
          }
        }
      }
      const candidateNames = rawEventNames.length > 0
        ? rawEventNames.map((n) => String(n))
        : messageEvents;

      for (const rawName of candidateNames) {
        const normalizedStatus = mapEventName(rawName);
        if (!normalizedStatus) continue;

        const baseId = webhookRequestId || providerMessageId || 'unknown';
        const eventId = `${baseId}:${rawName.toLowerCase()}:${msgIdx}:${recipientEmail || 'unknown'}`;

        normalized.push({
          provider: this.provider,
          providerMessageId,
          eventId,
          eventType: normalizedStatus,
          normalizedStatus,
          occurredAt: validOccurredAt,
          recipientEmail,
          rawReason,
        });
      }
    }

    return normalized;
  }
}

export const BrevoWebhookAdapter = ZeptoMailWebhookAdapter;
