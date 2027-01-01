import type { Pool } from "pg";
import type { AuthAudience, PasswordAlgo } from "./crypto.ts";
import { invalidateCustomSessionByHash, invalidateCustomSessionForUser } from "../utils/supabase.ts";

export interface AppAuthUser {
  id: string;
  email: string;
  email_verified_at: string | null;
  raw_user_meta_data: Record<string, unknown>;
  date_of_birth?: string | null;
  disabled_at: string | null;
  disabled_reason: string | null;
  last_sign_in_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AppAuthCredential {
  user_id: string;
  password_hash: string;
  password_algo: PasswordAlgo;
  params_version: number;
  created_at: string;
  updated_at: string;
}

export interface AppAuthIdentity {
  id: string;
  user_id: string;
  provider: "email" | "google";
  provider_user_id: string;
  provider_email: string | null;
  last_sign_in_at: string | null;
  created_at: string;
}

export interface AppAuthSession {
  id: string;
  user_id: string;
  audience: AuthAudience;
  token_hash: string;
  csrf_token_hash: string;
  mfa_pending: boolean;
  mfa_verified_at: string | null;
  replaced_by_id: string | null;
  user_agent: string | null;
  ip_address: string | null;
  idle_expires_at: string;
  abs_expires_at: string;
  last_seen_at: string;
  revoked_at: string | null;
  revoked_reason: string | null;
  created_at: string;
}

export type AuthChallengePurpose =
  | "verify_email"
  | "reset_password"
  | "change_email"
  | "webauthn_register"
  | "webauthn_auth";

export interface AppAuthChallenge {
  id: string;
  user_id: string | null;
  purpose: AuthChallengePurpose;
  token_hash: string;
  pending_email: string | null;
  challenge_data: Record<string, unknown> | null;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
}

export interface AppAuthAuthenticator {
  id: string;
  user_id: string;
  kind: "webauthn" | "totp";
  device_name: string;
  credential_id: string | null;
  public_key: Buffer | null;
  sign_count: number;
  transports: string[];
  secret_ciphertext: Buffer | null;
  secret_iv: Buffer | null;
  secret_auth_tag: Buffer | null;
  key_version: number | null;
  last_used_step: number | null;
  verified_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuthEventInput {
  userId?: string | null;
  sessionId?: string | null;
  eventType: string;
  audience?: AuthAudience | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

const USER_COLS = `id, email, email_verified_at, raw_user_meta_data, disabled_at, disabled_reason, last_sign_in_at, created_at, updated_at`;
const SESSION_COLS = `id, user_id, audience, token_hash, csrf_token_hash, mfa_pending, mfa_verified_at, replaced_by_id,
  user_agent, ip_address, idle_expires_at, abs_expires_at, last_seen_at, revoked_at, revoked_reason, created_at`;
const AUTH_COLS = `id, user_id, kind, device_name, credential_id, public_key, sign_count, transports,
  secret_ciphertext, secret_iv, secret_auth_tag, key_version, last_used_step, verified_at, last_used_at, revoked_at, created_at, updated_at`;

export function createAuthRepository(pool: Pool) {
  return {
    async findUserById(id: string): Promise<AppAuthUser | null> {
      const res = await pool.query<AppAuthUser>(`SELECT ${USER_COLS} FROM app_auth.users WHERE id = $1::uuid LIMIT 1`, [id]);
      return res.rows[0] || null;
    },

    async findUserByEmail(email: string): Promise<AppAuthUser | null> {
      const res = await pool.query<AppAuthUser>(
        `SELECT ${USER_COLS} FROM app_auth.users WHERE lower(email) = $1 LIMIT 1`,
        [email.trim().toLowerCase()],
      );
      return res.rows[0] || null;
    },

    async findCredential(userId: string): Promise<AppAuthCredential | null> {
      const res = await pool.query<AppAuthCredential>(
        `SELECT user_id, password_hash, password_algo, params_version, created_at, updated_at
         FROM app_auth.user_credentials WHERE user_id = $1::uuid LIMIT 1`,
        [userId],
      );
      return res.rows[0] || null;
    },

    async findIdentity(provider: "email" | "google", providerUserId: string): Promise<AppAuthIdentity | null> {
      const res = await pool.query<AppAuthIdentity>(
        `SELECT id, user_id, provider, provider_user_id, provider_email, last_sign_in_at, created_at
         FROM app_auth.identities WHERE provider = $1 AND provider_user_id = $2 LIMIT 1`,
        [provider, providerUserId],
      );
      return res.rows[0] || null;
    },

    async findActiveAdminRole(userId: string): Promise<string | null> {
      const res = await pool.query<{ role: string }>(
        `SELECT role FROM public.admin_members WHERE user_id = $1::uuid AND revoked_at IS NULL LIMIT 1`,
        [userId],
      );
      return res.rows[0]?.role || null;
    },

    async createUserWithIdentity(input: {
      email: string;
      passwordHash: string | null;
      passwordAlgo: PasswordAlgo | null;
      paramsVersion?: number;
      emailVerified: boolean;
      metadata: Record<string, unknown>;
      dateOfBirth?: string | null;
      provider: "email" | "google";
      providerUserId: string;
    }): Promise<AppAuthUser> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const normalizedEmail = input.email.trim().toLowerCase();
        const userRes = await client.query<AppAuthUser>(
          `INSERT INTO app_auth.users (email, email_verified_at, raw_user_meta_data, date_of_birth)
           VALUES ($1, $2, $3::jsonb, $4::date)
           RETURNING ${USER_COLS}`,
          [
            normalizedEmail,
            input.emailVerified ? new Date().toISOString() : null,
            JSON.stringify(input.metadata || {}),
            input.dateOfBirth ?? null,
          ],
        );
        const user = userRes.rows[0];
        if (input.passwordHash && input.passwordAlgo) {
          await client.query(
            `INSERT INTO app_auth.user_credentials (user_id, password_hash, password_algo, params_version)
             VALUES ($1::uuid, $2, $3, $4)`,
            [user.id, input.passwordHash, input.passwordAlgo, input.paramsVersion ?? 1],
          );
        }
        await client.query(
          `INSERT INTO app_auth.identities (user_id, provider, provider_user_id, provider_email, last_sign_in_at)
           VALUES ($1::uuid, $2, $3, $4, clock_timestamp())`,
          [user.id, input.provider, input.provider === "email" ? user.id : input.providerUserId, normalizedEmail],
        );
        await client.query("COMMIT");
        return user;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async upsertIdentity(input: { userId: string; provider: "email" | "google"; providerUserId: string; providerEmail: string }): Promise<void> {
      await pool.query(
        `INSERT INTO app_auth.identities (user_id, provider, provider_user_id, provider_email, last_sign_in_at)
         VALUES ($1::uuid, $2, $3, $4, clock_timestamp())
         ON CONFLICT (provider, provider_user_id)
         DO UPDATE SET last_sign_in_at = clock_timestamp(), provider_email = EXCLUDED.provider_email`,
        [input.userId, input.provider, input.providerUserId, input.providerEmail.trim().toLowerCase()],
      );
    },

    async upsertPasswordCredential(userId: string, passwordHash: string, algo: PasswordAlgo, paramsVersion: number): Promise<void> {
      await pool.query(
        `INSERT INTO app_auth.user_credentials (user_id, password_hash, password_algo, params_version)
         VALUES ($1::uuid, $2, $3, $4)
         ON CONFLICT (user_id)
         DO UPDATE SET password_hash = EXCLUDED.password_hash,
                       password_algo = EXCLUDED.password_algo,
                       params_version = EXCLUDED.params_version`,
        [userId, passwordHash, algo, paramsVersion],
      );
    },

    async markEmailVerified(userId: string): Promise<void> {
      await pool.query(
        `UPDATE app_auth.users SET email_verified_at = COALESCE(email_verified_at, clock_timestamp()) WHERE id = $1::uuid`,
        [userId],
      );
    },

    async touchLastSignIn(userId: string): Promise<void> {
      await pool.query(`UPDATE app_auth.users SET last_sign_in_at = clock_timestamp() WHERE id = $1::uuid`, [userId]);
    },

    async resetPasswordAndRevokeSessions(userId: string, passwordHash: string, paramsVersion: number): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `INSERT INTO app_auth.user_credentials (user_id, password_hash, password_algo, params_version)
           VALUES ($1::uuid, $2, 'argon2id', $3)
           ON CONFLICT (user_id)
           DO UPDATE SET password_hash = EXCLUDED.password_hash,
                         password_algo = 'argon2id',
                         params_version = EXCLUDED.params_version`,
          [userId, passwordHash, paramsVersion],
        );
        await client.query(
          `UPDATE app_auth.users SET email_verified_at = COALESCE(email_verified_at, clock_timestamp()) WHERE id = $1::uuid`,
          [userId],
        );
        await client.query(
          `UPDATE app_auth.user_sessions
           SET revoked_at = COALESCE(revoked_at, clock_timestamp()), revoked_reason = COALESCE(revoked_reason, 'password_reset')
           WHERE user_id = $1::uuid AND revoked_at IS NULL`,
          [userId],
        );
        await client.query("COMMIT");
        invalidateCustomSessionForUser(userId);
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async disableUserAndRevokeSessions(userId: string, reason: string): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `UPDATE app_auth.users SET disabled_at = clock_timestamp(), disabled_reason = $2 WHERE id = $1::uuid`,
          [userId, reason.slice(0, 500)],
        );
        await client.query(
          `UPDATE app_auth.user_sessions
           SET revoked_at = COALESCE(revoked_at, clock_timestamp()), revoked_reason = COALESCE(revoked_reason, 'account_disabled')
           WHERE user_id = $1::uuid AND revoked_at IS NULL`,
          [userId],
        );
        await client.query("COMMIT");
        invalidateCustomSessionForUser(userId);
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async enableUser(userId: string): Promise<void> {
      await pool.query(`UPDATE app_auth.users SET disabled_at = NULL, disabled_reason = NULL WHERE id = $1::uuid`, [userId]);
    },

    async deleteUser(userId: string): Promise<boolean> {
      const res = await pool.query(`DELETE FROM app_auth.users WHERE id = $1::uuid`, [userId]);
      return (res.rowCount ?? 0) > 0;
    },

    // ── Opaque Server-Managed Sessions ──────────────────────────────────────
    async createSession(input: {
      userId: string;
      audience: AuthAudience;
      tokenHash: string;
      csrfTokenHash: string;
      mfaPending: boolean;
      mfaVerifiedAt?: Date | null;
      idleExpiresAt: Date;
      absExpiresAt: Date;
      userAgent?: string | null;
      ipAddress?: string | null;
    }): Promise<AppAuthSession> {
      const res = await pool.query<AppAuthSession>(
        `INSERT INTO app_auth.user_sessions (
           user_id, audience, token_hash, csrf_token_hash, mfa_pending, mfa_verified_at,
           idle_expires_at, abs_expires_at, user_agent, ip_address
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING ${SESSION_COLS}`,
        [
          input.userId,
          input.audience,
          input.tokenHash,
          input.csrfTokenHash,
          input.mfaPending,
          input.mfaPending ? null : (input.mfaVerifiedAt ? input.mfaVerifiedAt.toISOString() : null),
          input.idleExpiresAt.toISOString(),
          input.absExpiresAt.toISOString(),
          input.userAgent ? input.userAgent.slice(0, 500) : null,
          input.ipAddress ? input.ipAddress.slice(0, 100) : null,
        ],
      );
      return res.rows[0];
    },

    async findSessionByTokenHash(tokenHash: string, audience: AuthAudience): Promise<AppAuthSession | null> {
      const res = await pool.query<AppAuthSession>(
        `SELECT ${SESSION_COLS} FROM app_auth.user_sessions WHERE token_hash = $1 AND audience = $2 LIMIT 1`,
        [tokenHash, audience],
      );
      return res.rows[0] || null;
    },

    async listActiveSessionsForUser(userId: string, audience?: AuthAudience): Promise<AppAuthSession[]> {
      const res = audience
        ? await pool.query<AppAuthSession>(
            `SELECT ${SESSION_COLS} FROM app_auth.user_sessions
             WHERE user_id = $1::uuid AND audience = $2 AND revoked_at IS NULL
               AND idle_expires_at > clock_timestamp() AND abs_expires_at > clock_timestamp()
             ORDER BY last_seen_at DESC`,
            [userId, audience],
          )
        : await pool.query<AppAuthSession>(
            `SELECT ${SESSION_COLS} FROM app_auth.user_sessions
             WHERE user_id = $1::uuid AND revoked_at IS NULL
               AND idle_expires_at > clock_timestamp() AND abs_expires_at > clock_timestamp()
             ORDER BY last_seen_at DESC`,
            [userId],
          );
      return res.rows;
    },

    async touchSessionIdleExpiry(sessionId: string, nextIdleExpiresAt: Date): Promise<void> {
      await pool.query(
        `UPDATE app_auth.user_sessions
         SET last_seen_at = clock_timestamp(),
             idle_expires_at = LEAST(abs_expires_at, $2::timestamptz)
         WHERE id = $1::uuid AND revoked_at IS NULL`,
        [sessionId, nextIdleExpiresAt.toISOString()],
      );
    },

    async rotateSession(input: {
      oldSessionId: string;
      userId: string;
      audience: AuthAudience;
      newTokenHash: string;
      newCsrfTokenHash: string;
      mfaPending: boolean;
      mfaVerifiedAt: Date | null;
      idleExpiresAt: Date;
      absExpiresAt: Date;
      reason: string;
      userAgent?: string | null;
      ipAddress?: string | null;
    }): Promise<AppAuthSession> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        // Atomically claim and revoke the old session first so concurrent rotations cannot mint two sessions.
        const revoked = await client.query(
          `UPDATE app_auth.user_sessions
           SET revoked_at = clock_timestamp(), revoked_reason = $2
           WHERE id = $1::uuid AND revoked_at IS NULL
           RETURNING id`,
          [input.oldSessionId, input.reason.slice(0, 120)],
        );
        if ((revoked.rowCount ?? 0) !== 1) {
          throw new Error("SESSION_ALREADY_ROTATED");
        }
        const nextRes = await client.query<AppAuthSession>(
          `INSERT INTO app_auth.user_sessions (
             user_id, audience, token_hash, csrf_token_hash, mfa_pending, mfa_verified_at,
             idle_expires_at, abs_expires_at, user_agent, ip_address
           ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING ${SESSION_COLS}`,
          [
            input.userId,
            input.audience,
            input.newTokenHash,
            input.newCsrfTokenHash,
            input.mfaPending,
            input.mfaPending ? null : (input.mfaVerifiedAt ? input.mfaVerifiedAt.toISOString() : null),
            input.idleExpiresAt.toISOString(),
            input.absExpiresAt.toISOString(),
            input.userAgent ? input.userAgent.slice(0, 500) : null,
            input.ipAddress ? input.ipAddress.slice(0, 100) : null,
          ],
        );
        const next = nextRes.rows[0];
        await client.query(
          `UPDATE app_auth.user_sessions
           SET replaced_by_id = $2::uuid
           WHERE id = $1::uuid`,
          [input.oldSessionId, next.id],
        );
        await client.query("COMMIT");
        return next;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async revokeSessionByHash(tokenHash: string, reason = "logout"): Promise<void> {
      await pool.query(
        `UPDATE app_auth.user_sessions
         SET revoked_at = COALESCE(revoked_at, clock_timestamp()), revoked_reason = COALESCE(revoked_reason, $2)
         WHERE token_hash = $1 AND revoked_at IS NULL`,
        [tokenHash, reason.slice(0, 120)],
      );
      invalidateCustomSessionByHash(tokenHash);
    },

    async revokeSessionById(sessionId: string, userId: string, reason = "revoked_by_user"): Promise<boolean> {
      const res = await pool.query(
        `UPDATE app_auth.user_sessions
         SET revoked_at = COALESCE(revoked_at, clock_timestamp()), revoked_reason = COALESCE(revoked_reason, $3)
         WHERE id = $1::uuid AND user_id = $2::uuid AND revoked_at IS NULL`,
        [sessionId, userId, reason.slice(0, 120)],
      );
      if ((res.rowCount ?? 0) > 0) invalidateCustomSessionForUser(userId);
      return (res.rowCount ?? 0) > 0;
    },

    async revokeAllSessionsForUser(userId: string, reason = "logout_all", exceptSessionId?: string): Promise<void> {
      if (exceptSessionId) {
        await pool.query(
          `UPDATE app_auth.user_sessions
           SET revoked_at = COALESCE(revoked_at, clock_timestamp()), revoked_reason = COALESCE(revoked_reason, $3)
           WHERE user_id = $1::uuid AND id <> $2::uuid AND revoked_at IS NULL`,
          [userId, exceptSessionId, reason.slice(0, 120)],
        );
      } else {
        await pool.query(
          `UPDATE app_auth.user_sessions
           SET revoked_at = COALESCE(revoked_at, clock_timestamp()), revoked_reason = COALESCE(revoked_reason, $2)
           WHERE user_id = $1::uuid AND revoked_at IS NULL`,
          [userId, reason.slice(0, 120)],
        );
      }
      invalidateCustomSessionForUser(userId);
    },

    // ── Single-Use Challenges ───────────────────────────────────────────────
    async createChallenge(input: {
      userId?: string | null;
      purpose: AuthChallengePurpose;
      tokenHash: string;
      pendingEmail?: string | null;
      challengeData?: Record<string, unknown> | null;
      expiresAt: Date;
    }): Promise<AppAuthChallenge> {
      if (input.userId) {
        await pool.query(
          `UPDATE app_auth.auth_challenges
           SET consumed_at = clock_timestamp()
           WHERE user_id = $1::uuid AND purpose = $2 AND consumed_at IS NULL`,
          [input.userId, input.purpose],
        );
      }
      const res = await pool.query<AppAuthChallenge>(
        `INSERT INTO app_auth.auth_challenges (user_id, purpose, token_hash, pending_email, challenge_data, expires_at)
         VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6)
         RETURNING id, user_id, purpose, token_hash, pending_email, challenge_data, expires_at, consumed_at, created_at`,
        [
          input.userId ?? null,
          input.purpose,
          input.tokenHash,
          input.pendingEmail ? input.pendingEmail.trim().toLowerCase() : null,
          input.challengeData ? JSON.stringify(input.challengeData) : null,
          input.expiresAt.toISOString(),
        ],
      );
      return res.rows[0];
    },

    async consumeChallenge(purpose: AuthChallengePurpose, tokenHash: string): Promise<AppAuthChallenge | null> {
      const res = await pool.query<AppAuthChallenge>(
        `UPDATE app_auth.auth_challenges
         SET consumed_at = clock_timestamp()
         WHERE token_hash = $1 AND purpose = $2 AND consumed_at IS NULL AND expires_at > clock_timestamp()
         RETURNING id, user_id, purpose, token_hash, pending_email, challenge_data, expires_at, consumed_at, created_at`,
        [tokenHash, purpose],
      );
      return res.rows[0] || null;
    },

    // ── Authenticators (WebAuthn + Encrypted TOTP) ──────────────────────────
    async listAuthenticatorsForUser(userId: string): Promise<AppAuthAuthenticator[]> {
      const res = await pool.query<AppAuthAuthenticator>(
        `SELECT ${AUTH_COLS} FROM app_auth.user_authenticators
         WHERE user_id = $1::uuid AND revoked_at IS NULL
         ORDER BY created_at ASC`,
        [userId],
      );
      return res.rows;
    },

    async findAuthenticatorByCredentialId(credentialId: string): Promise<AppAuthAuthenticator | null> {
      const res = await pool.query<AppAuthAuthenticator>(
        `SELECT ${AUTH_COLS} FROM app_auth.user_authenticators
         WHERE kind = 'webauthn' AND credential_id = $1 AND revoked_at IS NULL LIMIT 1`,
        [credentialId],
      );
      return res.rows[0] || null;
    },

    async createOrReplacePendingTotp(input: {
      userId: string;
      deviceName: string;
      ciphertext: Buffer;
      iv: Buffer;
      authTag: Buffer;
      keyVersion: number;
    }): Promise<AppAuthAuthenticator> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `UPDATE app_auth.user_authenticators
           SET revoked_at = clock_timestamp()
           WHERE user_id = $1::uuid AND kind = 'totp' AND verified_at IS NULL AND revoked_at IS NULL`,
          [input.userId],
        );
        const res = await client.query<AppAuthAuthenticator>(
          `INSERT INTO app_auth.user_authenticators (
             user_id, kind, device_name, secret_ciphertext, secret_iv, secret_auth_tag, key_version
           ) VALUES ($1::uuid, 'totp', $2, $3, $4, $5, $6)
           RETURNING ${AUTH_COLS}`,
          [input.userId, input.deviceName.slice(0, 100), input.ciphertext, input.iv, input.authTag, input.keyVersion],
        );
        await client.query("COMMIT");
        return res.rows[0];
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async confirmTotpAndReplaceRecoveryCodes(input: {
      authenticatorId: string;
      userId: string;
      matchedStep: number;
      batchId: string;
      codeHashes: string[];
    }): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const verified = await client.query(
          `UPDATE app_auth.user_authenticators
           SET verified_at = clock_timestamp(),
               last_used_at = clock_timestamp(),
               last_used_step = $3
           WHERE id = $1::uuid AND user_id = $2::uuid AND verified_at IS NULL AND revoked_at IS NULL`,
          [input.authenticatorId, input.userId, input.matchedStep],
        );
        if ((verified.rowCount ?? 0) !== 1) {
          throw new Error("TOTP_PENDING_CONFLICT");
        }
        await client.query(
          `UPDATE app_auth.recovery_codes SET consumed_at = clock_timestamp()
           WHERE user_id = $1::uuid AND consumed_at IS NULL`,
          [input.userId],
        );
        for (const h of input.codeHashes) {
          await client.query(
            `INSERT INTO app_auth.recovery_codes (user_id, batch_id, code_hash) VALUES ($1::uuid, $2::uuid, $3)`,
            [input.userId, input.batchId, h],
          );
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async updateTotpLastUsedStep(authenticatorId: string, step: number): Promise<boolean> {
      const res = await pool.query(
        `UPDATE app_auth.user_authenticators
         SET last_used_step = $2, last_used_at = clock_timestamp()
         WHERE id = $1::uuid AND revoked_at IS NULL AND (last_used_step IS NULL OR last_used_step < $2)`,
        [authenticatorId, step],
      );
      return (res.rowCount ?? 0) === 1;
    },

    async createWebAuthnAuthenticator(input: {
      userId: string;
      deviceName: string;
      credentialId: string;
      publicKey: Buffer;
      signCount: number;
      transports: string[];
    }): Promise<AppAuthAuthenticator> {
      const res = await pool.query<AppAuthAuthenticator>(
        `INSERT INTO app_auth.user_authenticators (
           user_id, kind, device_name, credential_id, public_key, sign_count, transports, verified_at
         ) VALUES ($1::uuid, 'webauthn', $2, $3, $4, $5, $6, clock_timestamp())
         RETURNING ${AUTH_COLS}`,
        [input.userId, input.deviceName.slice(0, 100), input.credentialId, input.publicKey, input.signCount, input.transports],
      );
      return res.rows[0];
    },

    async updateWebAuthnCounter(authenticatorId: string, nextCount: number): Promise<void> {
      await pool.query(
        `UPDATE app_auth.user_authenticators
         SET sign_count = GREATEST(sign_count, $2), last_used_at = clock_timestamp()
         WHERE id = $1::uuid`,
        [authenticatorId, nextCount],
      );
    },

    async revokeAuthenticator(authenticatorId: string, userId: string): Promise<boolean> {
      const res = await pool.query(
        `UPDATE app_auth.user_authenticators SET revoked_at = clock_timestamp()
         WHERE id = $1::uuid AND user_id = $2::uuid AND revoked_at IS NULL`,
        [authenticatorId, userId],
      );
      return (res.rowCount ?? 0) > 0;
    },

    async replaceRecoveryCodes(userId: string, batchId: string, codeHashes: string[]): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `UPDATE app_auth.recovery_codes SET consumed_at = clock_timestamp()
           WHERE user_id = $1::uuid AND consumed_at IS NULL`,
          [userId],
        );
        for (const h of codeHashes) {
          await client.query(
            `INSERT INTO app_auth.recovery_codes (user_id, batch_id, code_hash) VALUES ($1::uuid, $2::uuid, $3)`,
            [userId, batchId, h],
          );
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async consumeRecoveryCode(userId: string, codeHash: string): Promise<boolean> {
      const res = await pool.query(
        `UPDATE app_auth.recovery_codes
         SET consumed_at = clock_timestamp()
         WHERE user_id = $1::uuid AND code_hash = $2 AND consumed_at IS NULL`,
        [userId, codeHash],
      );
      return (res.rowCount ?? 0) === 1;
    },

    async countActiveRecoveryCodes(userId: string): Promise<number> {
      const res = await pool.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM app_auth.recovery_codes WHERE user_id = $1::uuid AND consumed_at IS NULL`,
        [userId],
      );
      return res.rows[0]?.cnt ?? 0;
    },

    // ── Append-Only Security Event History ──────────────────────────────────
    async recordAuthEvent(event: AuthEventInput): Promise<void> {
      await pool.query(
        `INSERT INTO app_auth.auth_events (user_id, session_id, event_type, audience, ip_address, user_agent, metadata)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::jsonb)`,
        [
          event.userId ?? null,
          event.sessionId ?? null,
          event.eventType.slice(0, 80),
          event.audience ?? null,
          event.ipAddress ? event.ipAddress.slice(0, 100) : null,
          event.userAgent ? event.userAgent.slice(0, 500) : null,
          JSON.stringify(event.metadata || {}),
        ],
      );
    },
  };
}

export type AuthRepository = ReturnType<typeof createAuthRepository>;
