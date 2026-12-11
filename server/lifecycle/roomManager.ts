import {
  CURRENT_SCHEMA_VERSION,
  IDLE_EVACUATION_EPHEMERAL_MS,
  IDLE_EVACUATION_PERMANENT_MS,
  type RoomSnapshot,
} from "./types.ts";
import { Room } from "../room.ts";
import type { DatabasePool } from "./admissionCoordinator.ts";

export class RoomLifecycleManager {
  private db: DatabasePool | null;
  private inMemoryRooms: Map<string, Room>;

  constructor(
    db: DatabasePool | null | undefined,
    inMemoryRooms: Map<string, Room>
  ) {
    this.db = db ?? null;
    this.inMemoryRooms = inMemoryRooms;
  }

  public createSnapshot(room: Room, lifecycleRevision: number = 1): RoomSnapshot {
    return {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      lifecycleRevision,
      timeline: room.timeline.getSnapshot(),
      settings: {
        isChatDisabled: room.isChatDisabled,
        participantsLocked: room.participantsLocked,
        maxParticipants: room.maxParticipants,
        roomTitle: room.roomTitle,
        roomDescription: room.roomDescription,
        mediaPath: room.mediaPath,
      },
      locks: {
        lock: room.lock,
        participantsLocked: room.participantsLocked,
      },
      playlist: room.playlist,
      nameMap: room.nameMap,
      pictureMap: room.pictureMap,
      loop: room.loop,
      video: room.video || undefined,
      videoTS: room.videoTS,
      paused: room.paused,
      playbackRate: room.playbackRate,
    };
  }

  /**
   * Two-phase safe idle evacuation barrier with optimistic revision CAS:
   * 1. Check connected participants === 0.
   * 2. Read room lifecycle_revision = N.
   * 3. Begin resource teardown with unique teardownOperationId.
   * 4. Execute final atomic evacuation CAS:
   *    UPDATE rooms SET status = 'inactive', lifecycle_revision = N + 1, data = $snapshot
   *    WHERE (id::text = $roomId OR joining_id = $roomId) AND lifecycle_revision = N AND status = 'active'
   * 5. If rows_affected === 0, abort evacuation immediately and preserve resident room state.
   * 6. Evacuate from memory.
   */
  private teardownResidentRoom(
    roomId: string,
    room: Room,
    unregisterNamespace?: (roomId: string, room?: Room) => void
  ): void {
    room.isEvicting = true;
    try {
      unregisterNamespace?.(roomId, room);
    } catch (err) {
      console.warn(`[Lifecycle] Failed unregistering namespaces for ${roomId}:`, err);
    }
    for (const [key, val] of this.inMemoryRooms.entries()) {
      if (val === room || key === roomId) {
        this.inMemoryRooms.delete(key);
      }
    }
    room.destroy();
  }

