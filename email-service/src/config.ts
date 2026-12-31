import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

export type DeliveryProfileId =
  | 'transactional_default'
  | 'transactional_security'
  | 'transactional_invitation'
  | 'transactional_system';

export type SenderIdentityId =
  | 'accounts'
  | 'security'
  | 'rooms'
  | 'system'
  | 'support'
  | 'noreply'
  | 'feedback'
  | 'report';

export type EmailProviderId = 'zeptomail';

export interface SenderIdentitySpec {
  readonly id: SenderIdentityId;
  readonly outboundProfile?: DeliveryProfileId;
  readonly inboundCapable: boolean;
  readonly outboundCapable: boolean;
  readonly aliasOf?: SenderIdentityId;
  readonly defaultBinding: string;
  readonly bindingEnvVar: string;
  readonly senderEnvVar: string;
  readonly zeptomailKeyEnvVar: string;
  readonly displayNameSuffix: string;
}

export const DEFAULT_ZEPTOMAIL_API_URL = 'https://api.zeptomail.in/v1.1/email';
export const DEFAULT_REPLY_TO_ADDRESS = 'support@cowatch.grkone.in';

export const SENDER_IDENTITIES: Readonly<Record<SenderIdentityId, SenderIdentitySpec>> = {
  // --- 4 Zoho Mailboxes (inbound-only; never used for ZeptoMail outbound dispatch) ---
  accounts: {
    id: 'accounts',
    inboundCapable: true,
    outboundCapable: false,
    defaultBinding: 'accounts',
    bindingEnvVar: 'EMAIL_PROFILE_DEFAULT_BINDING',
    senderEnvVar: 'EMAIL_FROM_ADDRESS',
    zeptomailKeyEnvVar: 'ZEPTOMAIL_API_KEY',
    displayNameSuffix: '',
  },
  support: {
    id: 'support',
    inboundCapable: true,
    outboundCapable: false,
    defaultBinding: 'support',
    bindingEnvVar: 'EMAIL_PROFILE_SUPPORT_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_SUPPORT_SENDER',
    zeptomailKeyEnvVar: 'ZEPTOMAIL_API_KEY_SUPPORT',
    displayNameSuffix: ' Support',
  },
  security: {
    id: 'security',
    inboundCapable: true,
    outboundCapable: false,
    defaultBinding: 'security',
    bindingEnvVar: 'EMAIL_PROFILE_SECURITY_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_SECURITY_SENDER',
    zeptomailKeyEnvVar: 'ZEPTOMAIL_API_KEY_SECURITY',
    displayNameSuffix: ' Security',
  },
  rooms: {
    id: 'rooms',
    outboundProfile: 'transactional_invitation',
    inboundCapable: true,
    outboundCapable: true,
    defaultBinding: 'rooms',
    bindingEnvVar: 'EMAIL_PROFILE_ROOMS_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_ROOMS_SENDER',
    zeptomailKeyEnvVar: 'ZEPTOMAIL_API_KEY_ROOMS',
    displayNameSuffix: ' Rooms',
  },
  // --- 2 Zoho Aliases (inbound-only aliases of support@ and security@) ---
  feedback: {
    id: 'feedback',
    inboundCapable: true,
    outboundCapable: false,
    aliasOf: 'support',
    defaultBinding: 'feedback',
    bindingEnvVar: 'EMAIL_PROFILE_FEEDBACK_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_FEEDBACK_SENDER',
    zeptomailKeyEnvVar: 'ZEPTOMAIL_API_KEY_FEEDBACK',
    displayNameSuffix: ' Feedback',
  },
  report: {
    id: 'report',
    inboundCapable: true,
    outboundCapable: false,
    aliasOf: 'security',
    defaultBinding: 'report',
    bindingEnvVar: 'EMAIL_PROFILE_REPORT_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_REPORT_SENDER',
    zeptomailKeyEnvVar: 'ZEPTOMAIL_API_KEY_REPORT',
    displayNameSuffix: ' Moderation',
  },
  // --- 2 ZeptoMail Automated Sender Identities (no Zoho mailbox or alias) ---
  noreply: {
    id: 'noreply',
    outboundProfile: 'transactional_default',
    inboundCapable: false,
    outboundCapable: true,
    defaultBinding: 'noreply',
    bindingEnvVar: 'EMAIL_PROFILE_NOREPLY_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_NOREPLY_SENDER',
    zeptomailKeyEnvVar: 'ZEPTOMAIL_API_KEY_NOREPLY',
    displayNameSuffix: '',
  },
  system: {
    id: 'system',
    outboundProfile: 'transactional_system',
    inboundCapable: false,
    outboundCapable: true,
    defaultBinding: 'system',
    bindingEnvVar: 'EMAIL_PROFILE_SYSTEM_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_SYSTEM_SENDER',
    zeptomailKeyEnvVar: 'ZEPTOMAIL_API_KEY_SYSTEM',
    displayNameSuffix: '',
  },
};

