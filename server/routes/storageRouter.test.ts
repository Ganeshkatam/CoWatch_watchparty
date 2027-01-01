import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { createStorageRouter, MAX_STORAGE_IMAGE_BYTES } from "./storageRouter.ts";
import config from "../config.ts";
// These legacy contract fixtures send Authorization: Bearer tokens.
(config as { AUTH_ENGINE: string }).AUTH_ENGINE = "supabase";

function startServer(app: express.Express): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("Invalid address");
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function createMockStorage(options?: { failRemove?: boolean }) {
  const calls: Array<{ bucket: string; op: string; arg: unknown }> = [];
  return {
    calls,
    from: (bucket: string) => ({
      list: async (prefix: string) => {
        calls.push({ bucket, op: "list", arg: prefix });
        return { data: [{ name: "old_avatar.png" }, { name: "../escape.png" }], error: null };
      },
      remove: async (paths: string[]) => {
        calls.push({ bucket, op: "remove", arg: paths });
        if (options?.failRemove) {
          return { data: null, error: new Error("REMOVE_FAILED") };
        }
        return { data: paths, error: null };
      },
      createSignedUploadUrl: async (path: string) => {
        calls.push({ bucket, op: "createSignedUploadUrl", arg: path });
        return {
          data: {
            signedUrl: `https://storage.example/${bucket}/${path}?token=signed-123`,
            token: "signed-123",
            path,
          },
          error: null,
        };
      },
      getPublicUrl: (path: string) => ({
        data: { publicUrl: `https://storage.example/object/public/${bucket}/${path}` },
      }),
    }),
  };
}

