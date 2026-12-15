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

export interface SenderIdentitySpec {
  readonly id: SenderIdentityId;
  readonly outboundProfile?: DeliveryProfileId;
  readonly inboundCapable: boolean;
  readonly outboundCapable: boolean;
  readonly defaultBinding: string;
  readonly bindingEnvVar: string;
  readonly senderEnvVar: string;
  readonly brevoKeyEnvVar: string;
  readonly resendKeyEnvVar: string;
  readonly displayNameSuffix: string;
}

export const SENDER_IDENTITIES: Readonly<Record<SenderIdentityId, SenderIdentitySpec>> = {
  accounts: {
    id: 'accounts',
    outboundProfile: 'transactional_default',
    inboundCapable: false,
    outboundCapable: true,
    defaultBinding: 'default',
    bindingEnvVar: 'EMAIL_PROFILE_DEFAULT_BINDING',
    senderEnvVar: 'EMAIL_FROM_ADDRESS',
    brevoKeyEnvVar: 'BREVO_API_KEY',
    resendKeyEnvVar: 'RESEND_API_KEY',
    displayNameSuffix: '',
  },
  security: {
    id: 'security',
    outboundProfile: 'transactional_security',
    inboundCapable: false,
    outboundCapable: true,
    defaultBinding: 'security',
    bindingEnvVar: 'EMAIL_PROFILE_SECURITY_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_SECURITY_SENDER',
    brevoKeyEnvVar: 'BREVO_API_KEY_SECURITY',
    resendKeyEnvVar: 'RESEND_API_KEY_SECURITY',
    displayNameSuffix: ' Security',
  },
  rooms: {
    id: 'rooms',
    outboundProfile: 'transactional_invitation',
    inboundCapable: false,
    outboundCapable: true,
    defaultBinding: 'rooms',
    bindingEnvVar: 'EMAIL_PROFILE_ROOMS_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_ROOMS_SENDER',
    brevoKeyEnvVar: 'BREVO_API_KEY_ROOMS',
    resendKeyEnvVar: 'RESEND_API_KEY_ROOMS',
    displayNameSuffix: ' Invites',
  },
  system: {
    id: 'system',
    outboundProfile: 'transactional_system',
    inboundCapable: false,
    outboundCapable: true,
    defaultBinding: 'system',
    bindingEnvVar: 'EMAIL_PROFILE_SYSTEM_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_SYSTEM_SENDER',
    brevoKeyEnvVar: 'BREVO_API_KEY_SYSTEM',
    resendKeyEnvVar: 'RESEND_API_KEY_SYSTEM',
    displayNameSuffix: ' Updates',
  },
  support: {
    id: 'support',
    inboundCapable: true,
    outboundCapable: false,
    defaultBinding: 'support',
    bindingEnvVar: 'EMAIL_PROFILE_SUPPORT_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_SUPPORT_SENDER',
    brevoKeyEnvVar: 'BREVO_API_KEY_SUPPORT',
    resendKeyEnvVar: 'RESEND_API_KEY_SUPPORT',
    displayNameSuffix: ' Support',
  },
  // Reserved outbound-capable identity for future automated workflows (not yet mapped to an active outbox profile).
  noreply: {
    id: 'noreply',
    inboundCapable: false,
    outboundCapable: true,
    defaultBinding: 'noreply',
    bindingEnvVar: 'EMAIL_PROFILE_NOREPLY_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_NOREPLY_SENDER',
    brevoKeyEnvVar: 'BREVO_API_KEY_NOREPLY',
    resendKeyEnvVar: 'RESEND_API_KEY_NOREPLY',
    displayNameSuffix: '',
  },
  feedback: {
    id: 'feedback',
    inboundCapable: true,
    outboundCapable: false,
    defaultBinding: 'feedback',
    bindingEnvVar: 'EMAIL_PROFILE_FEEDBACK_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_FEEDBACK_SENDER',
    brevoKeyEnvVar: 'BREVO_API_KEY_FEEDBACK',
    resendKeyEnvVar: 'RESEND_API_KEY_FEEDBACK',
    displayNameSuffix: ' Feedback',
  },
  report: {
    id: 'report',
    inboundCapable: true,
    outboundCapable: false,
    defaultBinding: 'report',
    bindingEnvVar: 'EMAIL_PROFILE_REPORT_BINDING',
    senderEnvVar: 'EMAIL_PROFILE_REPORT_SENDER',
    brevoKeyEnvVar: 'BREVO_API_KEY_REPORT',
    resendKeyEnvVar: 'RESEND_API_KEY_REPORT',
    displayNameSuffix: ' Moderation',
  },
};

