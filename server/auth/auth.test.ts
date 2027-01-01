import assert from "node:assert/strict";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import {
  checkPasswordPolicy,
  computeTotpCode,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashPassword,
  hashRecoveryCode,
  verifyPassword,
  verifyTotpCode,
  type AuthAudience,
  type PasswordAlgo,
} from "./crypto.ts";
import type {
  AppAuthAuthenticator,
  AppAuthChallenge,
  AppAuthCredential,
  AppAuthIdentity,
  AppAuthSession,
  AppAuthUser,
  AuthChallengePurpose,
  AuthEventInput,
} from "./repository.ts";
import {
  AuthServiceError,
  createAuthService,
  toPublicUser,
  type AuthEmailEvent,
  type AuthServiceRepo,
} from "./service.ts";
import express from "express";
import { createAuthRouter, parseCookies } from "./router.ts";

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL: ${name}`);
    console.error("   ", err);
  }
}

const TOTP_KEY = crypto.randomBytes(32).toString("hex");

function createFakeRepo() {
  const users = new Map<string, AppAuthUser>();
  const creds = new Map<string, AppAuthCredential>();
  const identities = new Map<string, AppAuthIdentity>();
  const sessions = new Map<string, AppAuthSession>();
  const challenges = new Map<string, AppAuthChallenge>();
  const authenticators = new Map<string, AppAuthAuthenticator>();
  const recoveryCodes = new Map<string, { userId: string; codeHash: string; consumedAt: string | null }>();
  const adminRoles = new Map<string, string>();
  const events: AuthEventInput[] = [];

  const repo: AuthServiceRepo = {
    async findUserById(id) { return users.get(id) || null; },
    async findUserByEmail(email) {
      const n = email.trim().toLowerCase();
      for (const u of users.values()) if (u.email === n) return u;
      return null;
    },
    async findCredential(userId) { return creds.get(userId) || null; },
    async findIdentity(provider, pid) { return identities.get(`${provider}:${pid}`) || null; },
    async findActiveAdminRole(userId) { return adminRoles.get(userId) || null; },
    async createUserWithIdentity(input) {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const user: AppAuthUser = {
        id,
        email: input.email.trim().toLowerCase(),
        email_verified_at: input.emailVerified ? now : null,
        raw_user_meta_data: input.metadata,
        date_of_birth: input.dateOfBirth ?? null,
        disabled_at: null,
        disabled_reason: null,
        last_sign_in_at: null,
        created_at: now,
        updated_at: now,
      };
      users.set(id, user);
      if (input.passwordHash && input.passwordAlgo) {
        creds.set(id, {
          user_id: id,
          password_hash: input.passwordHash,
          password_algo: input.passwordAlgo,
          params_version: input.paramsVersion ?? 1,
          created_at: now,
          updated_at: now,
        });
      }
      const pid = input.provider === "email" ? id : input.providerUserId;
      identities.set(`${input.provider}:${pid}`, {
        id: crypto.randomUUID(),
        user_id: id,
        provider: input.provider,
        provider_user_id: pid,
        provider_email: user.email,
        last_sign_in_at: now,
        created_at: now,
      });
      return user;
    },
    async upsertIdentity(input) {
      identities.set(`${input.provider}:${input.providerUserId}`, {
        id: crypto.randomUUID(),
        user_id: input.userId,
        provider: input.provider,
        provider_user_id: input.providerUserId,
        provider_email: input.providerEmail.trim().toLowerCase(),
        last_sign_in_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      });
    },
    async upsertPasswordCredential(userId, passwordHash, algo, paramsVersion) {
      const now = new Date().toISOString();
      creds.set(userId, { user_id: userId, password_hash: passwordHash, password_algo: algo, params_version: paramsVersion, created_at: now, updated_at: now });
    },
    async markEmailVerified(userId) {
      const u = users.get(userId);
      if (u && !u.email_verified_at) u.email_verified_at = new Date().toISOString();
    },
    async touchLastSignIn(userId) {
      const u = users.get(userId);
      if (u) u.last_sign_in_at = new Date().toISOString();
    },
    async resetPasswordAndRevokeSessions(userId, passwordHash, paramsVersion) {
      const now = new Date().toISOString();
      creds.set(userId, { user_id: userId, password_hash: passwordHash, password_algo: "argon2id", params_version: paramsVersion, created_at: now, updated_at: now });
      const u = users.get(userId);
      if (u && !u.email_verified_at) u.email_verified_at = now;
      for (const s of sessions.values()) if (s.user_id === userId && !s.revoked_at) s.revoked_at = now;
    },
    async createSession(input) {
      const now = new Date().toISOString();
      const s: AppAuthSession = {
        id: crypto.randomUUID(),
        user_id: input.userId,
        audience: input.audience,
        token_hash: input.tokenHash,
        csrf_token_hash: input.csrfTokenHash,
        mfa_pending: input.mfaPending,
        mfa_verified_at: input.mfaVerifiedAt ? input.mfaVerifiedAt.toISOString() : null,
        replaced_by_id: null,
        user_agent: input.userAgent ?? null,
        ip_address: input.ipAddress ?? null,
        idle_expires_at: input.idleExpiresAt.toISOString(),
        abs_expires_at: input.absExpiresAt.toISOString(),
        last_seen_at: now,
        revoked_at: null,
        revoked_reason: null,
        created_at: now,
      };
      sessions.set(s.id, s);
      return s;
    },
    async findSessionByTokenHash(tokenHash, audience) {
      for (const s of sessions.values()) if (s.token_hash === tokenHash && s.audience === audience) return s;
      return null;
    },
    async listActiveSessionsForUser(userId, audience) {
      const now = Date.now();
      return [...sessions.values()].filter((s) => s.user_id === userId && (!audience || s.audience === audience) && !s.revoked_at && new Date(s.idle_expires_at).getTime() > now);
    },
    async touchSessionIdleExpiry(sessionId, nextIdleExpiresAt) {
      const s = sessions.get(sessionId);
      if (s && !s.revoked_at) s.idle_expires_at = nextIdleExpiresAt.toISOString();
    },
    async rotateSession(input) {
      const old = sessions.get(input.oldSessionId);
      const now = new Date().toISOString();
      const next: AppAuthSession = {
        id: crypto.randomUUID(),
        user_id: input.userId,
        audience: input.audience,
        token_hash: input.newTokenHash,
        csrf_token_hash: input.newCsrfTokenHash,
        mfa_pending: input.mfaPending,
        mfa_verified_at: input.mfaVerifiedAt ? input.mfaVerifiedAt.toISOString() : null,
        replaced_by_id: null,
        user_agent: input.userAgent ?? null,
        ip_address: input.ipAddress ?? null,
        idle_expires_at: input.idleExpiresAt.toISOString(),
        abs_expires_at: input.absExpiresAt.toISOString(),
        last_seen_at: now,
        revoked_at: null,
        revoked_reason: null,
        created_at: now,
      };
      sessions.set(next.id, next);
      if (old) { old.revoked_at = now; old.replaced_by_id = next.id; old.revoked_reason = input.reason; }
      return next;
    },
    async revokeSessionByHash(hash, reason) {
      for (const s of sessions.values()) if (s.token_hash === hash && !s.revoked_at) { s.revoked_at = new Date().toISOString(); s.revoked_reason = reason ?? "logout"; }
    },
    async revokeSessionById(sessionId, userId, reason) {
      const s = sessions.get(sessionId);
      if (!s || s.user_id !== userId || s.revoked_at) return false;
      s.revoked_at = new Date().toISOString();
      s.revoked_reason = reason ?? "revoked";
      return true;
    },
    async revokeAllSessionsForUser(userId, reason, exceptSessionId) {
      const now = new Date().toISOString();
      for (const s of sessions.values()) {
        if (s.user_id === userId && s.id !== exceptSessionId && !s.revoked_at) { s.revoked_at = now; s.revoked_reason = reason ?? "logout_all"; }
      }
    },
    async createChallenge(input) {
      const now = new Date().toISOString();
      if (input.userId) {
        for (const c of challenges.values()) if (c.user_id === input.userId && c.purpose === input.purpose && !c.consumed_at) c.consumed_at = now;
      }
      const ch: AppAuthChallenge = {
        id: crypto.randomUUID(),
        user_id: input.userId ?? null,
        purpose: input.purpose,
        token_hash: input.tokenHash,
        pending_email: input.pendingEmail ?? null,
        challenge_data: input.challengeData ?? null,
        expires_at: input.expiresAt.toISOString(),
        consumed_at: null,
        created_at: now,
      };
      challenges.set(ch.id, ch);
      return ch;
    },
    async consumeChallenge(purpose: AuthChallengePurpose, tokenHash: string) {
      const now = Date.now();
      for (const c of challenges.values()) {
        if (c.purpose === purpose && c.token_hash === tokenHash && !c.consumed_at && new Date(c.expires_at).getTime() > now) {
          c.consumed_at = new Date().toISOString();
          return c;
        }
      }
      return null;
    },
    async listAuthenticatorsForUser(userId) {
      return [...authenticators.values()].filter((a) => a.user_id === userId && !a.revoked_at);
    },
    async findAuthenticatorByCredentialId(cid) {
      for (const a of authenticators.values()) if (a.kind === "webauthn" && a.credential_id === cid && !a.revoked_at) return a;
      return null;
    },
    async createOrReplacePendingTotp(input) {
      const now = new Date().toISOString();
      for (const a of authenticators.values()) if (a.user_id === input.userId && a.kind === "totp" && !a.verified_at && !a.revoked_at) a.revoked_at = now;
      const a: AppAuthAuthenticator = {
        id: crypto.randomUUID(),
        user_id: input.userId,
        kind: "totp",
        device_name: input.deviceName,
        credential_id: null,
        public_key: null,
        sign_count: 0,
        transports: [],
        secret_ciphertext: input.ciphertext,
        secret_iv: input.iv,
        secret_auth_tag: input.authTag,
        key_version: input.keyVersion,
        last_used_step: null,
        verified_at: null,
        last_used_at: null,
        revoked_at: null,
        created_at: now,
        updated_at: now,
      };
      authenticators.set(a.id, a);
      return a;
    },
    async confirmTotpAndReplaceRecoveryCodes(input) {
      const a = authenticators.get(input.authenticatorId);
      const now = new Date().toISOString();
      if (a) { a.verified_at = now; a.last_used_at = now; a.last_used_step = input.matchedStep; }
      for (const rc of recoveryCodes.values()) if (rc.userId === input.userId && !rc.consumedAt) rc.consumedAt = now;
      for (const h of input.codeHashes) recoveryCodes.set(h, { userId: input.userId, codeHash: h, consumedAt: null });
    },
    async updateTotpLastUsedStep(authenticatorId, step) {
      const a = authenticators.get(authenticatorId);
      if (!a || a.revoked_at || (a.last_used_step !== null && a.last_used_step >= step)) return false;
      a.last_used_step = step;
      a.last_used_at = new Date().toISOString();
      return true;
    },
    async createWebAuthnAuthenticator(input) {
      const now = new Date().toISOString();
      const a: AppAuthAuthenticator = {
        id: crypto.randomUUID(),
        user_id: input.userId,
        kind: "webauthn",
        device_name: input.deviceName,
        credential_id: input.credentialId,
        public_key: input.publicKey,
        sign_count: input.signCount,
        transports: input.transports,
        secret_ciphertext: null,
        secret_iv: null,
        secret_auth_tag: null,
        key_version: null,
        last_used_step: null,
        verified_at: now,
        last_used_at: null,
        revoked_at: null,
        created_at: now,
        updated_at: now,
      };
      authenticators.set(a.id, a);
      return a;
    },
    async updateWebAuthnCounter(id, next) {
      const a = authenticators.get(id);
      if (a) a.sign_count = next;
    },
    async revokeAuthenticator(id, userId) {
      const a = authenticators.get(id);
      if (!a || a.user_id !== userId || a.revoked_at) return false;
      a.revoked_at = new Date().toISOString();
      return true;
    },
    async replaceRecoveryCodes(userId, _batchId, codeHashes) {
      const now = new Date().toISOString();
      for (const rc of recoveryCodes.values()) if (rc.userId === userId && !rc.consumedAt) rc.consumedAt = now;
      for (const h of codeHashes) recoveryCodes.set(h, { userId, codeHash: h, consumedAt: null });
    },
    async consumeRecoveryCode(userId, codeHash) {
      const rc = recoveryCodes.get(codeHash);
      if (!rc || rc.userId !== userId || rc.consumedAt) return false;
      rc.consumedAt = new Date().toISOString();
      return true;
    },
    async countActiveRecoveryCodes(userId) {
      return [...recoveryCodes.values()].filter((r) => r.userId === userId && !r.consumedAt).length;
    },
    async recordAuthEvent(event) { events.push(event); },
  };

  return { repo, users, creds, sessions, authenticators, adminRoles, events };
}

const BASE_CONFIG = {
  sessionIdleSec: 3600,
  sessionAbsSec: 86400,
  adminSessionIdleSec: 1800,
  adminSessionAbsSec: 43200,
  totpEncryptionKey: TOTP_KEY,
  rpId: "cowatch.grkone.in",
  rpName: "CoWatch",
  rpOrigins: ["https://cowatch.grkone.in", "https://admin.cowatch.grkone.in"],
  appUrl: "https://cowatch.grkone.in",
  adminUrl: "https://admin.cowatch.grkone.in",
};

function extractToken(actionUrl?: string): string {
  assert.ok(actionUrl, "Expected actionUrl");
  const tok = new URL(actionUrl).searchParams.get("token");
  assert.ok(tok, "Expected token in actionUrl");
  return tok;
}

console.log("=== CoWatch Custom Auth Phase 3 Test Suite (Argon2id, Opaque Sessions, MFA) ===");

await test("test_argon2id_hash_and_verify", async () => {
  const { hash, algo, paramsVersion } = await hashPassword("GalaxyWatch!2027");
  assert.equal(algo, "argon2id");
  assert.ok(hash.startsWith("$argon2id$"));
  assert.deepEqual(await verifyPassword("GalaxyWatch!2027", hash, algo, paramsVersion), { valid: true, needsRehash: false });
  assert.deepEqual(await verifyPassword("WrongPassword!2027", hash, algo, paramsVersion), { valid: false, needsRehash: false });
});

await test("test_bcrypt_legacy_transparent_upgrade_to_argon2id", async () => {
  const { repo, creds } = createFakeRepo();
  const legacyHash = await bcrypt.hash("LegacyHash!2027", 8);
  const user = await repo.createUserWithIdentity({
    email: "legacy@gmail.com",
    passwordHash: legacyHash,
    passwordAlgo: "bcrypt_legacy" as PasswordAlgo,
    emailVerified: true,
    metadata: {},
    provider: "email",
    providerUserId: "legacy@gmail.com",
  });
  const svc = createAuthService({ repo, config: BASE_CONFIG });
  const issued = await svc.loginCustomer({ email: "legacy@gmail.com", password: "LegacyHash!2027" });
  assert.ok(issued.sessionToken);
  const upgraded = creds.get(user.id);
  assert.equal(upgraded?.password_algo, "argon2id");
  assert.ok(upgraded?.password_hash.startsWith("$argon2id$"));
});

await test("test_common_password_and_email_name_rejected", () => {
  assert.equal(checkPasswordPolicy("password123").ok, false);
  assert.equal(checkPasswordPolicy("short!1").ok, false);
  assert.equal(checkPasswordPolicy("MyKatamGanesh!1", "katamganesh@gmail.com").ok, false);
  assert.equal(checkPasswordPolicy("BrightOrbit!7492", "alice@gmail.com").ok, true);
});

await test("test_aes256gcm_totp_encryption_and_tamper_rejection", () => {
  const secret = generateTotpSecret();
  const enc = encryptSecret(secret, TOTP_KEY);
  assert.equal(decryptSecret(enc.ciphertext, enc.iv, enc.authTag, TOTP_KEY), secret);
  const tamperedTag = Buffer.from(enc.authTag);
  tamperedTag[0] ^= 0xff;
  assert.throws(() => decryptSecret(enc.ciphertext, enc.iv, tamperedTag, TOTP_KEY));
});

await test("test_totp_verification_and_replay_rejection", () => {
  const secret = generateTotpSecret();
  const nowMs = Date.now();
  const step = Math.floor(nowMs / 30_000);
  const code = computeTotpCode(secret, step);
  const first = verifyTotpCode(secret, code, { nowMs, lastUsedStep: null });
  assert.deepEqual(first, { valid: true, matchedStep: step });
  const replay = verifyTotpCode(secret, code, { nowMs, lastUsedStep: step });
  assert.deepEqual(replay, { valid: false, matchedStep: null });
});

await test("test_recovery_codes_single_use", () => {
  const codes = generateRecoveryCodes(10);
  assert.equal(codes.length, 10);
  assert.match(codes[0], /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.equal(hashRecoveryCode(codes[0]), hashRecoveryCode(codes[0].toLowerCase().replace("-", "")));
});

await test("test_register_verify_login_and_audience_isolation", async () => {
  const { repo, events } = createFakeRepo();
  const emails: AuthEmailEvent[] = [];
  const svc = createAuthService({ repo, config: BASE_CONFIG, sendAuthEmail: async (e) => { emails.push(e); } });

  await assert.rejects(
    () => svc.register({ email: "bad@evil.xyz", password: "BrightOrbit!7492", dateOfBirth: "1998-05-15" }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "UNSUPPORTED_EMAIL_DOMAIN",
  );
  await svc.register({ email: "alice@gmail.com", password: "BrightOrbit!7492", dateOfBirth: "1998-05-15" });
  await assert.rejects(
    () => svc.loginCustomer({ email: "alice@gmail.com", password: "BrightOrbit!7492" }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "EMAIL_NOT_VERIFIED",
  );
  await svc.verifyEmail(extractToken(emails[0].actionUrl));
  const issued = await svc.loginCustomer({ email: "alice@gmail.com", password: "BrightOrbit!7492" });
  assert.ok(await svc.validateSession(issued.sessionToken, "customer" as AuthAudience));
  assert.equal(await svc.validateSession(issued.sessionToken, "admin" as AuthAudience), null);

  // Confirm auth_events never contain passwords or session tokens
  const serialized = JSON.stringify(events);
  assert.ok(!serialized.includes("BrightOrbit!7492"));
  assert.ok(!serialized.includes(issued.sessionToken));
});

await test("test_admin_mandatory_mfa_totp_replay_recovery_and_last_authenticator_guard", async () => {
  const { repo, adminRoles } = createFakeRepo();
  const emails: AuthEmailEvent[] = [];
  const svc = createAuthService({ repo, config: BASE_CONFIG, sendAuthEmail: async (e) => { emails.push(e); } });

  await svc.register({ email: "owner@gmail.com", password: "StrongAdmin!9482", dateOfBirth: "1998-05-15" });
  await svc.verifyEmail(extractToken(emails[0].actionUrl));
  const user = await repo.findUserByEmail("owner@gmail.com");
  assert.ok(user);

  // Non-admin rejected
  await assert.rejects(
    () => svc.loginAdminStep1({ email: "owner@gmail.com", password: "StrongAdmin!9482" }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "ADMIN_ACCESS_DENIED",
  );

  // Grant admin role (existing 4-role model preserved)
  adminRoles.set(user.id, "super_admin");
  const step1 = await svc.loginAdminStep1({ email: "owner@gmail.com", password: "StrongAdmin!9482" });
  assert.equal(step1.mfaPending, true);
  // Pending MFA session MUST NOT pass full admin validation
  assert.equal(await svc.validateSession(step1.sessionToken, "admin"), null);
  assert.ok(await svc.validateSession(step1.sessionToken, "admin", { allowMfaPending: true }));

  // Enroll TOTP and confirm -> rotates into full admin session + issues 10 recovery codes
  const enrolled = await svc.enrollTotp(user);
  const currentStep = Math.floor(Date.now() / 30_000);
  const totpCode = computeTotpCode(enrolled.secret, currentStep);
  const confirmed = await svc.confirmTotpEnrollment({ user, session: step1.session, code: totpCode });
  assert.equal(confirmed.recoveryCodes.length, 10);
  assert.ok(confirmed.rotated);
  assert.equal(await svc.validateSession(step1.sessionToken, "admin", { allowMfaPending: true }), null);
  assert.ok(await svc.validateSession(confirmed.rotated.sessionToken, "admin"));

  // Cannot disable last active MFA authenticator as admin
  await assert.rejects(
    () => svc.disableAuthenticator(user, enrolled.authenticatorId),
    (err: unknown) => err instanceof AuthServiceError && err.code === "ADMIN_MFA_REQUIRED",
  );

  // Replaying same TOTP step MUST fail
  const step1b = await svc.loginAdminStep1({ email: "owner@gmail.com", password: "StrongAdmin!9482" });
  await assert.rejects(
    () => svc.completeAdminMfa({ pendingSession: step1b.session, user, method: "totp", code: totpCode }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "INVALID_MFA_CODE",
  );

  // Single-use recovery code works ONCE, fails on replay
  const rc = confirmed.recoveryCodes[0];
  const viaRecovery = await svc.completeAdminMfa({ pendingSession: step1b.session, user, method: "recovery_code", code: rc });
  assert.ok(await svc.validateSession(viaRecovery.sessionToken, "admin"));
  const step1c = await svc.loginAdminStep1({ email: "owner@gmail.com", password: "StrongAdmin!9482" });
  await assert.rejects(
    () => svc.completeAdminMfa({ pendingSession: step1c.session, user, method: "recovery_code", code: rc }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "INVALID_RECOVERY_CODE",
  );
});

await test("test_password_reset_revokes_existing_sessions", async () => {
  const { repo } = createFakeRepo();
  const emails: AuthEmailEvent[] = [];
  const svc = createAuthService({ repo, config: BASE_CONFIG, sendAuthEmail: async (e) => { emails.push(e); } });

  await svc.register({ email: "frank@gmail.com", password: "OldPassword!8392", dateOfBirth: "1998-05-15" });
  await svc.verifyEmail(extractToken(emails[0].actionUrl));
  const s1 = await svc.loginCustomer({ email: "frank@gmail.com", password: "OldPassword!8392" });
  await svc.forgotPassword("frank@gmail.com");
  const resetEvent = emails.filter((e) => e.type === "reset_password").at(-1);
  await svc.resetPassword(extractToken(resetEvent?.actionUrl), "NewPassword!9941");
  assert.equal(await svc.validateSession(s1.sessionToken, "customer"), null);
  await assert.rejects(() => svc.loginCustomer({ email: "frank@gmail.com", password: "OldPassword!8392" }));
  assert.ok((await svc.loginCustomer({ email: "frank@gmail.com", password: "NewPassword!9941" })).sessionToken);
});

await test("test_google_links_only_verified_email", async () => {
  const { repo } = createFakeRepo();
  const svc = createAuthService({
    repo,
    config: BASE_CONFIG,
    exchangeGoogleCode: async () => ({ sub: "g-sub-77", email: "eve@gmail.com", emailVerified: true, name: "Eve" }),
  });
  await svc.register({ email: "eve@gmail.com", password: "BrightOrbit!7492", dateOfBirth: "1998-05-15" });
  await assert.rejects(
    () => svc.completeGoogleLogin({ code: "c", codeVerifier: "v", redirectUri: "r" }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "EMAIL_NOT_VERIFIED_COLLISION",
  );
  const existing = await repo.findUserByEmail("eve@gmail.com");
  await repo.markEmailVerified(existing!.id);
  const linked = await svc.completeGoogleLogin({ code: "c", codeVerifier: "v", redirectUri: "r" });
  assert.equal(linked.user.id, existing!.id);
});

await test("test_parse_cookies_handles_malformed_percent_encoding", () => {
  const parsed = parseCookies("cw_sid=%; good=hello%20world; bad2=%E0%A4%A; empty=");
  assert.equal(parsed.good, "hello world");
  assert.equal(parsed.cw_sid, undefined);
  assert.equal(parsed.bad2, undefined);
  assert.equal(parsed.empty, "");
});

await test("test_admin_mfa_enrollment_bypass_blocked_when_already_enrolled", async () => {
  const { repo, adminRoles } = createFakeRepo();
  const emails: AuthEmailEvent[] = [];
  const svc = createAuthService({ repo, config: BASE_CONFIG, sendAuthEmail: async (e) => { emails.push(e); } });

  await svc.register({ email: "secadmin@gmail.com", password: "StrongAdmin!9482", dateOfBirth: "1998-05-15" });
  await svc.verifyEmail(extractToken(emails[0].actionUrl));
  const user = await repo.findUserByEmail("secadmin@gmail.com");
  assert.ok(user);
  adminRoles.set(user.id, "super_admin");

  const step1 = await svc.loginAdminStep1({ email: "secadmin@gmail.com", password: "StrongAdmin!9482" });
  const enrolled = await svc.enrollTotp(user, "Real Device", step1.session);
  const step = Math.floor(Date.now() / 30_000);
  await svc.confirmTotpEnrollment({ user, session: step1.session, code: computeTotpCode(enrolled.secret, step) });

  // Attacker with password only gets mfa_pending: true session
  const attackerStep1 = await svc.loginAdminStep1({ email: "secadmin@gmail.com", password: "StrongAdmin!9482" });
  assert.equal(attackerStep1.mfaPending, true);
  assert.equal(attackerStep1.mfaEnrolled, true);

  await assert.rejects(
    () => svc.enrollTotp(user, "Attacker Device", attackerStep1.session),
    (err: unknown) => err instanceof AuthServiceError && err.code === "MFA_ALREADY_ENROLLED",
  );
  await assert.rejects(
    () => svc.createPasskeyRegistrationOptions(user, attackerStep1.session),
    (err: unknown) => err instanceof AuthServiceError && err.code === "MFA_ALREADY_ENROLLED",
  );
  await assert.rejects(
    () => svc.confirmTotpEnrollment({ user, session: attackerStep1.session, code: "123456" }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "MFA_ALREADY_ENROLLED",
  );
  assert.equal(await svc.hasVerifiedAuthenticator(user.id), true);
});

await test("test_customer_login_enforces_mfa_pending_when_enrolled", async () => {
  const { repo } = createFakeRepo();
  const emails: AuthEmailEvent[] = [];
  const svc = createAuthService({ repo, config: BASE_CONFIG, sendAuthEmail: async (e) => { emails.push(e); } });

  await svc.register({ email: "mfaplayer@gmail.com", password: "BrightOrbit!7492", dateOfBirth: "1998-05-15" });
  await svc.verifyEmail(extractToken(emails[0].actionUrl));
  const user = await repo.findUserByEmail("mfaplayer@gmail.com");
  assert.ok(user);

  const login1 = await svc.loginCustomer({ email: "mfaplayer@gmail.com", password: "BrightOrbit!7492" });
  assert.equal(login1.mfaPending, false);

  const enrolled = await svc.enrollTotp(user, "Phone", login1.session);
  const step = Math.floor(Date.now() / 30_000);
  await svc.confirmTotpEnrollment({ user, session: login1.session, code: computeTotpCode(enrolled.secret, step) });

  const login2 = await svc.loginCustomer({ email: "mfaplayer@gmail.com", password: "BrightOrbit!7492" });
  assert.equal(login2.mfaPending, true);
  assert.equal(login2.mfaEnrolled, true);
  assert.equal(await svc.validateSession(login2.sessionToken, "customer"), null);
  assert.ok(await svc.validateSession(login2.sessionToken, "customer", { allowMfaPending: true }));

  // Verify TOTP step completion rotates into full customer session
  const nextStep = step + 1;
  const nextTotp = computeTotpCode(enrolled.secret, nextStep);
  const completed = await svc.completeCustomerMfa({
    pendingSession: login2.session,
    user,
    method: "totp",
    code: nextTotp,
  });
  assert.equal(completed.mfaPending, false);
  assert.equal(await svc.validateSession(login2.sessionToken, "customer", { allowMfaPending: true }), null);
  assert.ok(await svc.validateSession(completed.sessionToken, "customer"));

  // Recovery code works once for customer MFA, fails on replay
  const login3 = await svc.loginCustomer({ email: "mfaplayer@gmail.com", password: "BrightOrbit!7492" });
  const rc = enrolled ? (await svc.regenerateRecoveryCodes(user.id)).recoveryCodes[0] : "";
  const viaRc = await svc.completeCustomerMfa({
    pendingSession: login3.session,
    user,
    method: "recovery_code",
    code: rc,
  });
  assert.ok(await svc.validateSession(viaRc.sessionToken, "customer"));
  const login4 = await svc.loginCustomer({ email: "mfaplayer@gmail.com", password: "BrightOrbit!7492" });
  await assert.rejects(
    () => svc.completeCustomerMfa({ pendingSession: login4.session, user, method: "recovery_code", code: rc }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "INVALID_RECOVERY_CODE",
  );
});

await test("Router enforces CSRF on customer/admin logout and passkey verify with session cookie", async () => {
  const { repo, adminRoles } = createFakeRepo();
  const emails: AuthEmailEvent[] = [];
  const svc = createAuthService({
    repo,
    config: BASE_CONFIG,
    sendAuthEmail: async (e) => { emails.push(e); },
  });

  // Seed verified customer + verified admin user (with TOTP enrolled for admin)
  await svc.register({ email: "csrfuser@gmail.com", password: "StrongPassword!123", dateOfBirth: "1998-05-15", displayName: "Csrf User", termsAgreed: true });
  await svc.verifyEmail(extractToken(emails[0].actionUrl));
  const custLogin = await svc.loginCustomer({ email: "csrfuser@gmail.com", password: "StrongPassword!123" });

  await svc.register({ email: "csrfadmin@gmail.com", password: "StrongPassword!456", dateOfBirth: "1998-05-15", displayName: "Csrf Admin", termsAgreed: true });
  await svc.verifyEmail(extractToken(emails[1].actionUrl));
  const adminUser = (await repo.findUserByEmail("csrfadmin@gmail.com"))!;
  adminRoles.set(adminUser.id, "super_admin");
  const adminStep1 = await svc.loginAdminStep1({ email: "csrfadmin@gmail.com", password: "StrongPassword!456" });

  const app = express();
  app.use(express.json());
  app.use(createAuthRouter({ postgres: null, service: svc }));
  const srv = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (srv.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;
  try {
    // 1. Customer logout without cookie succeeds idempotently
    const noCookie = await fetch(`${base}/api/auth/logout`, { method: "POST" });
    assert.equal(noCookie.status, 200);

    // 2. Customer logout with active cookie and missing CSRF -> 403 and session remains active
    const badCsrf = await fetch(`${base}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: `cw_sid=${custLogin.sessionToken}` },
    });
    assert.equal(badCsrf.status, 403);
    assert.ok(await svc.validateSession(custLogin.sessionToken, "customer"));

    // 3. Customer passkey verify with active/pending cookie and missing CSRF -> 403
    const badPasskey = await fetch(`${base}/api/auth/mfa/passkey/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `cw_sid=${custLogin.sessionToken}` },
      body: JSON.stringify({ expectedChallenge: "dummy", response: {} }),
    });
    assert.equal(badPasskey.status, 403);

    // 4. Customer logout with valid CSRF -> 200 and session revoked
    const okLogout = await fetch(`${base}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: `cw_sid=${custLogin.sessionToken}`, "x-csrf-token": custLogin.csrfToken },
    });
    assert.equal(okLogout.status, 200);
    assert.equal(await svc.validateSession(custLogin.sessionToken, "customer"), null);

    // 5. Admin logout with pending/active cookie and missing CSRF -> 403; with valid CSRF -> 200
    const badAdminLogout = await fetch(`${base}/api/admin/auth/logout`, {
      method: "POST",
      headers: { Cookie: `cw_admin_sid=${adminStep1.sessionToken}` },
    });
    assert.equal(badAdminLogout.status, 403);
    assert.ok(await svc.validateSession(adminStep1.sessionToken, "admin", { allowMfaPending: true }));

    const okAdminLogout = await fetch(`${base}/api/admin/auth/logout`, {
      method: "POST",
      headers: { Cookie: `cw_admin_sid=${adminStep1.sessionToken}`, "x-csrf-token": adminStep1.csrfToken },
    });
    assert.equal(okAdminLogout.status, 200);
    assert.equal(await svc.validateSession(adminStep1.sessionToken, "admin", { allowMfaPending: true }), null);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

