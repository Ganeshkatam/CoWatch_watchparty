import {
  DEFAULT_ZEPTOMAIL_API_URL,
  PROFILE_TO_IDENTITY,
  SENDER_IDENTITIES,
  type DeliveryProfileId,
  type EmailProviderId,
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
  provider: EmailProviderId;
  providerMessageId: string;
}

export interface EmailProvider {
  readonly name: string;
  readonly providerId: EmailProviderId;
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
  replyTo?: string;
}

export function getDeliveryProfile(
  id: DeliveryProfileId,
  config: EmailServiceConfig,
): EmailDeliveryProfile {
  const identityId = PROFILE_TO_IDENTITY[id];
  const configured = config.identities?.[identityId];
  const spec = SENDER_IDENTITIES[identityId];
  // Only noreply@ (non-interactive customer auth/automated notices) defaults Reply-To to support@.
  // system@ is strictly internal platform operations; replies to rooms@/security@ stay on those identities.
  const replyTo =
    identityId === 'noreply'
      ? (config.replyToAddress || config.identities?.support?.sender)
      : undefined;
  return {
    id,
    identityId,
    fromAddress: configured?.sender ?? config.profileSenders[id],
    fromName: config.fromName + (configured?.displayNameSuffix ?? spec.displayNameSuffix),
    ...(replyTo ? { replyTo } : {}),
  };
}

export interface ZeptoMailProviderOptions {
  apiUrl?: string;
  bounceAddress?: string;
  fetcher?: typeof fetch;
}

export class ZeptoMailEmailProvider implements EmailProvider {
  readonly name: string;
  readonly providerId = 'zeptomail' as const;
  private readonly apiUrl: string;
  private readonly bounceAddress: string;
  private readonly fetcher: typeof fetch;

  constructor(
    private readonly config: EmailServiceConfig,
    name: string,
    private readonly apiKey: string,
    options: ZeptoMailProviderOptions = {},
  ) {
    this.name = name;
    this.apiUrl = options.apiUrl || config.zeptomailApiUrl || DEFAULT_ZEPTOMAIL_API_URL;
    this.bounceAddress = options.bounceAddress || '';
    this.fetcher = options.fetcher || fetch;
  }

  async verifyConfiguration(): Promise<void> {
    if (!this.apiKey && this.config.nodeEnv === 'production') {
      throw new EmailProviderError(
        'ZeptoMail API key is required in production',
        'ZEPTOMAIL_CONFIG_MISSING_API_KEY',
        false,
      );
    }
  }

  async close(): Promise<void> {}

  classifyError(error: unknown): EmailProviderError {
    if (error instanceof EmailProviderError) return error;
    const value = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {};
    const status = Number(value.status) || 0;
    const code = String(value.code || '');
    if (status === 408 || status === 425 || status === 429) {
      return new EmailProviderError('ZeptoMail transient response', 'ZEPTOMAIL_TRANSIENT_' + status, true);
    }
    if (status === 401 || status === 403) {
      return new EmailProviderError('ZeptoMail authentication failed', 'ZEPTOMAIL_AUTH_' + status, false);
    }
    if (status === 400 || status === 422) {
      return new EmailProviderError('ZeptoMail rejected message payload', 'ZEPTOMAIL_PAYLOAD_' + status, false);
    }
    if (status >= 500 || status === 0 || code === 'ETIMEDOUT' || code === 'ECONNRESET') {
      return new EmailProviderError('ZeptoMail transient failure', 'ZEPTOMAIL_TRANSIENT_FAILURE', true);
    }
    return new EmailProviderError('ZeptoMail permanent rejection', 'ZEPTOMAIL_HTTP_' + status, false);
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    if (!this.apiKey) {
      if (this.config.nodeEnv === 'production') {
        throw new EmailProviderError(
          'ZeptoMail is not configured',
          'ZEPTOMAIL_CONFIG_MISSING_API_KEY',
          false,
        );
      }
      return {
        accepted: true,
        provider: this.providerId,
        providerMessageId: 'dry-run:zeptomail:' + message.idempotencyKey,
      };
    }

    const sender = message.from.match(/^(.*?)\s*<(.+?)>$/);
    const fromName = sender ? sender[1].replace(/^"|"$/g, '').trim() : this.config.fromName;
    const fromAddress = sender ? sender[2].trim() : message.from.trim();
    const authHeader = /^Zoho-enczapikey\s+/i.test(this.apiKey)
      ? this.apiKey
      : 'Zoho-enczapikey ' + this.apiKey;

    const payload: Record<string, unknown> = {
      from: {
        address: fromAddress,
        name: fromName,
      },
      to: [{ email_address: { address: message.to } }],
      subject: message.subject,
      htmlbody: message.html,
      textbody: message.text,
      client_reference: message.idempotencyKey,
      ...(message.replyTo ? { reply_to: [{ address: message.replyTo }] } : {}),
      ...(this.bounceAddress ? { bounce_address: this.bounceAddress } : {}),
    };

    try {
      const response = await this.fetcher(this.apiUrl, {
        method: 'POST',
        headers: {
          authorization: authHeader,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      });
      const responseBody: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw Object.assign(new Error('ZEPTOMAIL_REQUEST_FAILED'), { status: response.status });
      }
      if (typeof responseBody !== 'object' || responseBody === null) {
        throw new EmailProviderError('ZeptoMail returned an invalid response', 'ZEPTOMAIL_INVALID_RESPONSE', false);
      }
      const body = responseBody as Record<string, unknown>;
      const messageId = body.request_id;
      if (typeof messageId !== 'string' || !messageId) {
        throw new EmailProviderError('ZeptoMail omitted message ID', 'ZEPTOMAIL_MISSING_MESSAGE_ID', false);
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
    if (providerName !== 'zeptomail') {
      throw new EmailProviderError('Unsupported email provider binding', 'UNSUPPORTED_EMAIL_PROVIDER', false);
    }

    const key = 'zeptomail:' + binding;
    const existing = this.providers.get(key);
    if (existing) return existing;

    const apiKey = this.config.zeptomailKeys[binding];
    if (!apiKey) {
      throw new EmailProviderError(
        'ZeptoMail account credentials are missing for this delivery profile',
        'ZEPTOMAIL_PROFILE_CREDENTIALS_MISSING',
        false,
      );
    }

    const provider = new ZeptoMailEmailProvider(this.config, key, apiKey, {
      apiUrl: this.config.zeptomailApiUrls[binding] || this.config.zeptomailApiUrl,
      bounceAddress: this.config.zeptomailBounceAddresses[binding] || '',
      fetcher: this.fetcher,
    });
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
