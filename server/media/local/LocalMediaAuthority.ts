/**
 * LOCAL-MEDIA-001: Local Media Authority Server Manager
 * Authoritative controller for room-scoped local media sessions, failover, and lifecycle reconciliation.
 */

import type { Pool } from "pg";
import type { DatabasePool } from "../../db.ts";
import { LocalMediaPeerRegistry } from "./LocalMediaPeerRegistry.ts";
import {
  LocalMediaSession,
  validateLocalMediaManifest,
  type ServerLocalMediaManifest,
} from "./LocalMediaSession.ts";
import { LocalMediaSignaling, type SignalMessagePayload } from "./LocalMediaSignaling.ts";
import { isValidCanonicalUuid } from "../../utils/roomIdentifier.ts";

function toUuid(id: string): string {
  if (!id) return "00000000-0000-4000-a000-000000000000";
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (uuidRegex.test(id)) return id;
  let hash1 = 0x811c9dc5;
  let hash2 = 0xcbf29ce4;
  for (let i = 0; i < id.length; i++) {
    const code = id.charCodeAt(i);
    hash1 = Math.imul(hash1 ^ code, 0x01000193);
    hash2 = Math.imul(hash2 ^ code, 0x5bd1e995);
  }
  const h1 = (hash1 >>> 0).toString(16).padStart(8, "0");
  const h2 = (hash2 >>> 0).toString(16).padStart(8, "0");
  const h3 = ((hash1 ^ hash2) >>> 0).toString(16).padStart(8, "0");
  const h4 = (((hash1 * 31) ^ (hash2 * 17)) >>> 0).toString(16).padStart(8, "0");
  const raw = `${h1}${h2}${h3}${h4}`;
  return `${raw.substring(0, 8)}-${raw.substring(8, 12)}-4${raw.substring(13, 16)}-a${raw.substring(17, 20)}-${raw.substring(20, 32)}`;
}

export interface SignalingSocketContext {
  id?: string;
  uid?: string;
  clientId?: string;
}

export class LocalMediaAuthority {
  private db: DatabasePool | Pool | null;
  private signaling: LocalMediaSignaling;
  private sessions: Map<string, LocalMediaSession> = new Map();
  private registries: Map<string, LocalMediaPeerRegistry> = new Map();
  private announceLocks: Map<string, Promise<void>> = new Map();

  constructor(db: DatabasePool | Pool | null | undefined, signaling: LocalMediaSignaling) {
    this.db = db || null;
    this.signaling = signaling;
  }

