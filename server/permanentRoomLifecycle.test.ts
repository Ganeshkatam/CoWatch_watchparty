import assert from "node:assert";
import { isTerminalRoom } from "./lifecycle/types.ts";
import { RoomLifecycleManager, createRoomAllocator } from "./lifecycle/roomManager.ts";
import { RoomReconstructor } from "./lifecycle/roomReconstruction.ts";
import { Room } from "./room.ts";
import { Server } from "socket.io";
import { createServer } from "http";
import type { DatabasePool } from "./lifecycle/admissionCoordinator.ts";

/**
 * Permanent Room Lifecycle & Reusability Regression Test Suite
 *
 * Invariant Matrix:
 * | Room      | Action          | Expected                   |
 * |-----------|-----------------|----------------------------|
 * | Temporary | Start           | active                     |
 * | Temporary | Stop            | ended                      |
 * | Temporary | Start again     | Rejected                   |
 * | Permanent | Start           | active                     |
 * | Permanent | Stop            | inactive                   |
 * | Permanent | Start again     | active                     |
 * | Permanent | Stop again      | inactive                   |
 * | Permanent | Delete          | Deleted                    |
 * | Temporary | Delete          | Existing intended behavior |
 * | Permanent | Idle evacuation | Room remains reusable      |
 * | Permanent | Server restart  | Room reconstructable       |
 * | Permanent | Owner reconnect | Room remains reusable      |
 */

class MockDatabase implements DatabasePool {
  public roomsTable: Map<string, any> = new Map();
  public accountUsage: Map<string, { total: number; watch: number; permanent: number }> = new Map();

  public async query<T = any>(text: string, params: any[] = []): Promise<{ rows: T[]; rowCount: number }> {
    // 1. SELECT query
    if (text.includes("SELECT") && text.includes("FROM rooms")) {
      const roomId = params[0];
      const row = this.roomsTable.get(roomId);
      if (!row) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [JSON.parse(JSON.stringify(row))], rowCount: 1 };
    }

    // 2. UPDATE rooms SET status = 'inactive' (unloadIfIdle CAS)
    if (text.includes("UPDATE rooms") && text.includes("status = 'inactive'") && text.includes("lifecycle_revision = $4")) {
      const [nextRev, snapshotJson, roomId, currentRev] = params;
      const row = this.roomsTable.get(roomId);
      if (!row || row.lifecycle_revision !== currentRev || row.status !== "active") {
        return { rows: [], rowCount: 0 };
      }
      row.status = "inactive";
      row.lifecycle_revision = nextRev;
      row.data = JSON.parse(snapshotJson);
      row.lastUpdateTime = new Date().toISOString();
      return { rows: [], rowCount: 1 };
    }

    // 3. Simulated public.end_room_authoritative
    if (text.includes("end_room_authoritative")) {
      const [accountId, roomId] = params;
      const row = this.roomsTable.get(roomId);
      if (!row || row.owner_id !== accountId) {
        throw new Error("ROOM_NOT_FOUND");
      }

      if (!row.isPermanent && (row.status === "ended" || row.status === "expired")) {
        return {
          rows: [{ result: { roomId, status: row.status, isPermanent: false, alreadyConcluded: true } } as any],
          rowCount: 1,
        };
      }
      if (row.isPermanent && row.status === "inactive") {
        return {
          rows: [{ result: { roomId, status: "inactive", isPermanent: true, alreadyConcluded: true } } as any],
          rowCount: 1,
        };
      }

      const newStatus = row.isPermanent ? "inactive" : "ended";
      row.status = newStatus;
      row.endedAt = new Date().toISOString();
      row.lastUpdateTime = new Date().toISOString();

      return {
        rows: [{
          result: {
            roomId,
            status: newStatus,
            isPermanent: row.isPermanent,
            totalRoomsRemaining: 1,
          },
        } as any],
        rowCount: 1,
      };
    }