export const PROFILE_TO_IDENTITY: Readonly<Record<DeliveryProfileId, SenderIdentityId>> = {
  transactional_default: 'accounts',
  transactional_security: 'security',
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
  defaultProvider: 'smtp' | 'brevo' | 'resend';
  fromAddress: string;
  fromName: string;
  identities: Partial<Record<SenderIdentityId, ConfiguredIdentity>>;
  profileSenders: Record<DeliveryProfileId, string>;
  profileBindings: Record<DeliveryProfileId, string>;
  bindingProviders: Record<string, string>;
  brevoKeys: Record<string, string>;
  resendKeys: Record<string, string>;
  smtp: {
    host: string;
    port: number;
    username: string;
    password: string;
    secure: boolean;
  };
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

export function loadConfig(env: NodeJS.ProcessEnv = process.env): EmailServiceConfig {
  const nodeEnv = env.NODE_ENV || 'production';
  const provider = (env.EMAIL_PROVIDER || 'smtp').toLowerCase();
  if (provider !== 'smtp' && provider !== 'brevo' && provider !== 'resend') {
    throw new Error('INVALID_CONFIGURATION:EMAIL_PROVIDER');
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
  const bindingProviders: Record<string, string> = {};
  const brevoKeys: Record<string, string> = {};
  const resendKeys: Record<string, string> = {};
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

    // Inbound-only identities (support, feedback, report) do not require outbound provider bindings or keys
    if (!spec.outboundCapable) {
      identities[spec.id] = {
        id: spec.id,
        sender,
        binding,
        outboundCapable: false,
        inboundCapable: spec.inboundCapable,
        outboundProfile: spec.outboundProfile,
        displayNameSuffix: spec.displayNameSuffix,
      };
      continue;
    }

    const suffix = binding.toUpperCase();
    const providerName = (env['EMAIL_BINDING_' + suffix + '_PROVIDER'] || provider).toLowerCase();
    if (providerName !== 'smtp' && providerName !== 'brevo' && providerName !== 'resend') {
      throw new Error('INVALID_CONFIGURATION:EMAIL_BINDING_PROVIDER');
    }

    if (bindingProviders[binding] && bindingProviders[binding] !== providerName) {
      throw new Error('INVALID_CONFIGURATION:EMAIL_BINDING_PROVIDER_CONFLICT');
    }
    bindingProviders[binding] = providerName;

    const bindingBrevoKey = (env['BREVO_API_KEY_' + suffix] || '').trim();
    const specBrevoKey = (env[spec.brevoKeyEnvVar] || '').trim();
    if (bindingBrevoKey && specBrevoKey && bindingBrevoKey !== specBrevoKey) {
      throw new Error('INVALID_CONFIGURATION:BREVO_API_KEY_CONFLICT:' + binding);
    }
    const resolvedBrevoKey = bindingBrevoKey || specBrevoKey;
    if (brevoKeys[binding] && resolvedBrevoKey && brevoKeys[binding] !== resolvedBrevoKey) {
      throw new Error('INVALID_CONFIGURATION:BREVO_API_KEY_CONFLICT:' + binding);
    }
    if (resolvedBrevoKey) brevoKeys[binding] = resolvedBrevoKey;
    if (brevoKeys[binding] === undefined) brevoKeys[binding] = '';

    const bindingResendKey = (env['RESEND_API_KEY_' + suffix] || '').trim();
    const specResendKey = (env[spec.resendKeyEnvVar] || '').trim();
    if (bindingResendKey && specResendKey && bindingResendKey !== specResendKey) {
      throw new Error('INVALID_CONFIGURATION:RESEND_API_KEY_CONFLICT:' + binding);
    }
    const resolvedResendKey = bindingResendKey || specResendKey;
    if (resendKeys[binding] && resolvedResendKey && resendKeys[binding] !== resolvedResendKey) {
      throw new Error('INVALID_CONFIGURATION:RESEND_API_KEY_CONFLICT:' + binding);
    }
    if (resolvedResendKey) resendKeys[binding] = resolvedResendKey;
    if (resendKeys[binding] === undefined) resendKeys[binding] = '';

    if (providerName === 'brevo' && !brevoKeys[binding]) {
      throw new Error('INVALID_CONFIGURATION:' + spec.brevoKeyEnvVar);
    }
    if (providerName === 'resend' && !resendKeys[binding]) {
      throw new Error('INVALID_CONFIGURATION:' + spec.resendKeyEnvVar);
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

  // Require unique Brevo API keys across distinct Brevo bindings (shared bindings intentionally share one key)
  const brevoBindings = Object.entries(bindingProviders)
    .filter(([, p]) => p === 'brevo')
    .map(([b]) => brevoKeys[b]);
  if (new Set(brevoBindings).size !== brevoBindings.length) {
    throw new Error('INVALID_CONFIGURATION:BREVO_API_KEYS_MUST_BE_UNIQUE');
  }

  const profileBindings: Record<DeliveryProfileId, string> = {
    transactional_default: identities.accounts!.binding,
    transactional_security: identities.security!.binding,
    transactional_invitation: identities.rooms!.binding,
    transactional_system: identities.system!.binding,
  };
  const profileSenders: Record<DeliveryProfileId, string> = {
    transactional_default: identities.accounts!.sender,
    transactional_security: identities.security!.sender,
    transactional_invitation: identities.rooms!.sender,
    transactional_system: identities.system!.sender,
  };
  const smtpPort = boundedInteger(env.EMAIL_SMTP_PORT, 587, 1, 65535, 'EMAIL_SMTP_PORT');
  const fromName = env.EMAIL_FROM_NAME || 'CoWatch';
  if (fromName.includes('\r') || fromName.includes('\n') || fromName.length > 80) throw new Error('INVALID_CONFIGURATION:EMAIL_FROM_NAME');
  if (Boolean(env.EMAIL_SMTP_USERNAME) !== Boolean(env.EMAIL_SMTP_PASSWORD)) {
    throw new Error('INVALID_CONFIGURATION:EMAIL_SMTP_CREDENTIAL_PAIR');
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
    defaultProvider: provider,
    fromAddress: env.EMAIL_FROM_ADDRESS || '',
    fromName,
    identities,
    profileSenders,
    profileBindings,
    bindingProviders,
    brevoKeys,
    resendKeys,
    smtp: {
      host: env.EMAIL_SMTP_HOST || '',
      port: smtpPort,
      username: env.EMAIL_SMTP_USERNAME || '',
      password: env.EMAIL_SMTP_PASSWORD || '',
      secure: smtpPort === 465 || booleanValue(env.EMAIL_SMTP_SECURE, false, 'EMAIL_SMTP_SECURE'),
    },
  };
}

export function loadLocalEnv(): void {
  if (existsSync('.env')) loadEnvFile('.env');
}
