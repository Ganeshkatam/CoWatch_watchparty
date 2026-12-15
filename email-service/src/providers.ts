import nodemailer, { type Transporter } from 'nodemailer';
import {
  PROFILE_TO_IDENTITY,
  SENDER_IDENTITIES,
  type DeliveryProfileId,
  type EmailServiceConfig,
  type SenderIdentityId,
} from './config.ts';

export interface EmailMessage {
  to: string;
  from: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
}

export interface EmailSendResult {
  accepted: boolean;
  provider: 'smtp' | 'brevo' | 'resend';
  providerMessageId: string;
}

export interface EmailProvider {
  readonly name: string;
  readonly providerId: 'smtp' | 'brevo' | 'resend';
  verifyConfiguration(): Promise<void>;
  send(message: EmailMessage): Promise<EmailSendResult>;
  classifyError(error: unknown): EmailProviderError;
  close(): Promise<void>;
}

export class EmailProviderError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(message: string, code: string, retryable: boolean) {
    super(message);
    this.name = 'EmailProviderError';
    this.code = code;
    this.retryable = retryable;
  }
}

export interface EmailDeliveryProfile {
  id: DeliveryProfileId;
  identityId: SenderIdentityId;
  fromAddress: string;
  fromName: string;
}

export function getDeliveryProfile(
  id: DeliveryProfileId,
  config: EmailServiceConfig,
): EmailDeliveryProfile {
  const identityId = PROFILE_TO_IDENTITY[id];
  const configured = config.identities?.[identityId];
  const spec = SENDER_IDENTITIES[identityId];
  return {
    id,
    identityId,
    fromAddress: configured?.sender ?? config.profileSenders[id],
    fromName: config.fromName + (configured?.displayNameSuffix ?? spec.displayNameSuffix),
  };
}

export class SMTPEmailProvider implements EmailProvider {
  readonly name: string;
  readonly providerId = 'smtp' as const;
  private transporter: Transporter | undefined;

  constructor(private readonly config: EmailServiceConfig, name = 'smtp', transporter?: Transporter) {
    this.name = name;
    this.transporter = transporter;
  }

  private getTransporter(): Transporter {
    if (!this.transporter) {
      const smtp = this.config.smtp;
      this.transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: smtp.username && smtp.password ? { user: smtp.username, pass: smtp.password } : undefined,
        pool: true,
        maxConnections: 5,
        maxMessages: 100,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      });
    }
    return this.transporter;
  }

  async verifyConfiguration(): Promise<void> {
    if (!this.config.smtp.host) {
      if (this.config.nodeEnv === 'production') {
        throw new EmailProviderError('SMTP host is required in production', 'SMTP_CONFIG_MISSING_HOST', false);
      }
      return;
    }
    try {
      await this.getTransporter().verify();
    } catch (error) {
      throw this.classifyError(error);
    }
  }

  async close(): Promise<void> {
    this.transporter?.close();
    this.transporter = undefined;
  }

  classifyError(error: unknown): EmailProviderError {
    if (error instanceof EmailProviderError) return error;
    const value = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {};
    const responseCode = Number(value.responseCode) || 0;
    const code = String(value.code || '');
    if (responseCode === 535 || code === 'EAUTH') {
      return new EmailProviderError('SMTP authentication rejected', 'SMTP_AUTH_FAILURE', false);
    }
    if ([501, 550, 551, 553].includes(responseCode)) {
      return new EmailProviderError('SMTP rejected recipient', 'SMTP_RECIPIENT_' + responseCode, false);
    }
    if (responseCode === 421 || responseCode === 452) {
      return new EmailProviderError('SMTP rate limited', 'SMTP_THROTTLED_' + responseCode, true);
    }
    if ((responseCode >= 400 && responseCode < 500) ||
        ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ESOCKET'].includes(code)) {
      return new EmailProviderError('SMTP transient failure', 'SMTP_TRANSIENT_' + (code || responseCode), true);
    }
    if (responseCode >= 500 && responseCode < 600) {
      return new EmailProviderError('SMTP permanent failure', 'SMTP_PERMANENT_' + responseCode, false);
    }
    return new EmailProviderError('Unexpected SMTP transport error', 'SMTP_UNEXPECTED', true);
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    if (!this.config.smtp.host) {
      if (this.config.nodeEnv === 'production') {
        throw new EmailProviderError('SMTP is not configured', 'SMTP_CONFIG_MISSING_HOST', false);
      }
      return {
        accepted: true,
        provider: this.providerId,
        providerMessageId: 'dry-run:smtp:' + message.idempotencyKey,
      };
    }
    try {
      const result = await this.getTransporter().sendMail({
        from: message.from,
        to: message.to,
        replyTo: message.replyTo,
        subject: message.subject,
        html: message.html,
        text: message.text,
        headers: { 'X-Idempotency-Key': message.idempotencyKey },
      });
      if (typeof result.messageId !== 'string' || !result.messageId) {
        throw new EmailProviderError('SMTP omitted message ID', 'SMTP_MISSING_MESSAGE_ID', false);
      }
      return { accepted: true, provider: this.providerId, providerMessageId: result.messageId };
    } catch (error) {
      throw this.classifyError(error);
    }
  }
}

