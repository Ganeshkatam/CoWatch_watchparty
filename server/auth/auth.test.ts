import assert from "node:assert/strict";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import {
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
  type AuthAudience,
  type PasswordAlgo,
} from "./crypto.ts";
import type { AppAuthIdentity, AppAuthSession, AppAuthToken, AppAuthUser, AuthTokenPurpose } from "./repository.ts";
import { AuthServiceError, createAuthService, type AuthEmailEvent } from "./service.ts";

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

function createFakeRepo() {
  const users = new Map<string, AppAuthUser>();
  const identities = new Map<string, AppAuthIdentity>();
  const sessions = new Map<string, AppAuthSession>();
  const tokens = new Map<string, AppAuthToken>();

  return {
    users,
    sessions,
    identities,
    tokens,
    async findUserById(id: string) {
      return users.get(id) || null;
    },
    async findUserByEmail(email: string) {
      const norm = email.trim().toLowerCase();
      for (const u of users.values()) if (u.email === norm) return u;
      return null;
    },
    async findIdentity(provider: "email" | "google", providerUserId: string) {
      return identities.get(`${provider}:${providerUserId}`) || null;
    },
    async createUserWithIdentity(input: {
      email: string;
      passwordHash: string | null;
      passwordAlgo: PasswordAlgo | null;
      emailVerified: boolean;
      metadata: Record<string, unknown>;
      provider: "email" | "google";
      providerUserId: string;
    }) {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const user: AppAuthUser = {
        id,
        email: input.email.trim().toLowerCase(),
        email_verified_at: input.emailVerified ? now : null,
        password_hash: input.passwordHash,
        password_algo: input.passwordAlgo,
        raw_user_meta_data: input.metadata,
        disabled_at: null,
        disabled_reason: null,
        last_sign_in_at: null,
        created_at: now,
        updated_at: now,
      };
      users.set(id, user);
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
    async upsertIdentity(input: { userId: string; provider: "email" | "google"; providerUserId: string; providerEmail: string }) {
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
    async updatePassword(userId: string, passwordHash: string, algo: PasswordAlgo) {
      const u = users.get(userId);
      if (u) {
        u.password_hash = passwordHash;
        u.password_algo = algo;
      }
    },
    async markEmailVerified(userId: string) {
      const u = users.get(userId);
      if (u && !u.email_verified_at) u.email_verified_at = new Date().toISOString();
    },
    async touchLastSignIn(userId: string) {
      const u = users.get(userId);
      if (u) u.last_sign_in_at = new Date().toISOString();
    },
    async createSession(input: {
      userId: string;
      familyId?: string;
      audience: AuthAudience;
      refreshTokenHash: string;
      expiresAt: Date;
      userAgent?: string | null;
      ipAddress?: string | null;
    }) {
      const s: AppAuthSession = {
        id: crypto.randomUUID(),
        user_id: input.userId,
        family_id: input.familyId || crypto.randomUUID(),
        audience: input.audience,
        refresh_token_hash: input.refreshTokenHash,
        replaced_by_id: null,
        user_agent: input.userAgent ?? null,
        ip_address: input.ipAddress ?? null,
        expires_at: input.expiresAt.toISOString(),
        revoked_at: null,
        last_used_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      };
      sessions.set(s.id, s);
      return s;
    },
    async findActiveSessionById(sessionId: string) {
      const s = sessions.get(sessionId);
      if (!s || s.revoked_at || new Date(s.expires_at).getTime() <= Date.now()) return null;
      const u = users.get(s.user_id);
      if (!u || u.disabled_at) return null;
      return { ...s, user_disabled_at: u.disabled_at, user_email_verified_at: u.email_verified_at };
    },
    async rotateSession(input: {
      refreshTokenHash: string;
      expectedAudience: AuthAudience;
      newRefreshTokenHash: string;
      newExpiresAt: Date;
    }) {
      let existing: AppAuthSession | undefined;
      for (const s of sessions.values()) {
        if (s.refresh_token_hash === input.refreshTokenHash) {
          existing = s;
          break;
        }
      }
      if (!existing || existing.audience !== input.expectedAudience) return { status: "invalid" as const };
      if (existing.replaced_by_id || existing.revoked_at) {
        for (const s of sessions.values()) {
          if (s.family_id === existing.family_id && !s.revoked_at) s.revoked_at = new Date().toISOString();
        }
        return { status: "replay" as const };
      }
      const user = users.get(existing.user_id);
      if (!user || user.disabled_at) return { status: "invalid" as const };
      const next: AppAuthSession = {
        ...existing,
        id: crypto.randomUUID(),
        refresh_token_hash: input.newRefreshTokenHash,
        replaced_by_id: null,
        expires_at: input.newExpiresAt.toISOString(),
        revoked_at: null,
        created_at: new Date().toISOString(),
      };
      existing.revoked_at = new Date().toISOString();
      existing.replaced_by_id = next.id;
      sessions.set(next.id, next);
      return { status: "ok" as const, session: next, user };
    },
    async revokeSessionByHash(hash: string) {
      for (const s of sessions.values()) if (s.refresh_token_hash === hash) s.revoked_at = new Date().toISOString();
    },
    async revokeAllSessionsForUser(userId: string, exceptSessionId?: string) {
      for (const s of sessions.values()) {
        if (s.user_id === userId && s.id !== exceptSessionId && !s.revoked_at) s.revoked_at = new Date().toISOString();
      }
    },
    async createToken(input: { userId: string; purpose: AuthTokenPurpose; tokenHash: string; expiresAt: Date }) {
      for (const t of tokens.values()) {
        if (t.user_id === input.userId && t.purpose === input.purpose && !t.consumed_at) t.consumed_at = new Date().toISOString();
      }
      const tok: AppAuthToken = {
        id: crypto.randomUUID(),
        user_id: input.userId,
        purpose: input.purpose,
        token_hash: input.tokenHash,
        pending_email: null,
        expires_at: input.expiresAt.toISOString(),
        consumed_at: null,
        created_at: new Date().toISOString(),
      };
      tokens.set(tok.id, tok);
      return tok;
    },
    async consumeToken(purpose: AuthTokenPurpose, tokenHash: string) {
      for (const t of tokens.values()) {
        if (t.purpose === purpose && t.token_hash === tokenHash && !t.consumed_at && new Date(t.expires_at).getTime() > Date.now()) {
          t.consumed_at = new Date().toISOString();
          return t;
        }
      }
      return null;
    },
  };
}

console.log("=== CoWatch Custom Auth Unit & Service Test Suite ===");

const SECRET = "test-secret-key-at-least-32-chars-long-0123456789";

await test("test_scrypt_hash_and_constant_time_verify", async () => {
  const hash = await hashPassword("Sup3rS3cret!Pass");
  assert.ok(hash.startsWith("scrypt$16384$8$1$"));
  assert.deepEqual(await verifyPassword("Sup3rS3cret!Pass", hash, "scrypt"), { valid: true, needsRehash: false });
  assert.deepEqual(await verifyPassword("WrongPassword1!", hash, "scrypt"), { valid: false, needsRehash: false });
});

await test("test_bcrypt_legacy_verifies_and_flags_rehash", async () => {
  const legacyHash = await bcrypt.hash("LegacyPass#2026", 8);
  assert.deepEqual(await verifyPassword("LegacyPass#2026", legacyHash, "bcrypt_legacy"), { valid: true, needsRehash: true });
  assert.deepEqual(await verifyPassword("WrongLegacy#2026", legacyHash, "bcrypt_legacy"), { valid: false, needsRehash: false });
});

await test("test_jwt_sign_verify_and_expiry", () => {
  const token = signAccessToken(
    { sub: "0852a8ca-bb53-4870-abd6-d5f368259e4f", email: "katamganesh61@gmail.com", aud: "admin", sid: "s1", emailVerified: true },
    SECRET,
    900,
    "cowatch",
  );
  const verified = verifyAccessToken(token, "admin", SECRET, "cowatch");
  assert.ok(verified);
  assert.equal(verified.aud, "admin");
  const expired = signAccessToken(
    { sub: "0852a8ca-bb53-4870-abd6-d5f368259e4f", email: "katamganesh61@gmail.com", aud: "customer", sid: "s2", emailVerified: true },
    SECRET,
    -10,
    "cowatch",
  );
  assert.equal(verifyAccessToken(expired, "customer", SECRET, "cowatch"), null);
});

await test("test_jwt_audience_mismatch_rejected", () => {
  const customerToken = signAccessToken(
    { sub: "u1", email: "a@gmail.com", aud: "customer", sid: "s1", emailVerified: true },
    SECRET,
    900,
    "cowatch",
  );
  assert.equal(verifyAccessToken(customerToken, "admin", SECRET, "cowatch"), null);
});

await test("test_jwt_tampered_signature_rejected", () => {
  const token = signAccessToken(
    { sub: "u1", email: "a@gmail.com", aud: "admin", sid: "s1", emailVerified: true },
    SECRET,
    900,
    "cowatch",
  );
  const [h, p, s] = token.split(".");
  const tamperedPayload = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, "base64url").toString("utf8")), sub: "evil" })).toString("base64url");
  assert.equal(verifyAccessToken(`${h}.${tamperedPayload}.${s}`, "admin", SECRET, "cowatch"), null);
});

