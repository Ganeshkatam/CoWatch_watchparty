import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import type { Room } from "../room.js";
import {
  supabaseAdmin as defaultSupabaseAdmin,
  deleteUser as defaultDeleteUser,
  getUserByEmail as defaultGetUserByEmail,
} from "../utils/supabase.js";
import config from "../config.js";
import { postgres as defaultPostgres } from "../utils/postgres.js";
import { constantTimeEqual, parseCookieValue, sha256Hex } from "../auth/crypto.js";
import {
  checkRateLimit as defaultCheckRateLimit,
  recordAttempt as defaultRecordAttempt,
  getClientIp,
} from "../utils/rateLimit.js";
import { sendDuplicateSignupSecurityAlert as defaultSendSecurityAlert } from "../notifications/securityAlerts.js";
import { isAllowedEmailDomain as defaultIsAllowedEmailDomain } from "../utils/emailDomain.js";
import { AccountTeardownError, executeAccountTeardown } from "./accountTeardownRouter.js";

export interface AuthAccountRouterOptions {
  supabaseAdminClient?: typeof defaultSupabaseAdmin;
  deleteUserFn?: typeof defaultDeleteUser;
  getUserByEmailFn?: typeof defaultGetUserByEmail;
  checkRateLimitFn?: typeof defaultCheckRateLimit;
  recordAttemptFn?: typeof defaultRecordAttempt;
  sendSecurityAlertFn?: typeof defaultSendSecurityAlert;
  isAllowedEmailDomainFn?: typeof defaultIsAllowedEmailDomain;
  rooms?: Map<string, Room>;
  postgres?: Pool | null;
  unregisterRoomNamespaceFn?: (roomId: string) => void;
  redisCountFn?: (metric: string) => void;
}

export function createAuthAccountRouter(options: AuthAccountRouterOptions = {}): Router {
  const router = Router();
  const supabaseAdmin = options.supabaseAdminClient || defaultSupabaseAdmin;
  const deleteUser = options.deleteUserFn || defaultDeleteUser;
  const getUserByEmail = options.getUserByEmailFn || defaultGetUserByEmail;
  const checkRateLimit = options.checkRateLimitFn || defaultCheckRateLimit;
  const recordAttempt = options.recordAttemptFn || defaultRecordAttempt;
  const sendDuplicateSignupSecurityAlert = options.sendSecurityAlertFn || defaultSendSecurityAlert;
  const isAllowedEmailDomain = options.isAllowedEmailDomainFn || defaultIsAllowedEmailDomain;

  router.post("/api/auth/validate-email", async (req: Request, res: Response) => {
    const email = req.body?.email;
    if (!email || typeof email !== "string") {
      res.status(400).json({ error: "Email is required" });
      return;
    }
    const isAllowed = isAllowedEmailDomain(email);
    if (!isAllowed) {
      res.status(400).json({ error: "Email provider is not supported." });
      return;
    }
    res.json({ valid: true });
  });

  router.post("/api/auth/duplicate-signup-alert", async (req: Request, res: Response) => {
    try {
      const rawEmail = req.body?.email;
      if (!rawEmail || typeof rawEmail !== "string") {
        res.json({ success: true });
        return;
      }

      const email = rawEmail.trim().toLowerCase();
      if (!isAllowedEmailDomain(email)) {
        res.json({ success: true });
        return;
      }

      const clientIp = getClientIp(req);
      const userAgent = String(req.headers["user-agent"] || "");

      // Rate limit per email (max 3 in 15 min) and per IP (max 10 in 10 min) to prevent abuse
      const emailRateLimit = await checkRateLimit(`dup-signup:email:${email}`, 3, 15 * 60);
      const ipRateLimit = await checkRateLimit(`dup-signup:ip:${clientIp || "unknown"}`, 10, 10 * 60);

      if (!emailRateLimit.allowed || !ipRateLimit.allowed) {
        res.json({ success: true });
        return;
      }

      await recordAttempt(`dup-signup:email:${email}`, 15 * 60);
      await recordAttempt(`dup-signup:ip:${clientIp || "unknown"}`, 10 * 60);

      // Verify whether account exists before sending notification
      const existingUser = await getUserByEmail(email);
      if (!existingUser) {
        // Do not send alert if user does not exist (prevents unsolicited notifications)
        res.json({ success: true });
        return;
      }

      // Trigger security alert email asynchronously without blocking the client response
      sendDuplicateSignupSecurityAlert({
        email,
        ipAddress: clientIp || undefined,
        userAgent: userAgent || undefined,
        attemptedAt: new Date(),
      }).catch((err) => {
        console.error("[Auth] Duplicate signup alert dispatch error:", err);
      });

      res.json({ success: true });
    } catch (err) {
      console.error("[Auth] Duplicate signup alert handler exception:", err);
      res.json({ success: true });
    }
  });

  router.post("/api/account/delete", async (req: Request, res: Response) => {
    try {
      let uid: string;
      if (config.AUTH_ENGINE === "custom") {
        const db = options.postgres ?? defaultPostgres;
        const rawCookie = parseCookieValue(req.headers.cookie, "cw_sid");
        if (!rawCookie || !db) {
          res.status(401).json({ error: "Authentication required" });
          return;
        }
        const sRes = await db.query<{
          user_id: string;
          csrf_token_hash: string;
          disabled_at: string | null;
        }>(
          `SELECT s.user_id, s.csrf_token_hash, u.disabled_at
           FROM app_auth.user_sessions s
           INNER JOIN app_auth.users u ON u.id = s.user_id
           WHERE s.token_hash = $1
             AND s.audience = 'customer'
             AND s.revoked_at IS NULL
             AND s.mfa_pending = false
             AND s.idle_expires_at > clock_timestamp()
             AND s.abs_expires_at > clock_timestamp()
           LIMIT 1`,
          [sha256Hex(rawCookie)],
        );
        const row = sRes.rows[0];
        if (!row || row.disabled_at) {
          res.status(401).json({ error: "Invalid or expired session" });
          return;
        }
        const csrfHeader = req.headers["x-csrf-token"];
        if (typeof csrfHeader !== "string" || csrfHeader.length < 16 || !constantTimeEqual(sha256Hex(csrfHeader.trim()), row.csrf_token_hash)) {
          res.status(403).json({ error: "Invalid or missing CSRF token" });
          return;
        }
        uid = row.user_id;
      } else {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith("Bearer ")) {
          res.status(401).json({ error: "Missing or invalid Authorization header" });
          return;
        }
        const token = authHeader.split(" ")[1];

        // Authenticate and derive uid strictly from verified JWT (never from req.body)
        const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
        if (error || !user) {
          res.status(401).json({ error: "Invalid token" });
          return;
        }
        uid = user.id;
      }

      await executeAccountTeardown(uid, {
        rooms: options.rooms,
        postgres: options.postgres,
        unregisterRoomNamespaceFn: options.unregisterRoomNamespaceFn,
        storageClient: supabaseAdmin?.storage ?? null,
        deleteUserFn: deleteUser,
        redisCountFn: options.redisCountFn,
      });

      res.status(204).send();
    } catch (e: any) {
      if (e instanceof AccountTeardownError) {
        res.status(e.statusCode).json({ error: e.message });
        return;
      }
      console.error("Error during account deletion:", e);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  return router;
}
