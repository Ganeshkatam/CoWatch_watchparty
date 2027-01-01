import express, { type Request, type Response, Router } from "express";
import config from "../config.ts";
import { searchYoutube as defaultSearchYoutube, youtubePlaylist as defaultYoutubePlaylist } from "../utils/youtube.ts";
import { getOrFetch, redisCount as defaultRedisCount } from "../utils/redis.ts";
import { validateUserToken as defaultValidateUserToken, extractCustomerToken } from "../utils/supabase.ts";
import {
  checkRateLimit as defaultCheckRateLimit,
  consumeRateLimitAtomic as defaultConsumeRateLimitAtomic,
  recordAttempt as defaultRecordAttempt,
} from "../utils/rateLimit.ts";
import { postgres as defaultPostgres, upsertObject as defaultUpsertObject } from "../utils/postgres.ts";

export function extractBearerToken(req: Request): string | undefined {
  return extractCustomerToken(req);
}

export interface MediaMetadataRouterOptions {
  searchYoutubeFn?: typeof defaultSearchYoutube;
  youtubePlaylistFn?: typeof defaultYoutubePlaylist;
  redisCountFn?: (prefix: string) => Promise<void> | void;
  validateUserTokenFn?: typeof defaultValidateUserToken;
  checkRateLimitFn?: typeof defaultCheckRateLimit;
  recordAttemptFn?: typeof defaultRecordAttempt;
  postgres?: typeof defaultPostgres | null;
  upsertObjectFn?: typeof defaultUpsertObject;
  configOverride?: Partial<typeof config>;
}

export function createMediaMetadataRouter(options?: MediaMetadataRouterOptions): Router {
  const router = express.Router();
  const searchYoutube = options?.searchYoutubeFn ?? defaultSearchYoutube;
  const youtubePlaylist = options?.youtubePlaylistFn ?? defaultYoutubePlaylist;
  const redisCount = options?.redisCountFn ?? defaultRedisCount;
  const validateUserToken = options?.validateUserTokenFn ?? defaultValidateUserToken;
  const checkRateLimit = options?.checkRateLimitFn ?? defaultCheckRateLimit;
  const recordAttempt = options?.recordAttemptFn ?? defaultRecordAttempt;
  const db = options?.postgres !== undefined ? options.postgres : defaultPostgres;
  const upsertObject = options?.upsertObjectFn ?? defaultUpsertObject;
  const cfg = options?.configOverride ? { ...config, ...options.configOverride } : config;

  async function requireVerifiedYoutubeCaller(req: Request, res: Response): Promise<{ uid: string } | null> {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: "Authentication required" });
      return null;
    }
    const decoded = await validateUserToken("", token);
    if (decoded === "EMAIL_NOT_VERIFIED") {
      res.status(403).json({ error: { code: "EMAIL_NOT_VERIFIED", message: "Email verification is required." } });
      return null;
    }
    if (!decoded) {
      res.status(401).json({ error: "Invalid authentication token" });
      return null;
    }
    const rl = options?.checkRateLimitFn
      ? await checkRateLimit(`youtube:${decoded.uid}`, 30, 60)
      : await defaultConsumeRateLimitAtomic(`youtube:${decoded.uid}`, 30, 60);
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSeconds));
      res.status(429).json({ error: "Too many YouTube requests. Please slow down." });
      return null;
    }
    if (options?.recordAttemptFn || options?.checkRateLimitFn) {
      await recordAttempt(`youtube:${decoded.uid}`, 60);
    }
    return { uid: decoded.uid };
  }

  // ============================================================================
  // YOUTUBE SEARCH & PLAYLIST ENDPOINTS
  // ============================================================================

  router.get("/youtube", async (req: Request, res: Response) => {
    const caller = await requireVerifiedYoutubeCaller(req, res);
    if (!caller) return;

    if (typeof req.query.q !== "string" || !req.query.q.trim()) {
      res.status(400).json({ error: "query must be a non-empty string" });
      return;
    }
    try {
      redisCount("youtubeSearch");
      const cleanQuery = req.query.q.trim();
      const pageToken = typeof req.query.pageToken === "string" ? req.query.pageToken : undefined;
      const cacheKey = `yt:search:${cleanQuery.toLowerCase()}:${pageToken || "first"}`;
      const result = await getOrFetch(
        cacheKey,
        () => searchYoutube(cleanQuery, pageToken),
        { l1TtlMs: 60_000, l2TtlSec: 1800, feature: "youtube" },
      );
      if (req.query.paginated === "1" || req.query.pageToken) {
        res.json({
          items: result.items,
          nextPageToken: result.nextPageToken,
        });
      } else {
        res.json(result.items);
      }
    } catch {
      res.status(500).json({ error: "youtube error" });
    }
  });

  router.get("/youtubePlaylist/:playlistId", async (req: Request, res: Response) => {
    const caller = await requireVerifiedYoutubeCaller(req, res);
    if (!caller) return;

    try {
      const playlistKey = `yt:playlist:${req.params.playlistId}`;
      const items = await getOrFetch(
        playlistKey,
        () => youtubePlaylist(req.params.playlistId),
        { l1TtlMs: 60_000, l2TtlSec: 1800, feature: "youtube" },
      );
      res.json(items);
    } catch {
      res.status(500).json({ error: "youtube error" });
    }
  });

  // ============================================================================
  // RUNTIME CLIENT METADATA & ACTIVE USER SIGNAL
  // ============================================================================

  router.get("/metadata", async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    let decoded: { uid: string; email?: string; email_verified?: boolean } | undefined;
    if (token) {
      const valResult = await validateUserToken("", token);
      if (valResult === "EMAIL_NOT_VERIFIED") {
        res.status(403).json({ error: { code: "EMAIL_NOT_VERIFIED", message: "Email verification is required." } });
        return;
      }
      if (valResult) {
        decoded = valResult;
      }
    }

    const beta =
      decoded?.email != null &&
      Boolean(cfg.BETA_USER_EMAILS.split(",").includes(decoded?.email));
    const streamPath = beta ? cfg.STREAM_PATH : undefined;
    // Available to all authenticated users
    const convertPath = decoded ? cfg.CONVERT_PATH : undefined;

    // Log metrics but don't wait for it
    if (db && decoded?.uid) {
      upsertObject(
        db,
        "active_user",
        { uid: decoded?.uid, lastActiveTime: new Date() },
        { uid: true },
      ).catch((e: any) => {
        console.warn("[WARNING]: active_user upsert failed:", e.message);
      });
    }

    res.json({
      beta,
      streamPath,
      convertPath,
    });
  });

  return router;
}