await test("test_refresh_token_hash_only_stored", () => {
  const raw = generateOpaqueToken(32);
  assert.equal(sha256Hex(raw).length, 64);
  assert.notEqual(sha256Hex(raw), raw);
});

await test("test_signup_blocks_unapproved_domain_and_sends_verification", async () => {
  const repo = createFakeRepo();
  const emails: AuthEmailEvent[] = [];
  const svc = createAuthService({
    repo,
    config: { jwtSecret: SECRET, jwtIssuer: "cowatch", accessTtlSec: 900, refreshTtlSec: 3600, appUrl: "https://cowatch.grkone.in" },
    sendAuthEmail: async (e) => { emails.push(e); },
  });
  await assert.rejects(
    () => svc.signup({ email: "user@evil-temp-mail.xyz", password: "StrongPassword!1" }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "UNSUPPORTED_EMAIL_DOMAIN",
  );
  const res = await svc.signup({ email: "alice@gmail.com", password: "StrongPassword!1", displayName: "Alice" });
  assert.equal(res.status, "verification_sent");
  assert.equal(emails.length, 1);
  assert.equal(emails[0].type, "verify_email");
  assert.ok(emails[0].token);
});

await test("test_unverified_login_returns_EMAIL_NOT_VERIFIED", async () => {
  const repo = createFakeRepo();
  const emails: AuthEmailEvent[] = [];
  const svc = createAuthService({
    repo,
    config: { jwtSecret: SECRET, jwtIssuer: "cowatch", accessTtlSec: 900, refreshTtlSec: 3600, appUrl: "https://cowatch.grkone.in" },
    sendAuthEmail: async (e) => { emails.push(e); },
  });
  await svc.signup({ email: "bob@gmail.com", password: "StrongPassword!1" });
  await assert.rejects(
    () => svc.login({ email: "bob@gmail.com", password: "StrongPassword!1", audience: "customer" }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "EMAIL_NOT_VERIFIED",
  );
  await svc.verifyEmail(emails[0].token!);
  const login = await svc.login({ email: "bob@gmail.com", password: "StrongPassword!1", audience: "customer" });
  assert.ok(login.accessToken);
  assert.ok(login.refreshToken);
});

await test("test_refresh_replay_revokes_family", async () => {
  const repo = createFakeRepo();
  const emails: AuthEmailEvent[] = [];
  const svc = createAuthService({
    repo,
    config: { jwtSecret: SECRET, jwtIssuer: "cowatch", accessTtlSec: 900, refreshTtlSec: 3600, appUrl: "https://cowatch.grkone.in" },
    sendAuthEmail: async (e) => { emails.push(e); },
  });
  await svc.signup({ email: "carol@gmail.com", password: "StrongPassword!1" });
  await svc.verifyEmail(emails[0].token!);
  const s1 = await svc.login({ email: "carol@gmail.com", password: "StrongPassword!1", audience: "customer" });
  const s2 = await svc.refresh({ refreshToken: s1.refreshToken, audience: "customer" });
  assert.notEqual(s1.refreshToken, s2.refreshToken);

  // Replaying s1.refreshToken MUST revoke the entire family (including s2).
  await assert.rejects(
    () => svc.refresh({ refreshToken: s1.refreshToken, audience: "customer" }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "REFRESH_REUSE_DETECTED",
  );
  assert.equal(await svc.verifySessionToken(s2.accessToken, "customer"), null);
});

await test("test_admin_login_rejects_customer_refresh_cookie", async () => {
  const repo = createFakeRepo();
  const emails: AuthEmailEvent[] = [];
  const svc = createAuthService({
    repo,
    config: { jwtSecret: SECRET, jwtIssuer: "cowatch", accessTtlSec: 900, refreshTtlSec: 3600, appUrl: "https://cowatch.grkone.in" },
    sendAuthEmail: async (e) => { emails.push(e); },
  });
  await svc.signup({ email: "dan@gmail.com", password: "StrongPassword!1" });
  await svc.verifyEmail(emails[0].token!);
  const customerLogin = await svc.login({ email: "dan@gmail.com", password: "StrongPassword!1", audience: "customer" });
  await assert.rejects(
    () => svc.refresh({ refreshToken: customerLogin.refreshToken, audience: "admin" }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "INVALID_REFRESH_TOKEN",
  );
  assert.equal(await svc.verifySessionToken(customerLogin.accessToken, "admin"), null);
});

await test("test_google_links_only_verified_email", async () => {
  const repo = createFakeRepo();
  const svc = createAuthService({
    repo,
    config: { jwtSecret: SECRET, jwtIssuer: "cowatch", accessTtlSec: 900, refreshTtlSec: 3600, appUrl: "https://cowatch.grkone.in" },
    exchangeGoogleCode: async () => ({ sub: "g-123", email: "eve@gmail.com", emailVerified: true, name: "Eve" }),
  });
  await svc.signup({ email: "eve@gmail.com", password: "StrongPassword!1" });
  await assert.rejects(
    () => svc.completeGoogleLogin({ code: "c", codeVerifier: "v", redirectUri: "r", audience: "customer" }),
    (err: unknown) => err instanceof AuthServiceError && err.code === "EMAIL_NOT_VERIFIED_COLLISION",
  );
  const existing = await repo.findUserByEmail("eve@gmail.com");
  await repo.markEmailVerified(existing!.id);
  const res = await svc.completeGoogleLogin({ code: "c", codeVerifier: "v", redirectUri: "r", audience: "customer" });
  assert.equal(res.user.id, existing!.id);
});

await test("test_reset_password_revokes_existing_sessions", async () => {
  const repo = createFakeRepo();
  const emails: AuthEmailEvent[] = [];
  const svc = createAuthService({
    repo,
    config: { jwtSecret: SECRET, jwtIssuer: "cowatch", accessTtlSec: 900, refreshTtlSec: 3600, appUrl: "https://cowatch.grkone.in" },
    sendAuthEmail: async (e) => { emails.push(e); },
  });
  await svc.signup({ email: "frank@gmail.com", password: "OldPassword!1" });
  await svc.verifyEmail(emails[0].token!);
  const login = await svc.login({ email: "frank@gmail.com", password: "OldPassword!1", audience: "customer" });
  await svc.forgotPassword("frank@gmail.com", "customer");
  const resetTok = emails.filter((e) => e.type === "reset_password").at(-1)?.token!;
  await svc.resetPassword(resetTok, "NewPassword!2");
  assert.equal(await svc.verifySessionToken(login.accessToken, "customer"), null);
  await assert.rejects(() => svc.login({ email: "frank@gmail.com", password: "OldPassword!1", audience: "customer" }));
  const login2 = await svc.login({ email: "frank@gmail.com", password: "NewPassword!2", audience: "customer" });
  assert.ok(login2.accessToken);
});

await test("test_bcrypt_legacy_login_transparently_upgrades_to_scrypt", async () => {
  const repo = createFakeRepo();
  const legacyHash = await bcrypt.hash("OldBcrypt!2026", 8);
  const user = await repo.createUserWithIdentity({
    email: "legacy@gmail.com",
    passwordHash: legacyHash,
    passwordAlgo: "bcrypt_legacy",
    emailVerified: true,
    metadata: {},
    provider: "email",
    providerUserId: "legacy@gmail.com",
  });
  const svc = createAuthService({
    repo,
    config: { jwtSecret: SECRET, jwtIssuer: "cowatch", accessTtlSec: 900, refreshTtlSec: 3600, appUrl: "https://cowatch.grkone.in" },
  });
  const res = await svc.login({ email: "legacy@gmail.com", password: "OldBcrypt!2026", audience: "admin" });
  assert.ok(res.accessToken);
  const updated = await repo.findUserById(user.id);
  assert.equal(updated?.password_algo, "scrypt");
  assert.ok(updated?.password_hash?.startsWith("scrypt$16384$8$1$"));
});

console.log(`\nCUSTOM AUTH SUITE COMPLETE: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