export class BrevoEmailProvider implements EmailProvider {
  readonly name: string;
  readonly providerId = 'brevo' as const;

  constructor(
    private readonly config: EmailServiceConfig,
    name: string,
    private readonly apiKey: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.name = name;
  }

  async verifyConfiguration(): Promise<void> {
    if (!this.apiKey && this.config.nodeEnv === 'production') {
      throw new EmailProviderError('Brevo API key is required in production', 'BREVO_CONFIG_MISSING_API_KEY', false);
    }
  }

  async close(): Promise<void> {}

  classifyError(error: unknown): EmailProviderError {
    if (error instanceof EmailProviderError) return error;
    const value = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {};
    const status = Number(value.status) || 0;
    const code = String(value.code || '');
    if (status === 408 || status === 425 || status === 429) return new EmailProviderError('Brevo transient response', 'BREVO_TRANSIENT_' + status, true);
    if (status === 401 || status === 403) return new EmailProviderError('Brevo authentication failed', 'BREVO_AUTH_' + status, false);
    if (status === 400 || status === 422) return new EmailProviderError('Brevo rejected message payload', 'BREVO_PAYLOAD_' + status, false);
    if (status >= 500 || status === 0 || code === 'ETIMEDOUT' || code === 'ECONNRESET') {
      return new EmailProviderError('Brevo transient failure', 'BREVO_TRANSIENT_FAILURE', true);
    }
    return new EmailProviderError('Brevo permanent rejection', 'BREVO_HTTP_' + status, false);
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    if (!this.apiKey) {
      if (this.config.nodeEnv === 'production') {
        throw new EmailProviderError('Brevo is not configured', 'BREVO_CONFIG_MISSING_API_KEY', false);
      }
      return {
        accepted: true,
        provider: this.providerId,
        providerMessageId: 'dry-run:brevo:' + message.idempotencyKey,
      };
    }

    const sender = message.from.match(/^(.*?)\s*<(.+?)>$/);
    const payload = {
      sender: {
        name: sender ? sender[1].replace(/^"|"$/g, '').trim() : this.config.fromName,
        email: sender ? sender[2].trim() : message.from,
      },
      to: [{ email: message.to }],
      subject: message.subject,
      htmlContent: message.html,
      textContent: message.text,
      headers: { 'X-Idempotency-Key': message.idempotencyKey },
      ...(message.replyTo ? { replyTo: { email: message.replyTo } } : {}),
    };

    try {
      const response = await this.fetcher('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': this.apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      });
      const responseBody: unknown = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error('BREVO_REQUEST_FAILED'), { status: response.status });
      if (typeof responseBody !== 'object' || responseBody === null) {
        throw new EmailProviderError('Brevo returned an invalid response', 'BREVO_INVALID_RESPONSE', false);
      }
      const body = responseBody as Record<string, unknown>;
      const messageId = body.messageId ?? body.id;
      if (typeof messageId !== 'string' || !messageId) {
        throw new EmailProviderError('Brevo omitted message ID', 'BREVO_MISSING_MESSAGE_ID', false);
      }
      return { accepted: true, provider: this.providerId, providerMessageId: messageId };
    } catch (error) {
      throw this.classifyError(error);
    }
  }
}

export class ResendEmailProvider implements EmailProvider {
  readonly name: string;
  readonly providerId = 'resend' as const;

  constructor(
    private readonly config: EmailServiceConfig,
    name: string,
    private readonly apiKey: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.name = name;
  }

  async verifyConfiguration(): Promise<void> {
    if (!this.apiKey && this.config.nodeEnv === 'production') {
      throw new EmailProviderError('Resend API key is required in production', 'RESEND_CONFIG_MISSING_API_KEY', false);
    }
  }

  async close(): Promise<void> {}