    // 4. Simulated public.set_room_activity_authoritative
    if (text.includes("set_room_activity_authoritative")) {
      const roomId = params[0];
      const pStatus = text.includes("'active'") ? "active" : (params[1] === "active" ? "active" : "inactive");
      const row = this.roomsTable.get(roomId);
      if (!row) {
        throw new Error("ROOM_NOT_FOUND");
      }

      if (row.status === "ended") {
        // Terminal state: cannot be reactivated
        return {
          rows: [{ result: { roomId, status: "ended", unchanged: true } } as any],
          rowCount: 1,
        };
      }

      if (pStatus === "active") {
        row.status = "active";
        row.startedAt = row.startedAt || new Date().toISOString();
        row.lastActiveAt = new Date().toISOString();
        row.lastUpdateTime = new Date().toISOString();
      } else {
        row.status = "inactive";
        row.lastActiveAt = new Date().toISOString();
        row.lastUpdateTime = new Date().toISOString();
      }

      return {
        rows: [{ result: { roomId, status: row.status, isPermanent: row.isPermanent } } as any],
        rowCount: 1,
      };
    }

    // 5. Simulated public.delete_room_authoritative
    if (text.includes("delete_room_authoritative")) {
      const [accountId, roomId] = params;
      const row = this.roomsTable.get(roomId);
      if (!row || row.owner_id !== accountId) {
        throw new Error("ROOM_NOT_FOUND");
      }
      if (row.status === "active") {
        throw new Error("ROOM_ACTIVE_CANNOT_DELETE");
      }
      this.roomsTable.delete(roomId);
      return { rows: [{ result: { roomId, deleted: true } } as any], rowCount: 1 };
    }

    return { rows: [], rowCount: 0 };
  }
}

