import express, { type Request, type Response, Router } from "express";
import type { Pool } from "pg";
import type { Room } from "../room.ts";
import {
  supabaseAdmin as defaultSupabaseAdmin,
  validateUserToken as defaultValidateUserToken,
  deleteUser as defaultDeleteUser,
} from "../utils/supabase.ts";
import { redisCount as defaultRedisCount } from "../utils/redis.ts";

export function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (authHeader && typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    return token || undefined;
  }
  return undefined;
}

export class AccountTeardownError extends Error {
  readonly stage: "room_purge" | "storage_list" | "storage_remove" | "auth_delete";
  readonly statusCode: number;

  constructor(
    stage: "room_purge" | "storage_list" | "storage_remove" | "auth_delete",
    message: string,
    statusCode = 500,
  ) {
    super(message);
    this.name = "AccountTeardownError";
    this.stage = stage;
    this.statusCode = statusCode;
  }
}

export interface StorageBucketLike {
  list: (prefix: string) => Promise<{ data: Array<{ name?: string }> | null; error: unknown }>;
  remove: (paths: string[]) => Promise<{ data?: unknown; error: unknown }>;
}

export interface AccountTeardownDeps {
  rooms?: Map<string, Room>;
  postgres?: Pool | null;
  unregisterRoomNamespaceFn?: (roomId: string) => void;
  storageClient?: { from: (bucket: string) => StorageBucketLike } | null;
  deleteUserFn?: typeof defaultDeleteUser;
  redisCountFn?: (metric: string) => void;
}

/**
 * Canonical account teardown sequence (explicitly ordered for safe retries):
 *   1. Authoritative DB room purge + in-memory room/namespace teardown + link_account cleanup
 *   2. Avatar Storage cleanup (<uid>/...)
 *   3. Supabase Auth user deletion (last, so JWT remains valid for retries on step 1 or 2)
 *   4. Telemetry metric increment
 */