export const PROFILE_TO_IDENTITY: Readonly<Record<DeliveryProfileId, SenderIdentityId>> = {
  transactional_default: 'noreply',
  transactional_security: 'noreply',
  transactional_invitation: 'rooms',
  transactional_system: 'system',
};

export function isSupportedDeliveryProfile(value: string): value is DeliveryProfileId {
  return Object.prototype.hasOwnProperty.call(PROFILE_TO_IDENTITY, value);
}

export interface ConfiguredIdentity {
  id: SenderIdentityId;
  sender: string;
  binding: string;
  outboundCapable: boolean;
  inboundCapable: boolean;
  aliasOf?: SenderIdentityId;
  outboundProfile?: DeliveryProfileId;
  displayNameSuffix: string;
}

export interface EmailServiceConfig {
  nodeEnv: string;
  host: string;
  port: number;
  appUrl: string;
  hostApiUrl: string;
  hostApiSecret: string;
  serviceApiSecret: string;
  workerIntervalMs: number;
  workerBatchSize: number;
  workerConcurrency: number;
  defaultProvider: EmailProviderId;
  fromAddress: string;
  fromName: string;
  replyToAddress?: string;
  identities: Partial<Record<SenderIdentityId, ConfiguredIdentity>>;
  profileSenders: Record<DeliveryProfileId, string>;
  profileBindings: Record<DeliveryProfileId, string>;
  bindingProviders: Record<string, EmailProviderId>;
  zeptomailApiUrl: string;
  zeptomailKeys: Record<string, string>;
  zeptomailApiUrls: Record<string, string>;
  zeptomailBounceAddresses: Record<string, string>;
}

function boundedInteger(value: string | undefined, fallback: number, min: number, max: number, key: string): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error('INVALID_CONFIGURATION:' + key);
  }
  return parsed;
}

function booleanValue(value: string | undefined, fallback: boolean, key: string): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  throw new Error('INVALID_CONFIGURATION:' + key);
}

function requiredSecret(value: string | undefined, key: string): string {
  if (!value || value.trim().length < 32) throw new Error('INVALID_CONFIGURATION:' + key);
  return value.trim();
}

function serviceUrl(value: string | undefined, nodeEnv: string): string {
  if (!value) throw new Error('INVALID_CONFIGURATION:HOST_API_URL');
  const parsed = new URL(value);
  if (nodeEnv === 'production' && parsed.protocol !== 'https:') {
    throw new Error('INVALID_CONFIGURATION:HOST_API_URL_REQUIRES_HTTPS');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    throw new Error('INVALID_CONFIGURATION:HOST_API_URL_ORIGIN_ONLY');
  }
  return parsed.toString().replace(/\/$/, '');
}

