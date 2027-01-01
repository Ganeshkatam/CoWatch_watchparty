import express from "express";
import { validateUserToken, extractCustomerToken, type ValidatedUserToken } from "../utils/supabase.ts";
import { consumeRateLimitAtomic } from "../utils/rateLimit.ts";
import { getOrFetch, invalidateCacheKey, redisCount } from "../utils/redis.ts";
import {
  validateProfilePatch,
  isValidUuid,
} from "../validation/profileSchemas.ts";
import {
  profileService,
  ProfileDomainError,
} from "../services/profileService.ts";

export function extractBearerToken(req: express.Request): string | undefined {
  return extractCustomerToken(req);
}

export const profileRouter = express.Router();

/**
 * GET /api/profile
 * Retrieves canonical profile for authenticated caller; atomically self-heals if missing.
 */
profileRouter.get("/profile", async (req: express.Request, res: express.Response): Promise<void> => {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      error: {
        code: "UNAUTHENTICATED",
        message: "Authorization Bearer token is required",
      },
    });
    return;
  }

  let decoded: ValidatedUserToken;
  try {
    const validated = await validateUserToken("", token);
    if (validated === "EMAIL_NOT_VERIFIED") {
      res.status(403).json({
        error: {
          code: "EMAIL_NOT_VERIFIED",
          message: "Email verification is required.",
        },
      });
      return;
    }
    if (!validated) {
      res.status(401).json({
        error: {
          code: "INVALID_TOKEN",
          message: "Session token is invalid or expired",
        },
      });
      return;
    }
    decoded = validated;
  } catch {
    res.status(401).json({
      error: {
        code: "INVALID_TOKEN",
        message: "Failed to validate session token",
      },
    });
    return;
  }

  // Rate limit: 60 req/min (dedicated security Redis shield)
  const rateLimit = await consumeRateLimitAtomic(`profile:get:${decoded.uid}`, 60, 60);
  if (!rateLimit.allowed) {
    res.setHeader("Retry-After", String(rateLimit.retryAfterSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many profile requests. Please slow down.",
        retryAfter: rateLimit.retryAfterSeconds,
      },
    });
    return;
  }

  try {
    void redisCount("profileReads");
    const profile = await getOrFetch(
      `profile:self:${decoded.uid}`,
      () => profileService.getOrSelfHealProfile(decoded.uid, decoded.user_metadata, decoded.email),
      { l1TtlMs: 15_000, l2TtlSec: 120, feature: "profile" },
    );
    res.status(200).json({ profile });
  } catch (err: unknown) {
    const errorObj = err as { statusCode?: number; code?: string; message?: string };
    console.error("GET /api/profile error:", err);
    res.status(errorObj.statusCode || 500).json({
      error: {
        code: errorObj.code || "INTERNAL_SERVER_ERROR",
        message: errorObj.message || "An unexpected error occurred loading profile",
      },
    });
  }
});

/**
 * PATCH /api/profile
 * Concurrency-safe column-level update of authenticated caller's profile.
 * Rejects unknown and protected fields.
 */
profileRouter.patch("/profile", async (req: express.Request, res: express.Response): Promise<void> => {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      error: {
        code: "UNAUTHENTICATED",
        message: "Authorization Bearer token is required",
      },
    });
    return;
  }

  let decoded: ValidatedUserToken;
  try {
    const validated = await validateUserToken("", token);
    if (validated === "EMAIL_NOT_VERIFIED") {
      res.status(403).json({
        error: {
          code: "EMAIL_NOT_VERIFIED",
          message: "Email verification is required.",
        },
      });
      return;
    }
    if (!validated) {
      res.status(401).json({
        error: {
          code: "INVALID_TOKEN",
          message: "Session token is invalid or expired",
        },
      });
      return;
    }
    decoded = validated;
  } catch {
    res.status(401).json({
      error: {
        code: "INVALID_TOKEN",
        message: "Failed to validate session token",
      },
    });
    return;
  }

  // Rate limit: 30 req/min (dedicated security Redis shield)
  const rateLimit = await consumeRateLimitAtomic(`profile:patch:${decoded.uid}`, 30, 60);
  if (!rateLimit.allowed) {
    res.setHeader("Retry-After", String(rateLimit.retryAfterSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many profile updates. Please slow down.",
        retryAfter: rateLimit.retryAfterSeconds,
      },
    });
    return;
  }

  // Strict payload validation
  const validation = validateProfilePatch(req.body);
  if (!validation.success || !validation.data) {
    res.status(400).json({ error: validation.error });
    return;
  }

  try {
    const updated = await profileService.updateProfile(decoded.uid, validation.data);
    await Promise.allSettled([
      invalidateCacheKey(`profile:self:${decoded.uid}`),
      invalidateCacheKey(`profile:pub:${decoded.uid}`),
    ]);
    res.status(200).json({ profile: updated });
  } catch (err: unknown) {
    if (err instanceof ProfileDomainError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
        },
      });
      return;
    }
    console.error("PATCH /api/profile error:", err);
    res.status(500).json({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to update profile",
      },
    });
  }
});

/**
 * GET /api/users/:userId/public-profile
 * Authenticated endpoint resolving non-sensitive public profile projection.
 */
profileRouter.get("/users/:userId/public-profile", async (req: express.Request, res: express.Response): Promise<void> => {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      error: {
        code: "UNAUTHENTICATED",
        message: "Authorization Bearer token is required",
      },
    });
    return;
  }

  let decoded: ValidatedUserToken;
  try {
    const validated = await validateUserToken("", token);
    if (validated === "EMAIL_NOT_VERIFIED") {
      res.status(403).json({
        error: {
          code: "EMAIL_NOT_VERIFIED",
          message: "Email verification is required.",
        },
      });
      return;
    }
    if (!validated) {
      res.status(401).json({
        error: {
          code: "INVALID_TOKEN",
          message: "Session token is invalid or expired",
        },
      });
      return;
    }
    decoded = validated;
  } catch {
    res.status(401).json({
      error: {
        code: "INVALID_TOKEN",
        message: "Failed to validate session token",
      },
    });
    return;
  }

  const { userId } = req.params;
  if (!isValidUuid(userId)) {
    res.status(400).json({
      error: {
        code: "INVALID_USER_ID",
        message: "User ID must be a valid UUID format",
      },
    });
    return;
  }

  // Anti-enumeration rate limit: 60 req/min per caller (dedicated security Redis shield)
  const rateLimit = await consumeRateLimitAtomic(`public_profile:get:${decoded.uid}`, 60, 60);
  if (!rateLimit.allowed) {
    res.setHeader("Retry-After", String(rateLimit.retryAfterSeconds));
    res.status(429).json({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many lookup requests. Please slow down.",
        retryAfter: rateLimit.retryAfterSeconds,
      },
    });
    return;
  }

  try {
    void redisCount("profileReads");
    const publicProfile = await getOrFetch(
      `profile:pub:${userId}`,
      () => profileService.getPublicProfile(userId),
      { l1TtlMs: 30_000, l2TtlSec: 300, feature: "profile" },
    );
    res.status(200).json({ profile: publicProfile });
  } catch (err: unknown) {
    if (err instanceof ProfileDomainError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
        },
      });
      return;
    }
    console.error("GET /api/users/:userId/public-profile error:", err);
    res.status(500).json({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to retrieve public profile",
      },
    });
  }
});
