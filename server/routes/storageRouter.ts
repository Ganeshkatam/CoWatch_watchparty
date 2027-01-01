import express, { type Request, type Response, Router } from "express";
import type { Pool } from "pg";
import { supabaseAdmin, validateUserToken as defaultValidateUserToken, extractCustomerToken } from "../utils/supabase.ts";
import { sanitizeRoomId as defaultSanitizeRoomId } from "../strip_slashes.ts";
import { getPlatformSettings } from "../utils/platformSettings.ts";

function extractBearerToken(req: Request): string | undefined {
  return extractCustomerToken(req);
}

export const MAX_STORAGE_IMAGE_BYTES = 1 * 1024 * 1024; // 1 MiB

const ALLOWED_IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/webp": "webp",
};

export interface StorageRouterOptions {
  postgres: Pool | null | undefined;
  supabaseStorageClient?: {
    from: (bucket: string) => {
      list: (path: string) => Promise<{ data: Array<{ name: string }> | null; error: unknown }>;
      remove: (paths: string[]) => Promise<{ data: unknown; error: unknown }>;
      createSignedUploadUrl: (
        path: string,
        options?: { upsert?: boolean },
      ) => Promise<{ data: { signedUrl: string; token: string; path: string } | null; error: unknown }>;
      getPublicUrl: (path: string) => { data: { publicUrl: string } };
    };
  };
  validateUserTokenFn?: typeof defaultValidateUserToken;
  extractBearerTokenFn?: (req: Request) => string | undefined;
  sanitizeRoomIdFn?: (rawRoomId: string) => string;
}

function validateImageRequest(
  contentType: unknown,
  fileSize: unknown,
): { ok: true; ext: string; normalizedMime: string } | { ok: false; code: string; message: string } {
  if (typeof contentType !== "string") {
    return {
      ok: false,
      code: "INVALID_MIME_TYPE",
      message: "Only WebP images are accepted for upload. Convert raster images to WebP before uploading.",
    };
  }
  const normalizedMime = contentType.trim().toLowerCase().split(";")[0];
  const ext = ALLOWED_IMAGE_EXTENSIONS[normalizedMime];
  if (!ext) {
    return {
      ok: false,
      code: "INVALID_MIME_TYPE",
      message: "Only WebP images are accepted for upload. Convert raster images to WebP before uploading.",
    };
  }
  if (typeof fileSize !== "number" || !Number.isFinite(fileSize) || fileSize <= 0) {
    return { ok: false, code: "INVALID_FILE_SIZE", message: "Image file size must be a positive number." };
  }
  if (fileSize > MAX_STORAGE_IMAGE_BYTES) {
    return { ok: false, code: "FILE_TOO_LARGE", message: "Image must be 1 MiB or smaller." };
  }
  return { ok: true, ext, normalizedMime };
}