await test("test_register_enforces_server_side_18_plus_dob_and_stores_internally", async () => {
  const { repo, events } = createFakeRepo();
  const emails: AuthEmailEvent[] = [];
  const svc = createAuthService({ repo, config: BASE_CONFIG, sendAuthEmail: async (e) => { emails.push(e); } });

  // Missing / malformed / underage DOBs rejected before user creation
  await assert.rejects(
    () => svc.register({ email: "missing@gmail.com", password: "BrightOrbit!7492" }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "INVALID_DATE_OF_BIRTH",
  );
  await assert.rejects(
    () => svc.register({ email: "bad@gmail.com", password: "BrightOrbit!7492", dateOfBirth: "2024-02-31" }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "INVALID_DATE_OF_BIRTH",
  );
  await assert.rejects(
    () => svc.register({ email: "minor@gmail.com", password: "BrightOrbit!7492", dateOfBirth: "2015-06-01" }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "AGE_REQUIREMENT_NOT_MET",
  );
  assert.equal(await repo.findUserByEmail("minor@gmail.com"), null);
  assert.equal(emails.length, 0);

  // Valid adult DOB stored on app_auth.users.date_of_birth ONLY — never in metadata, public user, or auth events
  await svc.register({ email: "adult@gmail.com", password: "BrightOrbit!7492", dateOfBirth: "1998-05-15" });
  const user = await repo.findUserByEmail("adult@gmail.com");
  assert.ok(user);
  assert.equal(user.date_of_birth, "1998-05-15");
  const metaJson = JSON.stringify(user.raw_user_meta_data);
  const publicJson = JSON.stringify(toPublicUser(user));
  const eventsJson = JSON.stringify(events);
  assert.ok(!metaJson.includes("1998-05-15") && !metaJson.includes("dateOfBirth") && !metaJson.includes("date_of_birth"));
  assert.ok(!publicJson.includes("1998-05-15") && !publicJson.includes("dateOfBirth") && !publicJson.includes("date_of_birth"));
  assert.ok(!eventsJson.includes("1998-05-15"));
});

console.log(`\nCUSTOM AUTH PHASE 3 SUITE COMPLETE: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
process.exit(0);
