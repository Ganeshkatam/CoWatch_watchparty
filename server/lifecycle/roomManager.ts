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
  public async unloadIfIdle(
    roomId: string,
    now: number = Date.now()
  ): Promise<{ evacuated: boolean; reason?: string; error?: string }> {
    const room = this.inMemoryRooms.get(roomId);
    if (!room) {
      return { evacuated: false, reason: "NOT_IN_MEMORY" };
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

    try {
      // Step 2: Read current revision N and status
      const res = await this.db.query(
        `SELECT lifecycle_revision, status FROM rooms WHERE ("roomId"::text = $1 OR joining_id = $1)`,
        [roomId]
      );

      if (!res.rows || res.rows.length === 0) {
        return { evacuated: false, reason: "ROOM_NOT_FOUND" };
      }

      const firstRow = res.rows[0] as { lifecycle_revision?: number; status?: string } | undefined;
      const currentDbRevision = firstRow?.lifecycle_revision || 1;
      const currentStatus = firstRow?.status;

      if (currentStatus !== "active") {
        // Non-active rooms (inactive, ended, expired) with 0 connected participants
        // can be safely evacuated from RAM without mutating authoritative DB status.
        room.destroy();
        for (const [key, val] of this.inMemoryRooms.entries()) {
          if (val === room || key === roomId) {
            this.inMemoryRooms.delete(key);
          }
        }
        return { evacuated: true };
      }

      // Step 3: Resource teardown with idempotency
      const teardownOpId = `unload_teardown_${roomId}_${Date.now()}`;


      // Re-verify in-memory participant barrier before CAS
      if (room.roster.length > 0) {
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
        return { evacuated: false, reason: "CAS_REVISION_MISMATCH_ABORTED" };
      }

      // Step 6: Evacuate from RAM (remove all alias keys pointing to this Room instance)
      room.destroy();
      for (const [key, val] of this.inMemoryRooms.entries()) {
        if (val === room || key === roomId) {
          this.inMemoryRooms.delete(key);
        }
      }

      return { evacuated: true };
    } catch (err: unknown) {
      // Failed DB write halts evacuation, keeping room resident in memory
      console.error(`Failed to unload room ${roomId}:`, err);
      return { evacuated: false, reason: "DB_WRITE_FAILED", error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Batch expiration using SKIP LOCKED for multi-worker concurrency safety.
   */
  public async expireRoomsBatch(
    batchSize: number = 50,
    now: number = Date.now()
  ): Promise<{ expiredCount: number; expiredRoomIds: string[] }> {
    if (!this.db) {
      return { expiredCount: 0, expiredRoomIds: [] };
    }

    try {
      const res = await this.db.query(
        `SELECT "roomId", joining_id, owner_id, status
         FROM rooms
         WHERE "isPermanent" = FALSE
           AND "expiresAt" IS NOT NULL
           AND "expiresAt" <= NOW()
           AND status NOT IN ('ended', 'expired')
         FOR UPDATE SKIP LOCKED
         LIMIT $1`,
        [batchSize]
      );

      const expiredRoomIds: string[] = [];
      if (res.rows && res.rows.length > 0) {
        for (const row of res.rows as Array<{ roomId: string }>) {
          const roomId: string = row.roomId;
          if (!roomId) continue;
          await this.db.query(
            `UPDATE rooms SET status = 'expired', "endedAt" = NOW() WHERE ("roomId"::text = $1 OR joining_id = $1)`,
            [roomId]
          );




          // Handle active in-memory instance
          const inMem = this.inMemoryRooms.get(roomId);
          if (inMem) {
            inMem.status = "expired";

            inMem.disconnectAllSockets();
            inMem.destroy();
            this.inMemoryRooms.delete(roomId);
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