export function createStorageRouter(options: StorageRouterOptions): Router {
  const router = express.Router();
  const postgres = options.postgres ?? null;
  const validateUserToken = options.validateUserTokenFn ?? defaultValidateUserToken;
  const extractBearer = options.extractBearerTokenFn ?? extractBearerToken;
  const sanitizeRoomId = options.sanitizeRoomIdFn ?? defaultSanitizeRoomId;

  const getStorage = () => options.supabaseStorageClient ?? supabaseAdmin?.storage;

  async function authenticateCaller(req: Request, res: Response): Promise<{ uid: string } | null> {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Authorization Bearer token is required" } });
      return null;
    }
    const decoded = await validateUserToken("", token);
    if (decoded === "EMAIL_NOT_VERIFIED") {
      res.status(403).json({ error: { code: "EMAIL_NOT_VERIFIED", message: "Email verification is required." } });
      return null;
    }
    if (!decoded) {
      res.status(401).json({ error: { code: "INVALID_TOKEN", message: "Session token is invalid or expired" } });
      return null;
    }
    return { uid: decoded.uid };
  }

  /**
   * POST /api/storage/avatar/upload-url
   * Issues a short-lived signed upload URL scoped strictly to `<uid>/profile_<ts>.<ext>`
   * in the `avatars` bucket. Previous avatars are cleaned up only after upload succeeds
   * via POST /api/storage/avatar/cleanup.
   */
  router.post("/storage/avatar/upload-url", async (req: Request, res: Response) => {
    const caller = await authenticateCaller(req, res);
    if (!caller) return;
    const settings = await getPlatformSettings(postgres);
    if (settings.maintenance_mode) {
      res.status(503).json({ error: { code: "MAINTENANCE_MODE", message: "CoWatch is currently undergoing maintenance." } });
      return;
    }
    if (!settings.allow_file_uploads) {
      res.status(403).json({ error: { code: "UPLOADS_DISABLED", message: "Image uploads are temporarily paused." } });
      return;
    }

    const validation = validateImageRequest(req.body?.contentType, req.body?.fileSize);
    if (!validation.ok) {
      res.status(400).json({ error: { code: validation.code, message: validation.message } });
      return;
    }

    const storage = getStorage();
    if (!storage) {
      res.status(503).json({ error: { code: "STORAGE_UNAVAILABLE", message: "Storage service is not configured." } });
      return;
    }

    const avatarsBucket = storage.from("avatars");
    const objectPath = `${caller.uid}/profile_${Date.now()}.${validation.ext}`;
    const { data: signedData, error: signError } = await avatarsBucket.createSignedUploadUrl(objectPath, { upsert: true });
    if (signError || !signedData?.signedUrl) {
      res.status(502).json({ error: { code: "STORAGE_SIGN_FAILED", message: "Failed to authorize avatar upload." } });
      return;
    }

    const { data: pubData } = avatarsBucket.getPublicUrl(objectPath);
    res.status(200).json({
      signedUrl: signedData.signedUrl,
      token: signedData.token,
      path: objectPath,
      publicUrl: pubData.publicUrl,
      contentType: validation.normalizedMime,
    });
  });

  /**
   * POST /api/storage/avatar/cleanup
   * Removes previous avatar files under `<uid>/` after a new upload succeeds,
   * preserving `keepPath` (which must belong to `<uid>/`).
   */
  router.post("/storage/avatar/cleanup", async (req: Request, res: Response) => {
    const caller = await authenticateCaller(req, res);
    if (!caller) return;

    const keepPath = req.body?.keepPath;
    const expectedPrefix = `${caller.uid}/`;
    const keepFileName = typeof keepPath === "string" && keepPath.startsWith(expectedPrefix)
      ? keepPath.slice(expectedPrefix.length)
      : "";
    if (!/^profile_\d+\.(jpg|png|webp)$/.test(keepFileName)) {
      res.status(400).json({ error: { code: "INVALID_KEEP_PATH", message: "Invalid keepPath." } });
      return;
    }

    const storage = getStorage();
    if (!storage) {
      res.status(503).json({ error: { code: "STORAGE_UNAVAILABLE", message: "Storage service is not configured." } });
      return;
    }

    const avatarsBucket = storage.from("avatars");
    let cleanupWarning = false;
    try {
      const { data: existingFiles, error: listError } = await avatarsBucket.list(caller.uid);
      if (listError) {
        cleanupWarning = true;
      } else if (existingFiles && existingFiles.length > 0) {
        const filesToRemove = existingFiles
          .map((entry: { name?: string }) => entry?.name)
          .filter(
            (name: unknown): name is string =>
              typeof name === "string" && name.length > 0 && !name.includes("/") && !name.includes(".."),
          )
          .map((name: string) => `${caller.uid}/${name}`)
          .filter((fullPath: string) => fullPath !== keepPath);
        if (filesToRemove.length > 0) {
          const { error: removeError } = await avatarsBucket.remove(filesToRemove);
          if (removeError) cleanupWarning = true;
        }
      }
    } catch {
      cleanupWarning = true;
    }

    res.status(200).json({ success: !cleanupWarning, cleanupWarning });
  });

  /**
   * POST /api/storage/room-cover/upload-url
   * Verifies caller owns the target room and issues a signed upload URL scoped strictly
   * to `<uid>/<cleanRoomId>/cover.<ext>` in the `room_covers` bucket.
   */
  router.post("/storage/room-cover/upload-url", async (req: Request, res: Response) => {
    const caller = await authenticateCaller(req, res);
    if (!caller) return;
    const settings = await getPlatformSettings(postgres);
    if (settings.maintenance_mode) {
      res.status(503).json({ error: { code: "MAINTENANCE_MODE", message: "CoWatch is currently undergoing maintenance." } });
      return;
    }
    if (!settings.allow_file_uploads) {
      res.status(403).json({ error: { code: "UPLOADS_DISABLED", message: "Image uploads are temporarily paused." } });
      return;
    }

    const rawRoomId = req.body?.roomId;
    if (typeof rawRoomId !== "string" || !rawRoomId.trim()) {
      res.status(400).json({ error: { code: "INVALID_ROOM_ID", message: "A valid roomId is required." } });
      return;
    }

    const cleanRoomId = sanitizeRoomId(rawRoomId);
    if (!cleanRoomId || cleanRoomId.includes("/") || cleanRoomId.includes("\\") || cleanRoomId.includes("..")) {
      res.status(400).json({ error: { code: "INVALID_ROOM_ID", message: "Invalid roomId format." } });
      return;
    }

    const validation = validateImageRequest(req.body?.contentType, req.body?.fileSize);
    if (!validation.ok) {
      res.status(400).json({ error: { code: validation.code, message: validation.message } });
      return;
    }

    if (!postgres) {
      res.status(500).json({ error: { code: "DATABASE_UNAVAILABLE", message: "Database not configured." } });
      return;
    }

    const roomCheck = await postgres.query<{ owner_id: string }>(
      `SELECT owner_id FROM rooms WHERE ("roomId"::text = $1 OR joining_id = $1) LIMIT 1`,
      [cleanRoomId],
    );
    if (roomCheck.rowCount === 0 || roomCheck.rows[0]?.owner_id !== caller.uid) {
      res.status(403).json({ error: { code: "FORBIDDEN", message: "Only the room owner can upload a cover photo." } });
      return;
    }

    const storage = getStorage();
    if (!storage) {
      res.status(503).json({ error: { code: "STORAGE_UNAVAILABLE", message: "Storage service is not configured." } });
      return;
    }

    const objectPath = `${caller.uid}/${cleanRoomId}/cover.${validation.ext}`;
    const coversBucket = storage.from("room_covers");
    const { data: signedData, error: signError } = await coversBucket.createSignedUploadUrl(objectPath, { upsert: true });
    if (signError || !signedData?.signedUrl) {
      res.status(502).json({ error: { code: "STORAGE_SIGN_FAILED", message: "Failed to authorize room cover upload." } });
      return;
    }

    const { data: pubData } = coversBucket.getPublicUrl(objectPath);
    res.status(200).json({
      signedUrl: signedData.signedUrl,
      token: signedData.token,
      path: objectPath,
      publicUrl: pubData.publicUrl,
      contentType: validation.normalizedMime,
    });
  });

  return router;
}