function appBaseUrl(value: string | undefined, nodeEnv: string): string {
  if (!value) throw new Error('INVALID_CONFIGURATION:APP_URL');
  const parsed = new URL(value);
  if (nodeEnv === 'production' && parsed.protocol !== 'https:') {
    throw new Error('INVALID_CONFIGURATION:APP_URL_REQUIRES_HTTPS');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    throw new Error('INVALID_CONFIGURATION:APP_URL_ORIGIN_ONLY');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function zeptomailEndpointUrl(value: string, nodeEnv: string, key: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('INVALID_CONFIGURATION:' + key);
  }
  if (nodeEnv === 'production' && parsed.protocol !== 'https:') {
    throw new Error('INVALID_CONFIGURATION:' + key + '_REQUIRES_HTTPS');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('INVALID_CONFIGURATION:' + key);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('INVALID_CONFIGURATION:' + key);
  }
  return parsed.toString();
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): EmailServiceConfig {
  const nodeEnv = env.NODE_ENV || 'production';
  const provider = (env.EMAIL_PROVIDER || 'zeptomail').toLowerCase();
  if (provider !== 'zeptomail') {
    throw new Error('INVALID_CONFIGURATION:EMAIL_PROVIDER');
  }

  const defaultApiUrlRaw = (env.ZEPTOMAIL_API_URL || DEFAULT_ZEPTOMAIL_API_URL).trim();
  const zeptomailApiUrl = zeptomailEndpointUrl(defaultApiUrlRaw, nodeEnv, 'ZEPTOMAIL_API_URL');
  const defaultBounceAddress = (env.ZEPTOMAIL_BOUNCE_ADDRESS || '').trim();
  if (defaultBounceAddress && !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(defaultBounceAddress)) {
    throw new Error('INVALID_CONFIGURATION:ZEPTOMAIL_BOUNCE_ADDRESS');
  }

  const allIdentityIds = Object.keys(SENDER_IDENTITIES) as SenderIdentityId[];
  const activeIdentities: SenderIdentitySpec[] = [];
  for (const id of allIdentityIds) {
    const spec = SENDER_IDENTITIES[id];
    const senderRaw = env[spec.senderEnvVar]?.trim() || '';
    if (spec.outboundProfile || senderRaw !== '') {
      activeIdentities.push(spec);
    }
  }

  const identities: Partial<Record<SenderIdentityId, ConfiguredIdentity>> = {};
  const bindingProviders: Record<string, EmailProviderId> = {};
  const zeptomailKeys: Record<string, string> = {};
  const zeptomailApiUrls: Record<string, string> = {};
  const zeptomailBounceAddresses: Record<string, string> = {};
  const seenSenders = new Set<string>();

  for (const spec of activeIdentities) {
    const sender = (env[spec.senderEnvVar] || '').trim();
    if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(sender)) {
      const errKey = spec.outboundProfile
        ? 'EMAIL_SENDER_' + spec.outboundProfile.toUpperCase()
        : 'EMAIL_SENDER_' + spec.id.toUpperCase();
      throw new Error('INVALID_CONFIGURATION:' + errKey);
    }
    if (seenSenders.has(sender.toLowerCase())) {
      throw new Error('INVALID_CONFIGURATION:EMAIL_PROFILE_SENDERS_MUST_BE_UNIQUE');
    }
    seenSenders.add(sender.toLowerCase());

    const binding = (env[spec.bindingEnvVar] || spec.defaultBinding).trim();
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(binding)) {
      throw new Error('INVALID_CONFIGURATION:EMAIL_PROFILE_BINDING');
    }

    // Inbound-only identities (4 Zoho mailboxes + 2 Zoho aliases) do not require outbound provider bindings or keys
    if (!spec.outboundCapable) {
      identities[spec.id] = {
        id: spec.id,
        sender,
        binding,
        outboundCapable: false,
        inboundCapable: spec.inboundCapable,
        ...(spec.aliasOf ? { aliasOf: spec.aliasOf } : {}),
        outboundProfile: spec.outboundProfile,
        displayNameSuffix: spec.displayNameSuffix,
      };
      continue;
    }

    const suffix = binding.toUpperCase();
    const providerName = (env['EMAIL_BINDING_' + suffix + '_PROVIDER'] || provider).toLowerCase();
    if (providerName !== 'zeptomail') {
      throw new Error('INVALID_CONFIGURATION:EMAIL_BINDING_PROVIDER');
    }
    if (bindingProviders[binding]) {
      throw new Error('INVALID_CONFIGURATION:EMAIL_PROFILE_BINDINGS_MUST_BE_UNIQUE');
    }
    bindingProviders[binding] = 'zeptomail';

    const bindingKey = (env['ZEPTOMAIL_API_KEY_' + suffix] || '').trim();
    const specKey = (env[spec.zeptomailKeyEnvVar] || '').trim();
    if (bindingKey && specKey && bindingKey !== specKey) {
      throw new Error('INVALID_CONFIGURATION:ZEPTOMAIL_API_KEY_CONFLICT:' + binding);
    }
    const resolvedKey = bindingKey || specKey;
    if (zeptomailKeys[binding] && resolvedKey && zeptomailKeys[binding] !== resolvedKey) {
      throw new Error('INVALID_CONFIGURATION:ZEPTOMAIL_API_KEY_CONFLICT:' + binding);
    }
    if (resolvedKey) zeptomailKeys[binding] = resolvedKey;
    if (zeptomailKeys[binding] === undefined) zeptomailKeys[binding] = '';

    if (!zeptomailKeys[binding]) {
      throw new Error('INVALID_CONFIGURATION:' + spec.zeptomailKeyEnvVar);
    }

    const bindingUrlRaw = (env['ZEPTOMAIL_API_URL_' + suffix] || '').trim();
    const resolvedApiUrl = bindingUrlRaw
      ? zeptomailEndpointUrl(bindingUrlRaw, nodeEnv, 'ZEPTOMAIL_API_URL_' + suffix)
      : zeptomailApiUrl;
    if (zeptomailApiUrls[binding] && zeptomailApiUrls[binding] !== resolvedApiUrl) {
      throw new Error('INVALID_CONFIGURATION:ZEPTOMAIL_API_URL_CONFLICT:' + binding);
    }
    zeptomailApiUrls[binding] = resolvedApiUrl;

    const bindingBounce = (env['ZEPTOMAIL_BOUNCE_ADDRESS_' + suffix] || '').trim();
    if (bindingBounce && !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(bindingBounce)) {
      throw new Error('INVALID_CONFIGURATION:ZEPTOMAIL_BOUNCE_ADDRESS_' + suffix);
    }
    const resolvedBounce = bindingBounce || defaultBounceAddress;
    if (resolvedBounce) {
      zeptomailBounceAddresses[binding] = resolvedBounce;
    }

    identities[spec.id] = {
      id: spec.id,
      sender,
      binding,
      outboundCapable: true,
      inboundCapable: spec.inboundCapable,
      outboundProfile: spec.outboundProfile,
      displayNameSuffix: spec.displayNameSuffix,
    };
  }

  const configuredKeys = Object.values(zeptomailKeys);
  if (new Set(configuredKeys).size !== configuredKeys.length) {
    throw new Error('INVALID_CONFIGURATION:ZEPTOMAIL_API_KEYS_MUST_BE_UNIQUE');
  }

  const profileBindings: Record<DeliveryProfileId, string> = {
    transactional_default: identities.noreply!.binding,
    transactional_security: identities.noreply!.binding,
    transactional_invitation: identities.rooms!.binding,
    transactional_system: identities.system!.binding,
  };
  const profileSenders: Record<DeliveryProfileId, string> = {
    transactional_default: identities.noreply!.sender,
    transactional_security: identities.noreply!.sender,
    transactional_invitation: identities.rooms!.sender,
    transactional_system: identities.system!.sender,
  };
  const fromName = env.EMAIL_FROM_NAME || 'CoWatch';
  if (fromName.includes('\r') || fromName.includes('\n') || fromName.length > 80) throw new Error('INVALID_CONFIGURATION:EMAIL_FROM_NAME');
  const replyToAddress = (env.EMAIL_REPLY_TO_ADDRESS || identities.support?.sender || DEFAULT_REPLY_TO_ADDRESS).trim();
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(replyToAddress)) {
    throw new Error('INVALID_CONFIGURATION:EMAIL_REPLY_TO_ADDRESS');
  }
  return {
    nodeEnv,
    host: env.HOST || '0.0.0.0',
    port: boundedInteger(env.PORT, 8090, 1, 65535, 'PORT'),
    appUrl: appBaseUrl(env.APP_URL, nodeEnv),
    hostApiUrl: serviceUrl(env.HOST_API_URL, nodeEnv),
    hostApiSecret: requiredSecret(env.HOST_API_SECRET, 'HOST_API_SECRET'),
    serviceApiSecret: requiredSecret(env.EMAIL_SERVICE_API_SECRET, 'EMAIL_SERVICE_API_SECRET'),
    workerIntervalMs: boundedInteger(env.EMAIL_WORKER_INTERVAL_MS, 15000, 1000, 300000, 'EMAIL_WORKER_INTERVAL_MS'),
    workerBatchSize: boundedInteger(env.EMAIL_WORKER_BATCH_SIZE, 10, 1, 50, 'EMAIL_WORKER_BATCH_SIZE'),
    workerConcurrency: boundedInteger(env.EMAIL_WORKER_CONCURRENCY, 5, 1, 20, 'EMAIL_WORKER_CONCURRENCY'),
    defaultProvider: 'zeptomail',
    fromAddress: identities.noreply?.sender || env.EMAIL_FROM_ADDRESS || '',
    fromName,
    replyToAddress,
    identities,
    profileSenders,
    profileBindings,
    bindingProviders,
    zeptomailApiUrl,
    zeptomailKeys,
    zeptomailApiUrls,
    zeptomailBounceAddresses,
  };
}

export function loadLocalEnv(): void {
  if (existsSync('.env')) loadEnvFile('.env');
}