test("storageRouter enforces auth, ownership, MIME, size, path safety, and cleanup handling", async (t) => {
  const storage = createMockStorage();
  const mockPostgres = {
    query: async (_sql: string, params: unknown[]) => {
      if (params[0] === "room-owned") {
        return { rowCount: 1, rows: [{ owner_id: "user-1" }] };
      }
      if (params[0] === "room-other") {
        return { rowCount: 1, rows: [{ owner_id: "user-2" }] };
      }
      return { rowCount: 0, rows: [] };
    },
  } as any;

  const app = express();
  app.use(express.json());
  app.use(
    "/api",
    createStorageRouter({
      postgres: mockPostgres,
      supabaseStorageClient: storage,
      validateUserTokenFn: async (_uid, token) => {
        if (token === "valid-user-1") return { uid: "user-1", email: "u1@example.com", email_verified: true };
        if (token === "unverified") return "EMAIL_NOT_VERIFIED";
        return undefined;
      },
    }),
  );

  const { server, baseUrl } = await startServer(app);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  // 1. Unauthenticated rejected
  const unauthRes = await fetch(`${baseUrl}/api/storage/avatar/upload-url`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ contentType: "image/png", fileSize: 1024 }),
  });
  assert.equal(unauthRes.status, 401);

  // 2. Unverified email rejected
  const unverifiedRes = await fetch(`${baseUrl}/api/storage/avatar/upload-url`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer unverified" },
    body: JSON.stringify({ contentType: "image/png", fileSize: 1024 }),
  });
  assert.equal(unverifiedRes.status, 403);

  // 3. Invalid MIME types (non-WebP) rejected
  for (const rejectedMime of ["image/svg+xml", "image/png", "image/jpeg", "image/bmp", "image/tiff"]) {
    const badMimeRes = await fetch(`${baseUrl}/api/storage/avatar/upload-url`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer valid-user-1" },
      body: JSON.stringify({ contentType: rejectedMime, fileSize: 1024 }),
    });
    assert.equal(badMimeRes.status, 400, `Expected ${rejectedMime} to be rejected`);
  }

  // 4. Oversized file (> 1 MiB) rejected
  const bigRes = await fetch(`${baseUrl}/api/storage/avatar/upload-url`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer valid-user-1" },
    body: JSON.stringify({ contentType: "image/webp", fileSize: MAX_STORAGE_IMAGE_BYTES + 1 }),
  });
  assert.equal(bigRes.status, 400);

  // 5. Cross-user room cover rejected
  const crossUserRes = await fetch(`${baseUrl}/api/storage/room-cover/upload-url`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer valid-user-1" },
    body: JSON.stringify({ roomId: "room-other", contentType: "image/webp", fileSize: 2048 }),
  });
  assert.equal(crossUserRes.status, 403);

  // 6. Path traversal roomId rejected
  const traversalRes = await fetch(`${baseUrl}/api/storage/room-cover/upload-url`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer valid-user-1" },
    body: JSON.stringify({ roomId: "../other-user/room", contentType: "image/webp", fileSize: 2048 }),
  });
  assert.equal(traversalRes.status, 400);

  // 7. Avatar upload-url enforces WebP path and does NOT delete existing avatars before upload succeeds
  const avatarOk = await fetch(`${baseUrl}/api/storage/avatar/upload-url`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer valid-user-1" },
    body: JSON.stringify({ contentType: "image/webp", fileSize: 5000 }),
  });
  assert.equal(avatarOk.status, 200);
  const avatarJson = (await avatarOk.json()) as Record<string, unknown>;
  assert.match(String(avatarJson.path), /^user-1\/profile_\d+\.webp$/);
  assert.equal(storage.calls.some((c) => c.op === "remove"), false);

  // 7b. Post-upload cleanup removes older legacy avatars, skips traversal entries, and preserves keepPath
  const cleanupCrossUser = await fetch(`${baseUrl}/api/storage/avatar/cleanup`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer valid-user-1" },
    body: JSON.stringify({ keepPath: "user-2/profile_1.webp" }),
  });
  assert.equal(cleanupCrossUser.status, 400);

  const cleanupInvalidName = await fetch(`${baseUrl}/api/storage/avatar/cleanup`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer valid-user-1" },
    body: JSON.stringify({ keepPath: "user-1/arbitrary/nested.png" }),
  });
  assert.equal(cleanupInvalidName.status, 400);

  const cleanupOk = await fetch(`${baseUrl}/api/storage/avatar/cleanup`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer valid-user-1" },
    body: JSON.stringify({ keepPath: avatarJson.path }),
  });
  assert.equal(cleanupOk.status, 200);
  const removeCall = storage.calls.find((c) => c.op === "remove");
  assert.deepEqual(removeCall?.arg, ["user-1/old_avatar.png"]);

  // 8. Owner room-cover upload succeeds with canonical .webp path (and rejects non-WebP)
  const coverNonWebp = await fetch(`${baseUrl}/api/storage/room-cover/upload-url`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer valid-user-1" },
    body: JSON.stringify({ roomId: "room-owned", contentType: "image/png", fileSize: 4096 }),
  });
  assert.equal(coverNonWebp.status, 400);

  const coverOk = await fetch(`${baseUrl}/api/storage/room-cover/upload-url`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer valid-user-1" },
    body: JSON.stringify({ roomId: "room-owned", contentType: "image/webp", fileSize: 4096 }),
  });
  assert.equal(coverOk.status, 200);
  const coverJson = (await coverOk.json()) as Record<string, unknown>;
  assert.equal(coverJson.path, "user-1/room-owned/cover.webp");
});

test("storageRouter surfaces cleanupWarning without failing upload when avatar cleanup errors", async (t) => {
  const storage = createMockStorage({ failRemove: true });
  const app = express();
  app.use(express.json());
  app.use(
    "/api",
    createStorageRouter({
      postgres: null,
      supabaseStorageClient: storage,
      validateUserTokenFn: async () => ({ uid: "user-1", email: "u1@example.com", email_verified: true }),
    }),
  );
  const { server, baseUrl } = await startServer(app);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const res = await fetch(`${baseUrl}/api/storage/avatar/cleanup`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer token" },
    body: JSON.stringify({ keepPath: "user-1/profile_12345.webp" }),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.cleanupWarning, true);
  assert.equal(body.success, false);
});
