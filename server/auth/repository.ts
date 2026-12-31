import type { Pool, PoolClient } from "pg";
import type { AuthAudience, PasswordAlgo } from "./crypto.ts";

export interface AppAuthUser {
  id: string;
  email: string;
  email_verified_at: string | null;
  password_hash: string | null;
  password_algo: PasswordAlgo | null;
  raw_user_meta_data: Record<string, unknown>;
  disabled_at: string | null;
  disabled_reason: string | null;
  last_sign_in_at: string | null;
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
  family_id: string;
  audience: AuthAudience;
  refresh_token_hash: string;
  replaced_by_id: string | null;
  user_agent: string | null;
  ip_address: string | null;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export type AuthTokenPurpose = "verify_email" | "reset_password" | "change_email";

export interface AppAuthToken {
  id: string;
  user_id: string;
  purpose: AuthTokenPurpose;
  token_hash: string;
  pending_email: string | null;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
}

const USER_COLUMNS = `id, email, email_verified_at, password_hash, password_algo, raw_user_meta_data,
  disabled_at, disabled_reason, last_sign_in_at, created_at, updated_at`;

const SESSION_COLUMNS = `id, user_id, family_id, audience, refresh_token_hash, replaced_by_id,
  user_agent, ip_address, expires_at, revoked_at, last_used_at, created_at`;

export function createAuthRepository(pool: Pool) {
  return {
    async findUserById(id: string): Promise<AppAuthUser | null> {
      const res = await pool.query<AppAuthUser>(
        `SELECT ${USER_COLUMNS} FROM app_auth.users WHERE id = $1::uuid LIMIT 1`,
        [id],
      );
      return res.rows[0] || null;
    },

    async findUserByEmail(email: string): Promise<AppAuthUser | null> {
      const normalized = email.trim().toLowerCase();
      const res = await pool.query<AppAuthUser>(
        `SELECT ${USER_COLUMNS} FROM app_auth.users WHERE lower(email) = $1 LIMIT 1`,
        [normalized],
      );
      return res.rows[0] || null;
    },

    async findIdentity(provider: "email" | "google", providerUserId: string): Promise<AppAuthIdentity | null> {
      const res = await pool.query<AppAuthIdentity>(
        `SELECT id, user_id, provider, provider_user_id, provider_email, last_sign_in_at, created_at
         FROM app_auth.identities
         WHERE provider = $1 AND provider_user_id = $2
         LIMIT 1`,
        [provider, providerUserId],
      );
      return res.rows[0] || null;
    },

    async createUserWithIdentity(input: {
      email: string;
      passwordHash: string | null;
      passwordAlgo: PasswordAlgo | null;
      emailVerified: boolean;
      metadata: Record<string, unknown>;
      provider: "email" | "google";
      providerUserId: string;
    }): Promise<AppAuthUser> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const normalizedEmail = input.email.trim().toLowerCase();
        const userRes = await client.query<AppAuthUser>(
          `INSERT INTO app_auth.users (
             email, email_verified_at, password_hash, password_algo, raw_user_meta_data
           ) VALUES ($1, $2, $3, $4, $5::jsonb)
           RETURNING ${USER_COLUMNS}`,
          [
            normalizedEmail,
            input.emailVerified ? new Date().toISOString() : null,
            input.passwordHash,
            input.passwordAlgo,
            JSON.stringify(input.metadata || {}),
          ],
        );
        const user = userRes.rows[0];
        await client.query(
          `INSERT INTO app_auth.identities (user_id, provider, provider_user_id, provider_email, last_sign_in_at)
           VALUES ($1::uuid, $2, $3, $4, clock_timestamp())`,
          [
            user.id,
            input.provider,
            input.provider === "email" ? user.id : input.providerUserId,
            normalizedEmail,
          ],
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

    async upsertIdentity(input: {
      userId: string;
      provider: "email" | "google";
      providerUserId: string;
      providerEmail: string;
    }): Promise<void> {
      await pool.query(
        `INSERT INTO app_auth.identities (user_id, provider, provider_user_id, provider_email, last_sign_in_at)
         VALUES ($1::uuid, $2, $3, $4, clock_timestamp())
         ON CONFLICT (provider, provider_user_id)
         DO UPDATE SET last_sign_in_at = clock_timestamp(), provider_email = EXCLUDED.provider_email`,
        [input.userId, input.provider, input.providerUserId, input.providerEmail.trim().toLowerCase()],
      );
    },

    async updatePassword(userId: string, passwordHash: string, algo: PasswordAlgo): Promise<void> {
      await pool.query(
        `UPDATE app_auth.users
         SET password_hash = $2, password_algo = $3
         WHERE id = $1::uuid`,
        [userId, passwordHash, algo],
      );
    },

    async markEmailVerified(userId: string): Promise<void> {
      await pool.query(
        `UPDATE app_auth.users
         SET email_verified_at = COALESCE(email_verified_at, clock_timestamp())
         WHERE id = $1::uuid`,
        [userId],
      );
    },

    async touchLastSignIn(userId: string): Promise<void> {
      await pool.query(
        `UPDATE app_auth.users SET last_sign_in_at = clock_timestamp() WHERE id = $1::uuid`,
        [userId],
      );
    },

    async disableUserAndRevokeSessions(userId: string, reason: string): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `UPDATE app_auth.users
           SET disabled_at = clock_timestamp(), disabled_reason = $2
           WHERE id = $1::uuid`,
          [userId, reason],
        );
        await client.query(
          `UPDATE app_auth.sessions
           SET revoked_at = COALESCE(revoked_at, clock_timestamp())
           WHERE user_id = $1::uuid AND revoked_at IS NULL`,
          [userId],
        );
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async enableUser(userId: string): Promise<void> {
      await pool.query(
        `UPDATE app_auth.users SET disabled_at = NULL, disabled_reason = NULL WHERE id = $1::uuid`,
        [userId],
      );
    },

    async deleteUser(userId: string): Promise<boolean> {
      const res = await pool.query(`DELETE FROM app_auth.users WHERE id = $1::uuid`, [userId]);
      return (res.rowCount ?? 0) > 0;
    },

    async createSession(input: {
      userId: string;
      familyId?: string;
      audience: AuthAudience;
      refreshTokenHash: string;
      expiresAt: Date;
      userAgent?: string | null;
      ipAddress?: string | null;
      client?: PoolClient;
    }): Promise<AppAuthSession> {
      const runner = input.client ?? pool;
      const res = await runner.query<AppAuthSession>(
        `INSERT INTO app_auth.sessions (
           user_id, family_id, audience, refresh_token_hash, expires_at, user_agent, ip_address, last_used_at
         ) VALUES ($1::uuid, COALESCE($2::uuid, gen_random_uuid()), $3, $4, $5, $6, $7, clock_timestamp())
         RETURNING ${SESSION_COLUMNS}`,
        [
          input.userId,
          input.familyId ?? null,
          input.audience,
          input.refreshTokenHash,
          input.expiresAt.toISOString(),
          input.userAgent ? input.userAgent.slice(0, 400) : null,
          input.ipAddress ? input.ipAddress.slice(0, 100) : null,
        ],
      );
      return res.rows[0];
    },

    async findActiveSessionById(sessionId: string): Promise<(AppAuthSession & { user_disabled_at: string | null; user_email_verified_at: string | null }) | null> {
      const res = await pool.query<AppAuthSession & { user_disabled_at: string | null; user_email_verified_at: string | null }>(
        `SELECT s.id, s.user_id, s.family_id, s.audience, s.refresh_token_hash, s.replaced_by_id,
                s.user_agent, s.ip_address, s.expires_at, s.revoked_at, s.last_used_at, s.created_at,
                u.disabled_at AS user_disabled_at, u.email_verified_at AS user_email_verified_at
         FROM app_auth.sessions s
         INNER JOIN app_auth.users u ON u.id = s.user_id
         WHERE s.id = $1::uuid
         LIMIT 1`,
        [sessionId],
      );
      const row = res.rows[0];
      if (!row || row.revoked_at || new Date(row.expires_at).getTime() <= Date.now() || row.user_disabled_at) {
        return null;
      }
      return row;
    },

    /**
     * Atomically rotates a refresh session.
     * If the token hash was already replaced/revoked (replay attack), revokes the entire family.
     */
    async rotateSession(input: {
      refreshTokenHash: string;
      expectedAudience: AuthAudience;
      newRefreshTokenHash: string;
      newExpiresAt: Date;
      userAgent?: string | null;
      ipAddress?: string | null;
    }): Promise<{ status: "ok"; session: AppAuthSession; user: AppAuthUser } | { status: "replay" | "invalid" }> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const existingRes = await client.query<AppAuthSession>(
          `SELECT ${SESSION_COLUMNS}
           FROM app_auth.sessions
           WHERE refresh_token_hash = $1
           FOR UPDATE`,
          [input.refreshTokenHash],
        );
        const existing = existingRes.rows[0];
        if (!existing || existing.audience !== input.expectedAudience) {
          await client.query("ROLLBACK");
          return { status: "invalid" };
        }
        if (existing.replaced_by_id || existing.revoked_at) {
          await client.query(
            `UPDATE app_auth.sessions
             SET revoked_at = COALESCE(revoked_at, clock_timestamp())
             WHERE family_id = $1::uuid AND revoked_at IS NULL`,
            [existing.family_id],
          );
          await client.query("COMMIT");
          return { status: "replay" };
        }
        if (new Date(existing.expires_at).getTime() <= Date.now()) {
          await client.query("ROLLBACK");
          return { status: "invalid" };
        }

        const userRes = await client.query<AppAuthUser>(
          `SELECT ${USER_COLUMNS} FROM app_auth.users WHERE id = $1::uuid LIMIT 1`,
          [existing.user_id],
        );
        const user = userRes.rows[0];
        if (!user || user.disabled_at) {
          await client.query(
            `UPDATE app_auth.sessions
             SET revoked_at = COALESCE(revoked_at, clock_timestamp())
             WHERE user_id = $1::uuid AND revoked_at IS NULL`,
            [existing.user_id],
          );
          await client.query("COMMIT");
          return { status: "invalid" };
        }

        const nextSessionRes = await client.query<AppAuthSession>(
          `INSERT INTO app_auth.sessions (
             user_id, family_id, audience, refresh_token_hash, expires_at, user_agent, ip_address, last_used_at
           ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, clock_timestamp())
           RETURNING ${SESSION_COLUMNS}`,
          [
            existing.user_id,
            existing.family_id,
            input.expectedAudience,
            input.newRefreshTokenHash,
            input.newExpiresAt.toISOString(),
            input.userAgent ? input.userAgent.slice(0, 400) : existing.user_agent,
            input.ipAddress ? input.ipAddress.slice(0, 100) : existing.ip_address,
          ],
        );
        const nextSession = nextSessionRes.rows[0];
        await client.query(
          `UPDATE app_auth.sessions
           SET revoked_at = clock_timestamp(), replaced_by_id = $2::uuid, last_used_at = clock_timestamp()
           WHERE id = $1::uuid`,
          [existing.id, nextSession.id],
        );
        await client.query("COMMIT");
        return { status: "ok", session: nextSession, user };
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async revokeSessionByHash(refreshTokenHash: string): Promise<void> {
      await pool.query(
        `UPDATE app_auth.sessions
         SET revoked_at = COALESCE(revoked_at, clock_timestamp())
         WHERE refresh_token_hash = $1 AND revoked_at IS NULL`,
        [refreshTokenHash],
      );
    },

    async revokeSessionById(sessionId: string, userId: string): Promise<void> {
      await pool.query(
        `UPDATE app_auth.sessions
         SET revoked_at = COALESCE(revoked_at, clock_timestamp())
         WHERE id = $1::uuid AND user_id = $2::uuid AND revoked_at IS NULL`,
        [sessionId, userId],
      );
    },

    async revokeAllSessionsForUser(userId: string, exceptSessionId?: string): Promise<void> {
      if (exceptSessionId) {
        await pool.query(
          `UPDATE app_auth.sessions
           SET revoked_at = COALESCE(revoked_at, clock_timestamp())
           WHERE user_id = $1::uuid AND id <> $2::uuid AND revoked_at IS NULL`,
          [userId, exceptSessionId],
        );
      } else {
        await pool.query(
          `UPDATE app_auth.sessions
           SET revoked_at = COALESCE(revoked_at, clock_timestamp())
           WHERE user_id = $1::uuid AND revoked_at IS NULL`,
          [userId],
        );
      }
    },

    async createToken(input: {
      userId: string;
      purpose: AuthTokenPurpose;
      tokenHash: string;
      pendingEmail?: string | null;
      expiresAt: Date;
    }): Promise<AppAuthToken> {
      // Invalidate any prior unconsumed tokens for the same user + purpose
      await pool.query(
        `UPDATE app_auth.tokens
         SET consumed_at = clock_timestamp()
         WHERE user_id = $1::uuid AND purpose = $2 AND consumed_at IS NULL`,
        [input.userId, input.purpose],
      );
      const res = await pool.query<AppAuthToken>(
        `INSERT INTO app_auth.tokens (user_id, purpose, token_hash, pending_email, expires_at)
         VALUES ($1::uuid, $2, $3, $4, $5)
         RETURNING id, user_id, purpose, token_hash, pending_email, expires_at, consumed_at, created_at`,
        [
          input.userId,
          input.purpose,
          input.tokenHash,
          input.pendingEmail ? input.pendingEmail.trim().toLowerCase() : null,
          input.expiresAt.toISOString(),
        ],
      );
      return res.rows[0];
    },

    async consumeToken(purpose: AuthTokenPurpose, tokenHash: string): Promise<AppAuthToken | null> {
      const res = await pool.query<AppAuthToken>(
        `UPDATE app_auth.tokens
         SET consumed_at = clock_timestamp()
         WHERE token_hash = $1
           AND purpose = $2
           AND consumed_at IS NULL
           AND expires_at > clock_timestamp()
         RETURNING id, user_id, purpose, token_hash, pending_email, expires_at, consumed_at, created_at`,
        [tokenHash, purpose],
      );
      return res.rows[0] || null;
    },
  };
}

export type AuthRepository = ReturnType<typeof createAuthRepository>;