  private async withRoomAnnounceLock<T>(roomId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.announceLocks.get(roomId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => gate);
    this.announceLocks.set(roomId, chained);

    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.announceLocks.get(roomId) === chained) {
        this.announceLocks.delete(roomId);
      }
    }
  }

  public async announceSession(
    roomId: string,
    userId: string,
    isHost: boolean,
    manifest: unknown,
    peerId?: string,
    roomUuid?: string,
  ): Promise<LocalMediaSession | null> {
    if (!isHost) {
      console.warn(`Non-host ${userId} attempted to announce local media session in room ${roomId}`);
      return null;
    }

    const validation = validateLocalMediaManifest(manifest);
    if (!validation.valid) {
      console.warn(
        `Rejected invalid local media manifest in room ${roomId} by user ${userId}: ${validation.reason}`
      );
      return null;
    }

    return this.withRoomAnnounceLock(roomId, async () => {
      const validatedManifest: ServerLocalMediaManifest = {
        ...validation.sanitized!,
        roomId,
        ownerId: userId,
        ownerPeerId: peerId || validation.sanitized!.ownerPeerId || validation.sanitized!.ownerId || userId,
      };

      const session = new LocalMediaSession(validatedManifest);

      if (this.db) {
        try {
          const validMediaId = toUuid(validatedManifest.mediaId);
          const validOwnerId = toUuid(userId || validatedManifest.ownerId);
          const validRoomUuid = isValidCanonicalUuid(roomUuid || roomId) ? (roomUuid || roomId) : null;

          const persistResult = await (this.db as DatabasePool).query(
            `INSERT INTO public.room_media_sessions (
              media_id, "roomId", owner_user_id, status, filename, mime_type, byte_size,
              duration_seconds, codec, container, content_hash, chunk_size, total_chunks
            ) VALUES (
              $1, COALESCE($2::uuid, (SELECT "roomId" FROM public.rooms WHERE "roomId"::text = $3 OR joining_id = $3 LIMIT 1)), $4, 'ACTIVE', $5, $6, $7, $8, $9, $10, $11, $12, $13
            ) ON CONFLICT (media_id) DO UPDATE SET
              status = 'ACTIVE',
              filename = EXCLUDED.filename,
              mime_type = EXCLUDED.mime_type,
              byte_size = EXCLUDED.byte_size,
              duration_seconds = EXCLUDED.duration_seconds,
              codec = EXCLUDED.codec,
              container = EXCLUDED.container,
              content_hash = EXCLUDED.content_hash,
              chunk_size = EXCLUDED.chunk_size,
              total_chunks = EXCLUDED.total_chunks
            WHERE public.room_media_sessions."roomId" = EXCLUDED."roomId"
              AND public.room_media_sessions.owner_user_id = EXCLUDED.owner_user_id`,
            [
              validMediaId,
              validRoomUuid,
              roomId,
              validOwnerId,
              validatedManifest.filename,
              validatedManifest.mimeType,
              validatedManifest.byteLength,
              validatedManifest.durationSeconds || 0,
              validatedManifest.codec || "",
              validatedManifest.container || "mp4",
              validatedManifest.contentFingerprint,
              validatedManifest.chunkSize,
              validatedManifest.totalChunks,
            ]
          );
          if (typeof (persistResult as { rowCount?: unknown })?.rowCount === "number" && (persistResult as { rowCount: number }).rowCount === 0) {
            console.warn(`Rejected conflicting media_id ${validatedManifest.mediaId} in room ${roomId} for owner ${userId}`);
            return null;
          }
        } catch (err) {
          console.error(`Failed to persist room_media_session to DB for room ${roomId}:`, err);
          // Preserve existing in-memory session and registry on persistence failure
          return null;
        }
      }

      const previousSession = this.sessions.get(roomId);
      if (previousSession && previousSession !== session) {
        previousSession.terminate();
      }
      this.sessions.set(roomId, session);

      let registry = this.registries.get(roomId);
      if (!registry) {
        registry = new LocalMediaPeerRegistry();
        this.registries.set(roomId, registry);
      } else {
        registry.resetAvailability();
      }

      this.signaling.broadcastSession(roomId, validatedManifest);
      return session;
    });
  }

  public handleSignalRelay(
    socket: SignalingSocketContext | null | undefined,
    targetSocketId: string,
    payload: SignalMessagePayload,
    mediaId?: string,
    targetSocket?: { emit: (event: string, data: unknown) => unknown }
  ): boolean {
    if (
      !socket ||
      !socket.id ||
      !targetSocketId ||
      !payload ||
      typeof payload !== "object" ||
      !payload.roomId ||
      !payload.fromPeerId ||
      !payload.toPeerId ||
      payload.fromPeerId === payload.toPeerId ||
      !payload.signal ||
      typeof payload.signal !== "object" ||
      Array.isArray(payload.signal) ||
      typeof payload.epoch !== "number" ||
      !Number.isInteger(payload.epoch) ||
      payload.epoch < 1 ||
      typeof mediaId !== "string" ||
      mediaId.trim().length === 0
    ) {
      return false;
    }

    const session = this.sessions.get(payload.roomId);
    if (!session || !session.isActive()) {
      return false;
    }

    // Media and epoch integrity validation
    if (mediaId.trim() !== session.mediaId) {
      return false;
    }
    if (payload.epoch !== session.epoch) {
      return false;
    }

    // Peer registry boundary validation
    const registry = this.registries.get(payload.roomId);
    if (!registry) {
      return false;
    }

    // Validate target peer is registered in this room
    const targetPeer = registry.getPeer(payload.toPeerId);
    if (!targetPeer || targetPeer.roomId !== payload.roomId) {
      return false;
    }
    // Verify target socket matches the registered target peer
    if (!targetPeer.socketId || targetSocketId !== targetPeer.socketId) {
      return false;
    }

    // Validate sender peer is registered in this room
    const senderPeer = registry.getPeer(payload.fromPeerId);
    if (!senderPeer || senderPeer.roomId !== payload.roomId) {
      return false;
    }

    // Enforce socket and UID/guest identity ownership
    if (!senderPeer.socketId || socket.id !== senderPeer.socketId) {
      return false;
    }
    const effectiveSocketIdentity = socket.uid || socket.clientId || payload.fromPeerId;
    if (senderPeer.userId && effectiveSocketIdentity !== senderPeer.userId) {
      return false;
    }

    return this.signaling.relaySignal(socket, targetSocketId, payload, targetSocket);
  }

  public registerPeer(roomId: string, userId: string, peerId: string, socketId: string): void {
    let registry = this.registries.get(roomId);
    if (!registry) {
      registry = new LocalMediaPeerRegistry();
      this.registries.set(roomId, registry);
    }
    registry.registerPeer(roomId, userId, peerId, socketId);

    const session = this.sessions.get(roomId);
    if (session && session.isActive() && session.ownerId !== userId) {
      this.signaling.sendSessionToSocket(socketId, session.manifest);
    }
  }

  public unregisterPeer(roomId: string, peerId: string, socketId?: string): void {
    const registry = this.registries.get(roomId);
    if (!registry) return;

    const existingPeer = registry.getPeer(peerId);
    if (!existingPeer) return;

    const wasRemoved = registry.unregisterPeer(peerId, socketId);
    if (!wasRemoved) return; // Stale socket disconnect ignored

    const session = this.sessions.get(roomId);
    if (session && session.isActive() && session.ownerId === existingPeer.userId) {
      this.handleHostDisconnect(roomId);
    }
  }

  public updatePeerAvailability(
    roomId: string,
    peerId: string,
    mediaId: string,
    epoch: number,
    availableChunksCount: number,
    contiguousThrough: number
  ): boolean {
    const session = this.sessions.get(roomId);
    if (!session || !session.isActive()) {
      return false;
    }

    // Must match active session media and epoch
    if (session.mediaId !== mediaId || session.epoch !== epoch) {
      return false;
    }

    // Structural counter bounds validation
    const total = session.manifest.totalChunks;
    if (
      !Number.isSafeInteger(availableChunksCount) ||
      availableChunksCount < 0 ||
      availableChunksCount > total
    ) {
      return false;
    }

    if (
      !Number.isSafeInteger(contiguousThrough) ||
      contiguousThrough < -1 ||
      contiguousThrough >= total
    ) {
      return false;
    }

    const registry = this.registries.get(roomId);
    if (!registry) return false;

    return registry.updateAvailability(peerId, mediaId, epoch, availableChunksCount, contiguousThrough);
  }

  public handleHostDisconnect(roomId: string): boolean {
    const session = this.sessions.get(roomId);
    const registry = this.registries.get(roomId);
    if (!session || !registry || !session.isActive()) return false;

    const candidate = registry.electFailoverSeed({
      excludeUserId: session.ownerId,
      targetRoomId: roomId,
      targetMediaId: session.mediaId,
      targetEpoch: session.epoch,
    });

    if (candidate) {
      session.promoteFailoverSeed(candidate.userId, candidate.peerId);
      this.signaling.broadcastSession(roomId, session.manifest);
      return true;
    } else {
      session.terminate();
      this.signaling.broadcastUnavailable(roomId, session.mediaId);
      return false;
    }
  }

  public getSession(roomId: string): LocalMediaSession | null {
    return this.sessions.get(roomId) || null;
  }

  public getRegistry(roomId: string): LocalMediaPeerRegistry | null {
    return this.registries.get(roomId) || null;
  }

  public terminateSession(roomId: string): void {
    const session = this.sessions.get(roomId);
    if (session) {
      session.terminate();
      if (this.db) {
        const validMediaId = toUuid(session.mediaId);
        (this.db as DatabasePool)
          .query(
            `UPDATE public.room_media_sessions SET status = 'ENDED' WHERE media_id = $1`,
            [validMediaId]
          )
          .catch((err) => console.warn(`Failed to update room_media_session status on terminate:`, err));
      }
      this.sessions.delete(roomId);
    }
    this.registries.delete(roomId);
  }
}