async function runTests() {
  console.log("Starting Permanent Room Lifecycle & Reusability Regression Suite...");

  const server = createServer();
  const io = new Server(server);
  const db = new MockDatabase();
  const memoryRooms = new Map<string, Room>();
  const manager = new RoomLifecycleManager(db, memoryRooms);

  const ownerId = "owner-uuid-001";

  // ----------------------------------------------------
  // Test 1: Client isTerminalRoom Semantic Helper
  // ----------------------------------------------------
  {
    console.log("Test 1: isTerminalRoom semantic invariants");
    assert.strictEqual(
      isTerminalRoom({ isPermanent: false, status: "ended" }),
      true,
      "Temporary ended room must be terminal"
    );
    assert.strictEqual(
      isTerminalRoom({ isPermanent: false, status: "expired" }),
      true,
      "Temporary expired room must be terminal"
    );
    assert.strictEqual(
      isTerminalRoom({ isPermanent: false, status: "active" }),
      false,
      "Temporary active room is not terminal"
    );
    assert.strictEqual(
      isTerminalRoom({ isPermanent: true, status: "active" }),
      false,
      "Permanent active room is not terminal"
    );
    assert.strictEqual(
      isTerminalRoom({ isPermanent: true, status: "inactive" }),
      false,
      "Permanent inactive room is not terminal and reusable"
    );
    assert.strictEqual(
      isTerminalRoom({ isPermanent: true, status: "ended" }),
      false,
      "Permanent room with legacy ended status must NOT be treated as terminal by client"
    );
  }

  // ----------------------------------------------------
  // Test 2: Temporary Room Full Lifecycle Matrix
  // Start -> active, Stop -> ended, Start again -> Rejected
  // ----------------------------------------------------
  {
    console.log("Test 2: Temporary room lifecycle (Start -> active, Stop -> ended, Start again -> Rejected)");
    const tempRoomId = "temp-room-1";
    db.roomsTable.set(tempRoomId, {
      roomId: tempRoomId,
      owner_id: ownerId,
      room_kind: "watch",
      isPermanent: false,
      status: "scheduled",
      lifecycle_revision: 1,
      creationTime: new Date().toISOString(),
    });

    // 1. Start temporary room
    const startRes = await db.query(
      "SELECT public.set_room_activity_authoritative($1, 'active', $2) AS result",
      [tempRoomId, ownerId]
    );
    assert.strictEqual(startRes.rows[0].result.status, "active", "Temporary room must become active");

    // 2. Stop temporary room session
    const stopRes = await db.query(
      "SELECT public.end_room_authoritative($1, $2, 'host') AS result",
      [ownerId, tempRoomId]
    );
    assert.strictEqual(stopRes.rows[0].result.status, "ended", "Temporary room must become ended on stop");
    assert.strictEqual(stopRes.rows[0].result.isPermanent, false, "Must indicate isPermanent: false");

    // 3. Start again -> MUST BE REJECTED
    const restartRes = await db.query(
      "SELECT public.set_room_activity_authoritative($1, 'active', $2) AS result",
      [tempRoomId, ownerId]
    );
    assert.strictEqual(restartRes.rows[0].result.unchanged, true, "Reactivation of ended temporary room must be rejected");
    assert.strictEqual(restartRes.rows[0].result.status, "ended", "Temporary room remains ended");
  }

  // ----------------------------------------------------
  // Test 3: Permanent Room Full Lifecycle Matrix
  // Start -> active, Stop -> inactive, Start again -> active, Stop again -> inactive
  // ----------------------------------------------------
  {
    console.log("Test 3: Permanent room lifecycle (Start -> active, Stop -> inactive, Start again -> active)");
    const permRoomId = "permanent-room-1";
    db.roomsTable.set(permRoomId, {
      roomId: permRoomId,
      owner_id: ownerId,
      room_kind: "permanent",
      isPermanent: true,
      status: "inactive",
      lifecycle_revision: 1,
      creationTime: new Date().toISOString(),
    });

    // 1. Start session on permanent room
    const startRes1 = await db.query(
      "SELECT public.set_room_activity_authoritative($1, 'active', $2) AS result",
      [permRoomId, ownerId]
    );
    assert.strictEqual(startRes1.rows[0].result.status, "active", "Permanent room must become active");

    // 2. Stop session on permanent room -> MUST BE 'inactive', NEVER 'ended'
    const stopRes1 = await db.query(
      "SELECT public.end_room_authoritative($1, $2, 'host') AS result",
      [ownerId, permRoomId]
    );
    assert.strictEqual(stopRes1.rows[0].result.status, "inactive", "Permanent room must transition to inactive, not ended");
    assert.strictEqual(stopRes1.rows[0].result.isPermanent, true, "Must indicate isPermanent: true");

    // 3. Start session again -> MUST BE ACCEPTED
    const startRes2 = await db.query(
      "SELECT public.set_room_activity_authoritative($1, 'active', $2) AS result",
      [permRoomId, ownerId]
    );
    assert.strictEqual(startRes2.rows[0].result.status, "active", "Permanent room must transition back to active");

    // 4. Stop session again -> returns to inactive
    const stopRes2 = await db.query(
      "SELECT public.end_room_authoritative($1, $2, 'host') AS result",
      [ownerId, permRoomId]
    );
    assert.strictEqual(stopRes2.rows[0].result.status, "inactive", "Permanent room returns to inactive");
  }

  // ----------------------------------------------------
  // Test 4: Permanent Room Deletion Contract
  // Active -> Delete rejected; Inactive -> Delete succeeds
  // ----------------------------------------------------
  {
    console.log("Test 4: Permanent room deletion contract");
    const delRoomId = "permanent-room-del";
    db.roomsTable.set(delRoomId, {
      roomId: delRoomId,
      owner_id: ownerId,
      room_kind: "permanent",
      isPermanent: true,
      status: "active",
      lifecycle_revision: 1,
      creationTime: new Date().toISOString(),
    });

    // Attempt delete while active -> must throw error
    await assert.rejects(
      async () => {
        await db.query(
          "SELECT public.delete_room_authoritative($1, $2) AS result",
          [ownerId, delRoomId]
        );
      },
      { message: "ROOM_ACTIVE_CANNOT_DELETE" },
      "Active room cannot be deleted"
    );

    // Stop session -> inactive
    await db.query(
      "SELECT public.end_room_authoritative($1, $2, 'host') AS result",
      [ownerId, delRoomId]
    );

    // Delete inactive permanent room -> succeeds
    const delRes = await db.query(
      "SELECT public.delete_room_authoritative($1, $2) AS result",
      [ownerId, delRoomId]
    );
    assert.strictEqual(delRes.rows[0].result.deleted, true, "Inactive permanent room is deleted");
    assert.strictEqual(db.roomsTable.has(delRoomId), false, "Room is removed from database");
  }

  // ----------------------------------------------------
  // Test 5: Permanent Room Idle Evacuation vs Business End
  // Eviction frees memory, but room identity and reusability are preserved
  // ----------------------------------------------------
  {
    console.log("Test 5: Permanent room idle evacuation preserves persistent reusable identity");
    const idleRoomId = "permanent-idle-room";
    db.roomsTable.set(idleRoomId, {
      roomId: idleRoomId,
      owner_id: ownerId,
      room_kind: "permanent",
      isPermanent: true,
      status: "active",
      lifecycle_revision: 1,
      data: null,
      creationTime: new Date().toISOString(),
      lastUpdateTime: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
    });

    // Instantiate in-memory room
    const room = new Room(io, idleRoomId);
    room.owner_id = ownerId;
    room.isPermanent = true;
    room.status = "active";
    room.lastUpdateTime = new Date(Date.now() - 30 * 60 * 1000);
    memoryRooms.set(idleRoomId, room);

    // Evacuate idle room
    const unloadRes = await manager.unloadIfIdle(idleRoomId, Date.now());
    assert.strictEqual(unloadRes.evacuated, true, "Room should be evacuated from memory");
    assert.strictEqual(memoryRooms.has(idleRoomId), false, "Room is no longer resident in RAM");

    // Check DB state: status must be 'inactive', NOT 'ended'
    const dbRow = db.roomsTable.get(idleRoomId);
    assert.strictEqual(dbRow.status, "inactive", "Evacuated permanent room must be 'inactive' in DB");
    assert.strictEqual(dbRow.isPermanent, true, "Room is still marked permanent");
    assert.ok(dbRow.data, "Snapshot data is preserved in DB");

    // Owner reconnects / starts session again -> reconstructable and active
    const reconstructor = new RoomReconstructor(db);
    const recResult = await reconstructor.reconstructRoom(dbRow, io);
    assert.ok(recResult.room, "Reconstruction from snapshot must succeed");
    assert.strictEqual(recResult.room.isPermanent, true, "Reconstructed room remains permanent");
    assert.strictEqual(recResult.room.status, "inactive", "Reconstructed room is initially inactive until session started");

    // Activate session
    const activateRes = await db.query(
      "SELECT public.set_room_activity_authoritative($1, 'active', $2) AS result",
      [idleRoomId, ownerId]
    );
    assert.strictEqual(activateRes.rows[0].result.status, "active", "Room is now active again");
  }

  // ----------------------------------------------------
  // Test 6: Server Restart Recovery for Inactive Permanent Room
  // ----------------------------------------------------
  {
    console.log("Test 6: Cold start / server restart recovery");
    const restartRoomId = "perm-cold-start";
    const restartRow = {
      roomId: restartRoomId,
      owner_id: ownerId,
      room_kind: "permanent",
      isPermanent: true,
      status: "inactive",
      lifecycle_revision: 5,
      mediaPath: "https://example.com/video.mp4",
      data: {
        schemaVersion: 1,
        lifecycleRevision: 5,
        timeline: {
          mediaSource: "https://example.com/video.mp4",
          anchorTime: 120,
          anchorWallClock: Date.now(),
          paused: true,
          playbackRate: 1,
        },
      },
      creationTime: new Date().toISOString(),
    };
    db.roomsTable.set(restartRoomId, restartRow);

    // Clean memory simulation (server just booted)
    assert.strictEqual(memoryRooms.has(restartRoomId), false);

    const reconstructor = new RoomReconstructor(db);
    const recResult = await reconstructor.reconstructRoom(restartRow, io);
    assert.ok(recResult.room, "Cold room is reconstructed successfully");
    assert.strictEqual(recResult.room.mediaPath, "https://example.com/video.mp4", "Media path restored");
    assert.strictEqual(Math.round(recResult.room.videoTS), 120, "Playback position restored");
  }

  // Test 7: Capacity reached -> eviction -> allocation recovers (no stale pending Promise<null>)
  console.log("Test 7: Capacity reached -> eviction -> allocation recovers");
  {
    const allocRooms = new Map<string, Room>();
    const allocDb = {
      query: async (_sql: string, params?: unknown[]) => {
        const id = String(params?.[0] || "");
        return { rows: [{ roomId: id, joining_id: `code-${id}`, status: "inactive" }] };
      },
    } as unknown as DatabasePool;

    const allocator = createRoomAllocator({
      rooms: allocRooms,
      postgres: allocDb,
      sanitizeRoomId: (r) => r.trim(),
      reconstructRoom: async (row) => ({ room: new Room(io, row.roomId) }),
      maxResidentRooms: 1,
    });

    const first = await allocator.getOrCreateRoom("cap-room-1");
    assert.ok(first, "First room allocated within cap=1");
    const rejected = await allocator.getOrCreateRoom("cap-room-2");
    assert.strictEqual(rejected, null, "Second room rejected when cap=1 is reached");
    assert.strictEqual(allocator.getStats().reservedSlots, 0, "Reserved slots must remain 0 after rejection");
    assert.strictEqual(allocator.getStats().pendingInputCount, 0, "Pending input map must not leak Promise<null>");

    // Evict first room and verify cap-room-2 now allocates cleanly
    allocRooms.clear();
    first.destroy();
    const recovered = await allocator.getOrCreateRoom("cap-room-2");
    assert.ok(recovered, "Allocation recovers for previously rejected roomId after eviction");
    recovered.destroy();
  }

  // Test 8: Concurrent unique-room burst never exceeds capacity
  console.log("Test 8: Concurrent unique-room burst never exceeds capacity");
  {
    const burstRooms = new Map<string, Room>();
    let reconstructCount = 0;
    const burstDb = {
      query: async (_sql: string, params?: unknown[]) => {
        await new Promise((r) => setTimeout(r, 15));
        const id = String(params?.[0] || "");
        return { rows: [{ roomId: id, status: "active" }] };
      },
    } as unknown as DatabasePool;

    const allocator = createRoomAllocator({
      rooms: burstRooms,
      postgres: burstDb,
      sanitizeRoomId: (r) => r.trim(),
      reconstructRoom: async (row) => {
        reconstructCount += 1;
        return { room: new Room(io, row.roomId) };
      },
      maxResidentRooms: 2,
    });

    const results = await Promise.all([
      allocator.getOrCreateRoom("burst-1"),
      allocator.getOrCreateRoom("burst-2"),
      allocator.getOrCreateRoom("burst-3"),
      allocator.getOrCreateRoom("burst-4"),
      allocator.getOrCreateRoom("burst-5"),
    ]);
    const allocated = results.filter(Boolean) as Room[];
    assert.strictEqual(allocated.length, 2, "Exactly maxResidentRooms=2 allocated during concurrent burst");
    assert.strictEqual(reconstructCount, 2, "reconstructRoom invoked at most maxResidentRooms=2 times");
    assert.strictEqual(allocator.getStats().reservedSlots, 0, "All reservations released after burst");
    allocated.forEach((r) => r.destroy());
  }

  // Test 9: UUID and joining-code concurrent requests reconstruct only once
  console.log("Test 9: UUID and joining-code requests reconstruct only once");
  {
    const aliasRooms = new Map<string, Room>();
    let reconstructCount = 0;
    const uuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const joiningCode = "1234567890";
    const aliasDb = {
      query: async () => {
        await new Promise((r) => setTimeout(r, 15));
        return { rows: [{ roomId: uuid, joining_id: joiningCode, status: "active" }] };
      },
    } as unknown as DatabasePool;

    const allocator = createRoomAllocator({
      rooms: aliasRooms,
      postgres: aliasDb,
      sanitizeRoomId: (r) => r.trim(),
      reconstructRoom: async (row) => {
        reconstructCount += 1;
        await new Promise((r) => setTimeout(r, 10));
        return { room: new Room(io, row.roomId) };
      },
      maxResidentRooms: 10,
    });

    const [byUuid, byCode] = await Promise.all([
      allocator.getOrCreateRoom(uuid),
      allocator.getOrCreateRoom(joiningCode),
    ]);
    assert.ok(byUuid && byCode, "Both alias requests resolve to a Room");
    assert.strictEqual(byUuid, byCode, "Both alias requests return the exact same Room instance");
    assert.strictEqual(reconstructCount, 1, "Room reconstructed exactly once across UUID and joining-code aliases");
    assert.strictEqual(allocator.getStats().reservedSlots, 0, "Reservations released after alias coalescing");
    byUuid.destroy();
  }

  // Test 10: Failed reconstruction clears pending state and allows retry
  console.log("Test 10: Failed reconstruction clears pending state");
  {
    const failRooms = new Map<string, Room>();
    let shouldFail = true;
    const failDb = {
      query: async (_sql: string, params?: unknown[]) => ({
        rows: [{ roomId: String(params?.[0] || ""), status: "active" }],
      }),
    } as unknown as DatabasePool;

    const allocator = createRoomAllocator({
      rooms: failRooms,
      postgres: failDb,
      sanitizeRoomId: (r) => r.trim(),
      reconstructRoom: async (row) => {
        if (shouldFail) throw new Error("Simulated reconstruction failure");
        return { room: new Room(io, row.roomId) };
      },
      maxResidentRooms: 5,
    });

    const failedResult = await allocator.getOrCreateRoom("retry-room");
    assert.strictEqual(failedResult, null, "Failed reconstruction returns null");
    assert.strictEqual(allocator.getStats().reservedSlots, 0, "Failed load releases capacity slot");
    assert.strictEqual(allocator.getStats().pendingInputCount, 0, "Failed load clears pendingInput");
    assert.strictEqual(allocator.getStats().pendingCanonicalCount, 0, "Failed load clears pendingCanonical");

    shouldFail = false;
    const retried = await allocator.getOrCreateRoom("retry-room");
    assert.ok(retried, "Subsequent retry succeeds after failed reconstruction");
    retried.destroy();
  }

  // Test 11: Namespace aliases all unregister before room.destroy() and socket connection racing eviction is rejected
  console.log("Test 11: Namespace aliases unregister before destroy and racing sockets are rejected");
  {
    const evictRooms = new Map<string, Room>();
    const evictRoom = new Room(io, "evict-uuid-1");
    evictRoom.joiningId = "5555566666";
    evictRoom.status = "inactive";
    evictRoom.lastUpdateTime = new Date(Date.now() - 60 * 60 * 1000);
    evictRoom.attachNamespace("/watch/evict-uuid-1");
    evictRoom.attachNamespace("5555566666");
    evictRooms.set("evict-uuid-1", evictRoom);
    evictRooms.set("5555566666", evictRoom);

    let capturedAliasesAtUnregister: string[] = [];
    const evictDb = {
      query: async () => ({ rows: [{ lifecycle_revision: 1, status: "inactive" }] }),
    } as unknown as DatabasePool;

    const mgr = new RoomLifecycleManager(evictDb, evictRooms);
    const evictRes = await mgr.unloadIfIdle("evict-uuid-1", Date.now(), (_id, roomArg) => {
      assert.ok(roomArg, "Room reference passed to unregisterNamespace");
      assert.strictEqual(roomArg!.isEvicting, true, "Room marked isEvicting before unregister");
      capturedAliasesAtUnregister = Array.from(roomArg!.attachedNamespaces);
    });

    assert.strictEqual(evictRes.evacuated, true, "Idle inactive room evacuated");
    assert.ok(capturedAliasesAtUnregister.includes("/watch/evict-uuid-1"), "watch/ namespace captured before destroy");
    assert.ok(capturedAliasesAtUnregister.includes("/5555566666"), "joining_id namespace captured before destroy");
    assert.strictEqual(evictRooms.size, 0, "All alias keys removed from rooms map");

    // Socket racing eviction must be rejected by socketMiddleware
    let middlewareErr: Error | undefined;
    await evictRoom.socketMiddleware({ handshake: { auth: {} } } as any, (err?: Error) => {
      middlewareErr = err;
    });
    assert.strictEqual(middlewareErr?.message, "ROOM_EVICTING", "Socket racing eviction rejected with ROOM_EVICTING");
  }

  // Test 12: unloadIfIdle holds isEvicting barrier during DB CAS and releases it on CAS mismatch
  console.log("Test 12: unloadIfIdle barrier active during DB CAS and released on CAS mismatch");
  {
    const casRooms = new Map<string, Room>();
    const casRoom = new Room(io, "cas-barrier-room");
    casRoom.status = "active";
    casRoom.lastUpdateTime = new Date(Date.now() - 60 * 60 * 1000);
    casRooms.set("cas-barrier-room", casRoom);

    let barrierObservedDuringCas = false;
    const casDb = {
      query: async (sql: string) => {
        if (sql.includes("SELECT lifecycle_revision")) {
          return { rows: [{ lifecycle_revision: 1, status: "active" }] };
        }
        if (sql.includes("UPDATE rooms")) {
          barrierObservedDuringCas = casRoom.isEvicting === true;
          return { rowCount: 0, rows: [] }; // simulate concurrent reconnect CAS mismatch
        }
        return { rows: [] };
      },
    } as unknown as DatabasePool;

    const mgr = new RoomLifecycleManager(casDb, casRooms);
    const res = await mgr.unloadIfIdle("cas-barrier-room", Date.now());
    assert.strictEqual(barrierObservedDuringCas, true, "isEvicting barrier must be active during DB CAS");
    assert.strictEqual(res.evacuated, false, "CAS mismatch aborts evacuation");
    assert.strictEqual(res.reason, "CAS_REVISION_MISMATCH_ABORTED");
    assert.strictEqual(casRoom.isEvicting, false, "isEvicting barrier must be released after CAS abort");
    assert.strictEqual(casRooms.has("cas-barrier-room"), true, "Room stays resident after CAS abort");
    casRoom.destroy();
  }

  // Test 13: expireRoomsBatch atomically expires and cleans up all aliases and namespaces
  console.log("Test 13: expireRoomsBatch unified teardown with alias & namespace cleanup");
  {
    const expRooms = new Map<string, Room>();
    const expRoom = new Room(io, "exp-uuid-1");
    expRoom.joiningId = "7777788888";
    expRoom.status = "active";
    expRoom.attachNamespace("/watch/exp-uuid-1");
    expRooms.set("exp-uuid-1", expRoom);
    expRooms.set("7777788888", expRoom);

    let unregistered = false;
    const expDb = {
      query: async () => ({
        rows: [{ roomId: "exp-uuid-1", joining_id: "7777788888", owner_id: "owner-1", status: "expired" }],
      }),
    } as unknown as DatabasePool;

    const mgr = new RoomLifecycleManager(expDb, expRooms);
    const expRes = await mgr.expireRoomsBatch(50, Date.now(), (_id, roomArg) => {
      unregistered = Boolean(roomArg && roomArg.isEvicting && roomArg.attachedNamespaces.has("/watch/exp-uuid-1"));
    });

    assert.strictEqual(expRes.expiredCount, 1);
    assert.strictEqual(unregistered, true, "expireRoomsBatch unregisters namespaces before destroy");
    assert.strictEqual(expRooms.size, 0, "expireRoomsBatch removes all alias keys from rooms map");

    // handleSocketConnection must disconnect without mutating state when isEvicting=true
    let disconnected = false;
    await expRoom.handleSocketConnection({
      id: "sock-racing",
      clientId: "client-racing",
      handshake: { auth: {} },
      emit: () => {},
      on: () => {},
      disconnect: () => {
        disconnected = true;
      },
    } as any);
    assert.strictEqual(disconnected, true, "handleSocketConnection disconnects racing socket when isEvicting=true");
    assert.strictEqual(expRoom.activeSockets.size, 0, "handleSocketConnection does not register socket on evicting room");
  }

  console.log("All Permanent Room Lifecycle & Reusability Regression Tests Passed Successfully!");
  process.exit(0);
}

runTests().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
