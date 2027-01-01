import {
  type AdmissionActor,
  type AdmissionResult,
  type RoomLifecycleStatus,
  DEFAULT_LEASE_DURATION_MS,
  MAX_LIFECYCLE_CEILING_MS,
} from "./types.ts";
import { notificationService } from "../notifications/notificationService.ts";
import config from "../config.ts";

export interface DatabaseClient {
  query<T = unknown>(text: string, params?: unknown[]): Promise<{ rows: T[]; rowCount: number }>;
  release?(): void;
}

export interface DatabasePool extends DatabaseClient {
  connect?(): Promise<DatabaseClient>;
}

export class AdmissionCoordinator {
  private db: DatabasePool | null;

  constructor(db: DatabasePool | null) {
    this.db = db;
  }

  public async evaluateAdmission(
    roomId: string,
    actor: AdmissionActor,
    now: number = Date.now()
  ): Promise<AdmissionResult> {
    if (!this.db) {
      return {
        allowed: false,
        status: "inactive",
        reason: "DB_UNAVAILABLE",
        error: "Database unavailable",
      };
    }

    const hasConnect = typeof this.db.connect === "function";
    const client: DatabaseClient = hasConnect ? await this.db.connect!() : this.db;
    const inTx = hasConnect;

    try {
      if (inTx) {
        await client.query("BEGIN");
      }
      // Transactional row-level lock
      const res = await client.query(
        `SELECT "roomId", joining_id, status, "owner_id", "expiresAt", "creationTime", "isPermanent", 
                passcode, "participants_locked", "max_participants", data, lifecycle_revision, schema_version
         FROM rooms
         WHERE ("roomId"::text = $1 OR joining_id = $1)
         FOR UPDATE`,
        [roomId]
      );

      if (!res.rows || res.rows.length === 0) {
        if (inTx) await client.query("COMMIT");
        return {
          allowed: false,
          status: "inactive",
          reason: "ROOM_NOT_FOUND",
        };
      }

      const row = res.rows[0] as Record<string, unknown>;
      let status: RoomLifecycleStatus = (row.status as RoomLifecycleStatus) || "inactive";
      const isPermanent = Boolean(row.isPermanent);
      const expiresAt = row.expiresAt ? new Date(row.expiresAt as string).getTime() : null;
      const ownerId = row.owner_id as string | undefined;
      const isActorOwner = Boolean((actor.uid && actor.uid === ownerId) || actor.isOwner);

      // 1. Expiration check on ephemeral rooms
      if (!isPermanent && expiresAt !== null && expiresAt <= now) {
        if (status !== "expired" && status !== "ended") {
          await client.query(
            `UPDATE rooms SET status = 'expired', "endedAt" = NOW() WHERE ("roomId"::text = $1 OR joining_id = $1)`,
            [roomId]
          );
        }
        if (inTx) await client.query("COMMIT");
        return {
          allowed: false,
          status: "expired",
          reason: "ROOM_EXPIRED",
          roomRow: row,
        };
      }

      // 2. Explicit terminal state check
      if (status === "ended") {
        if (inTx) await client.query("COMMIT");
        return {
          allowed: false,
          status: "ended",
          reason: "ROOM_ENDED",
          roomRow: row,
        };
      }
      if (status === "expired") {
        if (inTx) await client.query("COMMIT");
        return {
          allowed: false,
          status: "expired",
          reason: "ROOM_EXPIRED",
          roomRow: row,
        };
      }

      // 3. Scheduled state check
      if (status === "scheduled") {
        if (inTx) await client.query("COMMIT");
        if (isActorOwner) {
          // Owner is admitted but room stays scheduled until explicit CMD:startSession
          return {
            allowed: true,
            status: "scheduled",
            roomRow: row,
          };
        } else {
          return {
            allowed: false,
            status: "scheduled",
            reason: "ROOM_SCHEDULED_NOT_STARTED",
            roomRow: row,
          };
        }
      }

      // 4. Inactive state check
      if (status === "inactive") {
        if (isActorOwner) {
          // Transactional activation on cold start by room owner inside row lock
          await client.query(
            `UPDATE rooms SET status = 'active', "lastUpdateTime" = NOW() WHERE ("roomId"::text = $1 OR joining_id = $1)`,
            [roomId]
          );
          if (inTx) await client.query("COMMIT");
          return {
            allowed: true,
            status: "active",
            isColdStart: true,
            roomRow: { ...row, status: "active" },
          };
        } else {
          if (inTx) await client.query("COMMIT");
          return {
            allowed: false,
            status: "inactive",
            reason: "ROOM_INACTIVE",
            roomRow: row,
          };
        }
      }

      // 5. Active state
      if (inTx) await client.query("COMMIT");
      return {
        allowed: true,
        status: "active",
        roomRow: row,
      };
    } catch (e: unknown) {
      if (inTx) {
        await client.query("ROLLBACK").catch(() => undefined);
      }
      console.error("Error evaluating room admission:", e);
      return {
        allowed: false,
        status: "inactive",
        reason: "DB_UNAVAILABLE",
        error: e instanceof Error ? e.message : String(e),
      };
    } finally {
      if (inTx && typeof client.release === "function") {
        client.release();
      }
    }
  }