  public async unloadIfIdle(
    roomId: string,
    now: number = Date.now(),
    unregisterNamespace?: (roomId: string, room?: Room) => void
  ): Promise<{ evacuated: boolean; reason?: string; error?: string }> {
    const room = this.inMemoryRooms.get(roomId);
    if (!room) {
      return { evacuated: false, reason: "NOT_IN_MEMORY" };
    }
    if (room.isEvicting) {
      return { evacuated: false, reason: "EVICTION_IN_PROGRESS" };
    }

    if (room.roster.length > 0) {
      return { evacuated: false, reason: "PARTICIPANTS_PRESENT" };
    }

    const idleThreshold = room.isPermanent
      ? IDLE_EVACUATION_PERMANENT_MS
      : IDLE_EVACUATION_EPHEMERAL_MS;

    const lastUpdated = Number(room.lastUpdateTime || 0);
    if (now - lastUpdated < idleThreshold) {
      return { evacuated: false, reason: "NOT_IDLE" };
    }

    if (!this.db) {
      // In PostgreSQL failure, preserve room in RAM without data loss
      return { evacuated: false, reason: "DB_UNAVAILABLE" };
    }

    // Synchronous admission barrier BEFORE DB reads/CAS so no socket can enter mid-eviction
    room.isEvicting = true;

    try {
      // Step 2: Read current revision N and status
      const res = await this.db.query(
        `SELECT lifecycle_revision, status FROM rooms WHERE ("roomId"::text = $1 OR joining_id = $1)`,
        [roomId]
      );

      if (!res.rows || res.rows.length === 0) {
        room.isEvicting = false;
        return { evacuated: false, reason: "ROOM_NOT_FOUND" };
      }

      const firstRow = res.rows[0] as { lifecycle_revision?: number; status?: string } | undefined;
      const currentDbRevision = firstRow?.lifecycle_revision || 1;
      const currentStatus = firstRow?.status;

      if (currentStatus !== "active") {
        // Non-active rooms (inactive, ended, expired) with 0 connected participants
        // can be safely evacuated from RAM without mutating authoritative DB status.
        this.teardownResidentRoom(roomId, room, unregisterNamespace);
        return { evacuated: true };
      }

      // Step 3: Resource teardown with idempotency
      const teardownOpId = `unload_teardown_${roomId}_${Date.now()}`;


      // Re-verify in-memory participant barrier while isEvicting=true before CAS
      if (room.roster.length > 0) {
        room.isEvicting = false;
        return { evacuated: false, reason: "PARTICIPANT_RACED_DURING_UNLOAD" };
      }

      // Step 4: Final atomic evacuation CAS
      const nextRevision = currentDbRevision + 1;
      const snapshot = this.createSnapshot(room, nextRevision);
      const snapshotJson = JSON.stringify(snapshot);

      const casRes = await this.db.query(
        `UPDATE rooms
         SET status = 'inactive',
             lifecycle_revision = $1,
             data = $2,
             "lastUpdateTime" = NOW()
         WHERE ("roomId"::text = $3 OR joining_id = $3)
           AND lifecycle_revision = $4
           AND status = 'active'`,
        [nextRevision, snapshotJson, roomId, currentDbRevision]
      );

      if (casRes.rowCount === 0) {
        // CAS failed: concurrent reconnect incremented revision or altered status
        room.isEvicting = false;
        return { evacuated: false, reason: "CAS_REVISION_MISMATCH_ABORTED" };
      }

      // Step 6: Unregister all namespaces/aliases and destroy room
      this.teardownResidentRoom(roomId, room, unregisterNamespace);

      return { evacuated: true };
    } catch (err: unknown) {
      // Failed DB write halts evacuation, releasing barrier and keeping room resident in memory
      room.isEvicting = false;
      console.error(`Failed to unload room ${roomId}:`, err);
      return { evacuated: false, reason: "DB_WRITE_FAILED", error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Batch expiration using SKIP LOCKED for multi-worker concurrency safety.
   */
  public async expireRoomsBatch(
    batchSize: number = 50,
    _now: number = Date.now(),
    unregisterNamespace?: (roomId: string, room?: Room) => void
  ): Promise<{ expiredCount: number; expiredRoomIds: string[] }> {
    if (!this.db) {
      return { expiredCount: 0, expiredRoomIds: [] };
    }

    try {
      const res = await this.db.query(
        `UPDATE rooms
         SET status = 'expired', "endedAt" = NOW()
         WHERE "roomId" IN (
           SELECT "roomId"
           FROM rooms
           WHERE "isPermanent" = FALSE
             AND "expiresAt" IS NOT NULL
             AND "expiresAt" <= NOW()
             AND status NOT IN ('ended', 'expired')
           FOR UPDATE SKIP LOCKED
           LIMIT $1
         )
         RETURNING "roomId", joining_id, owner_id, status`,
        [batchSize]
      );

      const expiredRoomIds: string[] = [];
      if (res.rows && res.rows.length > 0) {
        for (const row of res.rows as Array<{ roomId: string; joining_id?: string | null }>) {
          const roomId: string = row.roomId;
          if (!roomId) continue;

          const inMem =
            this.inMemoryRooms.get(roomId) ||
            (row.joining_id ? this.inMemoryRooms.get(row.joining_id) : undefined);
          if (inMem) {
            inMem.isEvicting = true;
            inMem.status = "expired";
            inMem.disconnectAllSockets();
            this.teardownResidentRoom(roomId, inMem, unregisterNamespace);
          }

          expiredRoomIds.push(roomId);
        }
      }

      return { expiredCount: expiredRoomIds.length, expiredRoomIds };
    } catch (e) {
      console.error("Error running batch expiration:", e);
      return { expiredCount: 0, expiredRoomIds: [] };
    }
  }
}

export interface RoomAllocatorOptions {
  rooms: Map<string, Room>;
  postgres: DatabasePool | null | undefined;
  sanitizeRoomId: (raw: string) => string;
  shouldHandleRoom?: (cleanId: string) => boolean;
  reconstructRoom: (row: any) => Promise<{ room: Room }>;
  maxResidentRooms?: number;
}

export function createRoomAllocator(options: RoomAllocatorOptions) {
  const {
    rooms,
    postgres,
    sanitizeRoomId,
    shouldHandleRoom,
    reconstructRoom,
    maxResidentRooms = 1000,
  } = options;

  const pendingByInputId = new Map<string, Promise<Room | null>>();
  const pendingByCanonicalId = new Map<string, Promise<Room | null>>();
  let reservedSlots = 0;

  async function getOrCreateRoom(rawRoomId: string): Promise<Room | null> {
    const cleanId = sanitizeRoomId(rawRoomId);
    if (!cleanId) return null;

    const existing = rooms.get(cleanId);
    if (existing && !existing.isEvicting) return existing;
    if (existing && existing.isEvicting) return null;

    if (shouldHandleRoom && !shouldHandleRoom(cleanId)) return null;
    if (!postgres) return null;

    const inflight = pendingByInputId.get(cleanId) || pendingByCanonicalId.get(cleanId);
    if (inflight) return inflight;

    // Atomic capacity reservation (synchronous, before any await)
    const activeUniqueCount = new Set(rooms.values()).size;
    if (activeUniqueCount + reservedSlots >= maxResidentRooms) {
      console.warn(
        `[Room] Resident room capacity limit (${maxResidentRooms}) reached (resident=${activeUniqueCount}, reserved=${reservedSlots}); refusing hydration for ${cleanId}`
      );
      return null;
    }
    reservedSlots += 1;

    let registeredCanonicalId: string | null = null;
    let loadPromise!: Promise<Room | null>;
    loadPromise = (async (): Promise<Room | null> => {
      // Yield one microtask so pendingByInputId.set(cleanId, loadPromise) is guaranteed to run before finally
      await Promise.resolve();
      try {
        const persistedRoom = (
          await postgres.query(
            `SELECT * FROM public.rooms WHERE "roomId"::text = $1 OR joining_id = $1 LIMIT 1`,
            [cleanId],
          )
        )?.rows?.[0] as { roomId?: string; joining_id?: string } | undefined;

        if (!persistedRoom) return null;

        const canonicalRoomId = persistedRoom.roomId || cleanId;

        const alreadyResident =
          rooms.get(cleanId) ||
          (canonicalRoomId ? rooms.get(canonicalRoomId) : undefined);
        if (alreadyResident && !alreadyResident.isEvicting) {
          rooms.set(cleanId, alreadyResident);
          return alreadyResident;
        }
        if (alreadyResident && alreadyResident.isEvicting) {
          return null;
        }

        const canonicalInflight = canonicalRoomId
          ? pendingByCanonicalId.get(canonicalRoomId)
          : undefined;
        if (canonicalInflight && canonicalInflight !== loadPromise) {
          const resolved = await canonicalInflight;
          if (resolved && !resolved.isEvicting) {
            rooms.set(cleanId, resolved);
            return resolved;
          }
          return null;
        }

        if (canonicalRoomId) {
          registeredCanonicalId = canonicalRoomId;
          pendingByCanonicalId.set(canonicalRoomId, loadPromise);
        }

        const { room } = await reconstructRoom(persistedRoom);
        room.roomId = canonicalRoomId;
        room.joiningId = persistedRoom.joining_id;

        rooms.set(cleanId, room);
        if (canonicalRoomId && canonicalRoomId !== cleanId) {
          rooms.set(canonicalRoomId, room);
        }
        if (persistedRoom.joining_id && persistedRoom.joining_id !== cleanId) {
          rooms.set(persistedRoom.joining_id, room);
        }

        return room;
      } catch (err) {
        console.error(`[Room] Failed to load room ${cleanId} from database:`, err);
        return null;
      } finally {
        reservedSlots = Math.max(0, reservedSlots - 1);
        pendingByInputId.delete(cleanId);
        if (registeredCanonicalId && pendingByCanonicalId.get(registeredCanonicalId) === loadPromise) {
          pendingByCanonicalId.delete(registeredCanonicalId);
        }
      }
    })();

    pendingByInputId.set(cleanId, loadPromise);
    return loadPromise;
  }

  return {
    getOrCreateRoom,
    getStats: () => ({
      residentCount: new Set(rooms.values()).size,
      reservedSlots,
      pendingInputCount: pendingByInputId.size,
      pendingCanonicalCount: pendingByCanonicalId.size,
    }),
  };
}