  classifyError(error: unknown): EmailProviderError {
    if (error instanceof EmailProviderError) return error;
    const value = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {};
    const status = Number(value.status) || 0;
    const code = String(value.code || '');
    if (status === 408 || status === 425 || status === 429) {
      return new EmailProviderError('Resend transient response', 'RESEND_TRANSIENT_' + status, true);
    }
    if (status === 401 || status === 403) {
      return new EmailProviderError('Resend authentication failed', 'RESEND_AUTH_' + status, false);
    }
    if (status === 400 || status === 422) {
      return new EmailProviderError('Resend rejected message payload', 'RESEND_PAYLOAD_' + status, false);
    }
    if (status >= 500 || status === 0 || code === 'ETIMEDOUT' || code === 'ECONNRESET') {
      return new EmailProviderError('Resend transient failure', 'RESEND_TRANSIENT_FAILURE', true);
    }
    return new EmailProviderError('Resend permanent rejection', 'RESEND_HTTP_' + status, false);
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    if (!this.apiKey) {
      if (this.config.nodeEnv === 'production') {
        throw new EmailProviderError('Resend is not configured', 'RESEND_CONFIG_MISSING_API_KEY', false);
      }
      return {
        accepted: true,
        provider: this.providerId,
        providerMessageId: 'dry-run:resend:' + message.idempotencyKey,
      };
    }

    const payload = {
      from: message.from,
      to: [message.to],
      subject: message.subject,
      html: message.html,
      text: message.text,
      ...(message.replyTo ? { reply_to: message.replyTo } : {}),
    };

    try {
      const response = await this.fetcher('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + this.apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
          'idempotency-key': message.idempotencyKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      });
      const responseBody: unknown = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error('RESEND_REQUEST_FAILED'), { status: response.status });
      if (typeof responseBody !== 'object' || responseBody === null) {
        throw new EmailProviderError('Resend returned an invalid response', 'RESEND_INVALID_RESPONSE', false);
      }
      const body = responseBody as Record<string, unknown>;
      const messageId = body.id;
      if (typeof messageId !== 'string' || !messageId) {
        throw new EmailProviderError('Resend omitted message ID', 'RESEND_MISSING_MESSAGE_ID', false);
      }
      return { accepted: true, provider: this.providerId, providerMessageId: messageId };
    } catch (error) {
      throw this.classifyError(error);
    }
  }
}

export class EmailProviderRegistry {
  private readonly providers = new Map<string, EmailProvider>();

  constructor(private readonly config: EmailServiceConfig, private readonly fetcher: typeof fetch = fetch) {}

  getProviderForBinding(binding: string): EmailProvider {
    const providerName = (this.config.bindingProviders[binding] || this.config.defaultProvider).toLowerCase();
    // SMTP is deliberately a single global pooled transport (EMAIL_SMTP_*), not per-binding isolated.
    const key = providerName === 'smtp' ? 'smtp' : providerName + ':' + binding;
    const existing = this.providers.get(key);
    if (existing) return existing;

    let provider: EmailProvider;
    if (providerName === 'smtp') {
      provider = new SMTPEmailProvider(this.config);
    } else if (providerName === 'brevo') {
      const apiKey = this.config.brevoKeys[binding];
      if (!apiKey) throw new EmailProviderError('Brevo account credentials are missing for this delivery profile', 'BREVO_PROFILE_CREDENTIALS_MISSING', false);
      provider = new BrevoEmailProvider(this.config, key, apiKey, this.fetcher);
    } else if (providerName === 'resend') {
      const apiKey = this.config.resendKeys[binding];
      if (!apiKey) throw new EmailProviderError('Resend account credentials are missing for this delivery profile', 'RESEND_PROFILE_CREDENTIALS_MISSING', false);
      provider = new ResendEmailProvider(this.config, key, apiKey, this.fetcher);
    } else {
      throw new EmailProviderError('Unsupported email provider binding', 'UNSUPPORTED_EMAIL_PROVIDER', false);
    }
    this.providers.set(key, provider);
    return provider;
  }

  getProviderForProfile(profileId: DeliveryProfileId): EmailProvider {
    const identityId = PROFILE_TO_IDENTITY[profileId];
    const binding = this.config.identities?.[identityId]?.binding ?? this.config.profileBindings[profileId];
    return this.getProviderForBinding(binding);
  }

  getProviderForIdentity(identityId: SenderIdentityId): EmailProvider {
    const configured = this.config.identities?.[identityId];
    const spec = SENDER_IDENTITIES[identityId];
    const outboundCapable = configured ? configured.outboundCapable : spec.outboundCapable;
    if (!outboundCapable) {
      throw new EmailProviderError(
        `Identity "${identityId}" is inbound-only and cannot be used for outbound dispatch`,
        'INBOUND_ONLY_IDENTITY',
        false,
      );
    }
    const binding = configured?.binding ?? spec.defaultBinding;
    return this.getProviderForBinding(binding);
  }

  async close(): Promise<void> {
    await Promise.allSettled(Array.from(this.providers.values(), (provider) => provider.close()));
    this.providers.clear();
  }

  async validateConfiguredProviders(): Promise<void> {
    const unique = new Set<EmailProvider>();
    const activeIdentities = Object.values(this.config.identities || {});
    try {
      if (activeIdentities.length > 0) {
        for (const identity of activeIdentities) {
          if (!identity.outboundCapable) continue;
          unique.add(this.getProviderForBinding(identity.binding));
        }
      } else {
        const profiles: DeliveryProfileId[] = [
          'transactional_default',
          'transactional_security',
          'transactional_invitation',
          'transactional_system',
        ];
        for (const profile of profiles) unique.add(this.getProviderForProfile(profile));
      }
      for (const provider of unique) await provider.verifyConfiguration();
    } catch (error) {
      await this.close();
      throw error;
    }
  }
}