export async function executeAccountTeardown(uid: string, deps: AccountTeardownDeps): Promise<void> {
  const postgres = deps.postgres ?? null;
  const rooms = deps.rooms;
  const unregisterRoomNamespace = deps.unregisterRoomNamespaceFn;
  const deleteUser = deps.deleteUserFn ?? defaultDeleteUser;
  const redisCount = deps.redisCountFn ?? defaultRedisCount;
  const storage = deps.storageClient !== undefined ? deps.storageClient : defaultSupabaseAdmin?.storage;

  // 1. Authoritative room & linked-account purge (idempotent on retry)
  if (postgres) {
    let deletedIds: string[] = [];
    try {
      const purgeRes = await postgres.query(
        "SELECT public.purge_account_rooms_authoritative($1) AS deleted_ids",
        [uid],
      );
      deletedIds = purgeRes.rows?.[0]?.deleted_ids || [];
    } catch (err) {
      throw new AccountTeardownError(
        "room_purge",
        err instanceof Error ? err.message : "Failed to purge account rooms",
      );
    }

    if (rooms) {
      for (const rId of deletedIds) {
        const memRoom = rooms.get(rId);
        if (memRoom) {
          memRoom.destroy();
          rooms.delete(rId);
          unregisterRoomNamespace?.(rId);
        }
      }
    }

    try {
      await postgres.query("DELETE FROM link_account WHERE uid = $1", [uid]);
    } catch (err) {
      throw new AccountTeardownError(
        "room_purge",
        err instanceof Error ? err.message : "Failed to delete linked accounts",
      );
    }
  }

  // 2. Avatar & Room-Cover Storage cleanup (missing/empty folders are clean no-ops)
  if (storage) {
    const avatarsBucket = storage.from("avatars");
    const { data: existingFiles, error: listError } = await avatarsBucket.list(uid);
    if (listError) {
      throw new AccountTeardownError("storage_list", "Failed to list avatars");
    }
    if (existingFiles && existingFiles.length > 0) {
      const filesToRemove = (existingFiles as Array<{ name?: string }>)
        .map((f: { name?: string }) => f?.name)
        .filter((name: unknown): name is string => typeof name === "string" && name.length > 0 && !name.includes("/") && !name.includes(".."))
        .map((name: string) => `${uid}/${name}`);
      if (filesToRemove.length > 0) {
        const { error: removeError } = await avatarsBucket.remove(filesToRemove);
        if (removeError) {
          throw new AccountTeardownError("storage_remove", "Failed to delete avatars");
        }
      }
    }

    const coversBucket = storage.from("room_covers");
    const { data: coverFolders, error: coverListError } = await coversBucket.list(uid);
    if (coverListError) {
      throw new AccountTeardownError("storage_list", "Failed to list room covers");
    }
    if (coverFolders && coverFolders.length > 0) {
      const coverFilesToRemove: string[] = [];
      for (const folder of coverFolders as Array<{ name?: string }>) {
        const folderName = folder?.name;
        if (typeof folderName !== "string" || !folderName || folderName.includes("/") || folderName.includes("..")) {
          continue;
        }
        const folderPrefix = `${uid}/${folderName}`;
        const { data: nestedFiles, error: nestedListError } = await coversBucket.list(folderPrefix);
        if (nestedListError) {
          throw new AccountTeardownError("storage_list", "Failed to list room covers");
        }
        if (nestedFiles && nestedFiles.length > 0) {
          for (const file of nestedFiles as Array<{ name?: string }>) {
            const fileName = file?.name;
            if (typeof fileName === "string" && fileName.length > 0 && !fileName.includes("/") && !fileName.includes("..")) {
              coverFilesToRemove.push(`${folderPrefix}/${fileName}`);
            }
          }
        }
      }
      if (coverFilesToRemove.length > 0) {
        const { error: coverRemoveError } = await coversBucket.remove(coverFilesToRemove);
        if (coverRemoveError) {
          throw new AccountTeardownError("storage_remove", "Failed to delete room covers");
        }
      }
    }
  }

  // 3. Delete Supabase Auth user last (so caller JWT stays valid if earlier steps fail and retry)
  const deleteResult = await deleteUser(uid);
  if (deleteResult && typeof deleteResult === "object" && "error" in deleteResult && deleteResult.error) {
    throw new AccountTeardownError("auth_delete", "Failed to delete auth user");
  }

  // 4. Record deletion metric
  redisCount("deleteAccount");
}

export interface AccountTeardownRouterOptions {
  rooms: Map<string, Room>;
  postgres: Pool | null | undefined;
  unregisterRoomNamespaceFn: (roomId: string) => void;
  validateUserTokenFn?: typeof defaultValidateUserToken;
  extractBearerTokenFn?: (req: Request) => string | undefined;
  deleteUserFn?: typeof defaultDeleteUser;
  redisCountFn?: (metric: string) => void;
  storageClient?: { from: (bucket: string) => StorageBucketLike } | null;
}

export function createAccountTeardownRouter(options: AccountTeardownRouterOptions): Router {
  const router = express.Router();
  const validateUserToken = options.validateUserTokenFn ?? defaultValidateUserToken;
  const extractBearer = options.extractBearerTokenFn ?? extractBearerToken;

  router.delete("/deleteAccount", async (req: Request, res: Response) => {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({ error: "invalid user token" });
      return;
    }
    const decoded = await validateUserToken("", token, false);
    if (!decoded || decoded === "EMAIL_NOT_VERIFIED") {
      res.status(400).json({ error: "invalid user token" });
      return;
    }

    try {
      await executeAccountTeardown(decoded.uid, {
        rooms: options.rooms,
        postgres: options.postgres,
        unregisterRoomNamespaceFn: options.unregisterRoomNamespaceFn,
        storageClient: options.storageClient,
        deleteUserFn: options.deleteUserFn,
        redisCountFn: options.redisCountFn,
      });
      res.json({});
    } catch (err) {
      if (err instanceof AccountTeardownError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: "Internal server error" });
    }
  });

  return router;
}