  public async extendLeaseAuthoritative(
    roomId: string,
    extensionMs: number = DEFAULT_LEASE_DURATION_MS,
    now: number = Date.now()
  ): Promise<{ extended: boolean; newExpiresAt: Date | null; error?: string }> {
    if (!this.db) return { extended: false, newExpiresAt: null, error: "DB_UNAVAILABLE" };

    const hasConnect = typeof this.db.connect === "function";
    const client: DatabaseClient = hasConnect ? await this.db.connect!() : this.db;
    const inTx = hasConnect;

    try {
      if (inTx) {
        await client.query("BEGIN");
      }
      const res = await client.query<{
        roomId: string;
        joining_id?: string;
        status: string;
        expiresAt: string | Date | null;
        creationTime: string | Date | null;
        isPermanent: boolean | null;
      }>(
        `SELECT "roomId", joining_id, status, "expiresAt", "creationTime", "isPermanent"
         FROM rooms
         WHERE ("roomId"::text = $1 OR joining_id = $1)
         FOR UPDATE`,
        [roomId]
      );

      if (!res.rows || res.rows.length === 0) {
        if (inTx) await client.query("COMMIT");
        return { extended: false, newExpiresAt: null, error: "ROOM_NOT_FOUND" };
      }

      const row = res.rows[0];
      if (row.isPermanent) {
        if (inTx) await client.query("COMMIT");
        return { extended: true, newExpiresAt: null };
      }

      if (row.status === "ended" || row.status === "expired") {
        if (inTx) await client.query("COMMIT");
        return { extended: false, newExpiresAt: null, error: "TERMINAL_STATE_IMMUTABLE" };
      }

      const creationTime = row.creationTime ? new Date(row.creationTime).getTime() : now;
      const maxCeilingTime = creationTime + MAX_LIFECYCLE_CEILING_MS;

      // Target = min(now + extensionMs, creationTime + MAX_LIFECYCLE_CEILING_MS)
      const targetTime = Math.min(now + extensionMs, maxCeilingTime);
      const targetDate = new Date(targetTime);

      await client.query(
        `UPDATE rooms SET "expiresAt" = $1, "lastActiveAt" = NOW() WHERE ("roomId"::text = $2 OR joining_id = $2)`,
        [targetDate, roomId]
      );

      if (inTx) await client.query("COMMIT");
      return { extended: true, newExpiresAt: targetDate };
    } catch (e: unknown) {
      if (inTx) {
        await client.query("ROLLBACK").catch(() => undefined);
      }
      return { extended: false, newExpiresAt: null, error: e instanceof Error ? e.message : String(e) };
    } finally {
      if (inTx && typeof client.release === "function") {
        client.release();
      }
    }
  }
}
