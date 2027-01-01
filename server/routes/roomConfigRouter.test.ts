import { strict as assert } from "node:assert";
import express from "express";
import http from "node:http";
import type { Server } from "socket.io";
import type { Pool } from "pg";
import { Room } from "../room.ts";
import { createRoomConfigRouter } from "./roomConfigRouter.ts";
import config from "../config.ts";
// These legacy contract fixtures send Authorization: Bearer tokens.
(config as { AUTH_ENGINE: string }).AUTH_ENGINE = "supabase";

async function runRoomConfigRouterTests() {
  console.log("================================================================");
  console.log("STARTING ROOM CONFIG ROUTER TEST SUITE");
  console.log("================================================================\n");

  let passed = 0;
  let failed = 0;

  function test(desc: string, condition: boolean) {
    if (condition) {
      console.log(`  PASS [${desc}]`);
      passed++;
    } else {
      console.error(`  FAIL [${desc}]`);
      failed++;
    }
  }

  // --- Mock State & Test Helpers ---
  const rooms = new Map<string, Room>();

  // Mock Socket.IO Server
  const mockIo = {
    of: (_nspName: string) => ({
      emit: () => {},
      use: () => {},
      on: () => {},
    }),
  } as unknown as Server;

  // Mock DB query & client handler
  type QueryHandler = (queryText: string, values?: any[]) => Promise<any>;
  let customQueryHandler: QueryHandler | null = null;
  let customClientQueryHandler: QueryHandler | null = null;

  const mockPostgres = {
    query: async (queryText: string, values?: any[]) => {
      if (customQueryHandler) {
        return customQueryHandler(queryText, values);
      }
      return { rows: [], rowCount: 0 };
    },
    connect: async () => ({
      query: async (queryText: string, values?: any[]) => {
        if (customClientQueryHandler) {
          return customClientQueryHandler(queryText, values);
        }
        return { rows: [], rowCount: 0 };
      },
      release: () => {},
    }),
  } as unknown as Pool;

  let mockDbAvailable = true;
  let redisCounterCalls: Record<string, number> = {};
  const mockRedisCount = (prefix: string) => {
    redisCounterCalls[prefix] = (redisCounterCalls[prefix] || 0) + 1;
  };

  // Mock Auth overrides
  const mockValidateUserToken = async (_session: string, token: string) => {
    if (token === "token-unverified") {
      return "EMAIL_NOT_VERIFIED";
    }
    if (token === "token-invalid") {
      return null;
    }
    if (token === "token-alice") {
      return { uid: "uid-alice", email: "alice@test.com" };
    }
    if (token === "token-bob") {
      return { uid: "uid-bob", email: "bob@test.com" };
    }
    return null;
  };

  // Set up Express Test App
  const app = express();
  app.use(express.json());

  app.use(
    (req, res, next) => {
      const activePostgres = mockDbAvailable ? mockPostgres : null;
      const router = createRoomConfigRouter({
        rooms,
        io: mockIo,
        postgres: activePostgres,
        redisCountFn: mockRedisCount,
        validateUserTokenFn: mockValidateUserToken as any,
        makeRoomNameFn: () => "test-room-name",
      });
      router(req, res, next);
    }
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function makeRequest(
    method: "GET" | "POST",
    path: string,
    body?: any,
    headers?: Record<string, string>
  ) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    let json: any = null;
    let text = "";
    try {
      text = await res.text();
      json = JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: res.status, json, text };
  }

  try {
    // =========================================================================
    // 1. GET /roomEntitlements
    // =========================================================================
    console.log("--- Testing GET /roomEntitlements ---");

    const noAuthEnt = await makeRequest("GET", "/roomEntitlements");
    test("GET /roomEntitlements: 401 on missing token", noAuthEnt.status === 401);

    const unverifiedEnt = await makeRequest("GET", "/roomEntitlements", undefined, {
      Authorization: "Bearer token-unverified",
    });
    test("GET /roomEntitlements: 403 on unverified email", unverifiedEnt.status === 403);

    const invalidEnt = await makeRequest("GET", "/roomEntitlements", undefined, {
      Authorization: "Bearer token-invalid",
    });
    test("GET /roomEntitlements: 401 on invalid token", invalidEnt.status === 401);

    mockDbAvailable = false;
    const dbDownEnt = await makeRequest("GET", "/roomEntitlements", undefined, {
      Authorization: "Bearer token-alice",
    });
    test("GET /roomEntitlements: 503 on database unavailable", dbDownEnt.status === 503);
    mockDbAvailable = true;

    // Account not provisioned (0 rows returned)
    customQueryHandler = async () => ({ rows: [] });
    const notFoundEnt = await makeRequest("GET", "/roomEntitlements", undefined, {
      Authorization: "Bearer token-alice",
    });
    test("GET /roomEntitlements: 404 when account not provisioned",
      notFoundEnt.status === 404 && notFoundEnt.json?.error?.code === "ACCOUNT_ENTITLEMENT_NOT_FOUND");

    // Success response with numbers narrowed
    customQueryHandler = async () => ({
      rows: [
        {
          planId: "free",
          planDisplayName: "Free Tier",
          enabled: true,
          maxTotalRooms: "5",
          maxWatchRooms: "3",
          maxPermanentRooms: "2",
          maxParticipantCapacity: "10",
          maxRoomDurationHours: "3",
          hasOverrides: false,
          usageTotalRooms: "1",
          usageWatchRooms: "1",
          usagePermanentRooms: "0",
        },
      ],
    });
    const successEnt = await makeRequest("GET", "/roomEntitlements", undefined, {
      Authorization: "Bearer token-alice",
    });
    test("GET /roomEntitlements: 200 with properly narrowed numbers",
      successEnt.status === 200 &&
      successEnt.json?.planId === "free" &&
      typeof successEnt.json?.maxTotalRooms === "number" &&
      successEnt.json?.maxTotalRooms === 5 &&
      successEnt.json?.maxParticipantCapacity === 10);

    // =========================================================================
    // 2. POST /checkPasscodeAvailability
    // =========================================================================
    console.log("\n--- Testing POST /checkPasscodeAvailability ---");

    const badPasscode = await makeRequest("POST", "/checkPasscodeAvailability", { passcode: "short" });
    test("POST /checkPasscodeAvailability: 400 when passcode is not 8 chars", badPasscode.status === 400);

    mockDbAvailable = false;
    const dbDownAvail = await makeRequest("POST", "/checkPasscodeAvailability", { passcode: "12345678" });
    test("POST /checkPasscodeAvailability: fallback available: true when db unavailable",
      dbDownAvail.status === 200 && dbDownAvail.json?.available === true);
    mockDbAvailable = true;

    // Fingerprint available (no existing room)
    customQueryHandler = async () => ({ rows: [] });
    const availRes = await makeRequest("POST", "/checkPasscodeAvailability", { passcode: "12345678" });
    test("POST /checkPasscodeAvailability: 200 available: true when unused",
      availRes.status === 200 && availRes.json?.available === true);

    // Global passcode uniqueness removed: valid 8-char passcode is always available
    customQueryHandler = async () => ({ rows: [{ roomId: "existing-r1" }] });
    const takenRes = await makeRequest("POST", "/checkPasscodeAvailability", { passcode: "12345678" });
    test("POST /checkPasscodeAvailability: 200 available: true even if another room uses same passcode",
      takenRes.status === 200 && takenRes.json?.available === true);

    // =========================================================================
    // 3. POST /createRoom
    // =========================================================================
    console.log("\n--- Testing POST /createRoom ---");

    const noAuthCreate = await makeRequest("POST", "/createRoom", { roomTitle: "Test", passcode: "12345678" });
    test("POST /createRoom: 401 on missing token", noAuthCreate.status === 401);

    const unverifiedCreate = await makeRequest("POST", "/createRoom", { roomTitle: "Test", passcode: "12345678" }, {
      Authorization: "Bearer token-unverified",
    });
    test("POST /createRoom: 403 on unverified email", unverifiedCreate.status === 403);

    const emptyTitleCreate = await makeRequest("POST", "/createRoom", { roomTitle: "   ", passcode: "12345678" }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /createRoom: 400 on empty roomTitle", emptyTitleCreate.status === 400);

    const longTitleCreate = await makeRequest("POST", "/createRoom", { roomTitle: "A".repeat(51), passcode: "12345678" }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /createRoom: 400 on roomTitle > 50 chars", longTitleCreate.status === 400);

    const shortPassCreate = await makeRequest("POST", "/createRoom", { roomTitle: "Valid Title", passcode: "123" }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /createRoom: 400 on passcode != 8 chars", shortPassCreate.status === 400);

    // Account entitlement not found
    customQueryHandler = async (sql) => {
      if (sql.includes("resolve_account_entitlement")) {
        return { rows: [] };
      }
      return { rows: [] };
    };
    const noEntCreate = await makeRequest("POST", "/createRoom", { roomTitle: "Valid Title", passcode: "12345678" }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /createRoom: 403 when resolve_account_entitlement returns empty", noEntCreate.status === 403);

    // Capacity exceeds plan ceiling
    customQueryHandler = async (sql) => {
      if (sql.includes("resolve_account_entitlement")) {
        return { rows: [{ max_participant_capacity: 10, max_room_duration_hours: 3 }] };
      }
      return { rows: [] };
    };
    const capExceededCreate = await makeRequest("POST", "/createRoom", {
      roomTitle: "Valid Title",
      passcode: "12345678",
      maxParticipants: 15,
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /createRoom: 400 when maxParticipants exceeds plan capacity ceiling", capExceededCreate.status === 400);

    // Open vs Protected accessPolicy contract tests
    const invalidPolicyCreate = await makeRequest("POST", "/createRoom", {
      roomTitle: "Invalid Policy Room",
      accessPolicy: "invite_only",
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /createRoom: 400 on invalid accessPolicy", invalidPolicyCreate.status === 400);

    const conflictingOpenCreate = await makeRequest("POST", "/createRoom", {
      roomTitle: "Conflicting Open Room",
      accessPolicy: "open",
      passcode: "12345678",
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /createRoom: 400 when accessPolicy='open' includes non-empty passcode", conflictingOpenCreate.status === 400);

    const missingPassProtectedCreate = await makeRequest("POST", "/createRoom", {
      roomTitle: "Protected Missing Passcode",
      accessPolicy: "passcode",
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /createRoom: 400 when accessPolicy='passcode' omits passcode", missingPassProtectedCreate.status === 400);

    let capturedOpenRpcParams: any[] = [];
    customQueryHandler = async (sql, params) => {
      if (sql.includes("resolve_account_entitlement")) {
        return { rows: [{ max_participant_capacity: 10, max_room_duration_hours: 3 }] };
      }
      if (sql.includes("create_room_authoritative")) {
        capturedOpenRpcParams = params || [];
        return { rows: [{ result: { roomId: "open-room-1", joiningId: "1234567890", accessPolicy: "open" } }] };
      }
      return { rows: [] };
    };
    const openCreate = await makeRequest("POST", "/createRoom", {
      roomTitle: "Open Watch Party",
      accessPolicy: "open",
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /createRoom: 200 creating Open room without passcode",
      openCreate.status === 200 &&
      openCreate.json?.accessPolicy === "open" &&
      capturedOpenRpcParams[5] === null &&
      capturedOpenRpcParams[6] === null &&
      capturedOpenRpcParams[7] === null &&
      capturedOpenRpcParams[14] === "open");

    // Passcodes are credentials, not unique identifiers: creating with an existing passcode succeeds
    customQueryHandler = async (sql) => {
      if (sql.includes("resolve_account_entitlement")) {
        return { rows: [{ max_participant_capacity: 10, max_room_duration_hours: 3 }] };
      }
      if (sql.includes("create_room_authoritative")) {
        return { rows: [{ result: { roomId: "dup-pass-room", joiningId: "9876543210", accessPolicy: "passcode" } }] };
      }
      return { rows: [] };
    };
    const dupPassCreate = await makeRequest("POST", "/createRoom", {
      roomTitle: "Shared Passcode Room",
      accessPolicy: "passcode",
      passcode: "12345678",
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /createRoom: 200 when another room already uses the same passcode", dupPassCreate.status === 200);

    // RPC Error mapping tests (TOTAL_ROOM_LIMIT_EXCEEDED, PERMANENT_ROOM_LIMIT_EXCEEDED, etc.)
    customQueryHandler = async (sql) => {
      if (sql.includes("resolve_account_entitlement")) {
        return { rows: [{ max_participant_capacity: 10, max_room_duration_hours: 3 }] };
      }
      if (sql.includes("passcode_fingerprint = $1")) {
        return { rows: [] };
      }
      if (sql.includes("create_room_authoritative")) {
        throw new Error("TOTAL_ROOM_LIMIT_EXCEEDED");
      }
      return { rows: [] };
    };
    const quotaExceededCreate = await makeRequest("POST", "/createRoom", {
      roomTitle: "Valid Title",
      passcode: "12345678",
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /createRoom: 409 when create_room_authoritative throws TOTAL_ROOM_LIMIT_EXCEEDED",
      quotaExceededCreate.status === 409 && quotaExceededCreate.json?.error?.code === "TOTAL_ROOM_LIMIT_EXCEEDED");

    // Success Path & Memory Room Construction
    customQueryHandler = async (sql) => {
      if (sql.includes("resolve_account_entitlement")) {
        return { rows: [{ max_participant_capacity: 25, max_room_duration_hours: 3 }] };
      }
      if (sql.includes("passcode_fingerprint = $1")) {
        return { rows: [] };
      }
      if (sql.includes("create_room_authoritative")) {
        return { rows: [{ result: "test-room-name" }] };
      }
      return { rows: [] };
    };
    const successCreate = await makeRequest("POST", "/createRoom", {
      roomTitle: "Grand Cinema",
      passcode: "87654321",
      isPermanent: true,
      maxParticipants: 20,
      isChatDisabled: true,
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /createRoom: 200 with name and correctly initializes in-memory Room",
      successCreate.status === 200 &&
      successCreate.json?.name === "test-room-name" &&
      rooms.has("test-room-name") === true);

    const createdMemRoom = rooms.get("test-room-name");
    test("POST /createRoom: in-memory Room has correct properties set",
      createdMemRoom?.owner_id === "uid-alice" &&
      createdMemRoom?.isPermanent === true &&
      createdMemRoom?.maxParticipants === 20 &&
      createdMemRoom?.isChatDisabled === true &&
      createdMemRoom?.status === "inactive");

    // Free (max 4 people, max 4 hours, customizable) vs Premium (max 25 people, max 24 hours)
    customQueryHandler = async (sql) => {
      if (sql.includes("resolve_account_entitlement")) {
        return { rows: [{ plan_id: "free", has_overrides: false, max_participant_capacity: 4, max_room_duration_hours: 4 }] };
      }
      if (sql.includes("passcode_fingerprint = $1")) {
        return { rows: [] };
      }
      if (sql.includes("create_room_authoritative")) {
        return { rows: [{ result: "free-room-name" }] };
      }
      return { rows: [] };
    };

    const freeOverCap = await makeRequest("POST", "/createRoom", {
      roomTitle: "Free Over Cap",
      passcode: "free1111",
      maxParticipants: 5,
      durationHours: 4,
    }, { Authorization: "Bearer token-alice" });
    test("POST /createRoom: 400 when free user exceeds max 4 participants",
      freeOverCap.status === 400);

    const freeOverDuration = await makeRequest("POST", "/createRoom", {
      roomTitle: "Free Over Dur",
      passcode: "free2222",
      maxParticipants: 4,
      durationHours: 5,
    }, { Authorization: "Bearer token-alice" });
    test("POST /createRoom: 400 when free user exceeds max 4 hours duration",
      freeOverDuration.status === 400);

    const freeValidCustom = await makeRequest("POST", "/createRoom", {
      roomTitle: "Free Custom Room",
      passcode: "free3333",
      maxParticipants: 3,
      durationHours: 2,
    }, { Authorization: "Bearer token-alice" });
    test("POST /createRoom: 200 when free user customizes capacity (3) and duration (2h) within 4/4 limits",
      freeValidCustom.status === 200 && freeValidCustom.json?.name === "test-room-name");

    customQueryHandler = async (sql) => {
      if (sql.includes("resolve_account_entitlement")) {
        return { rows: [{ plan_id: "premium", has_overrides: false, max_participant_capacity: 25, max_room_duration_hours: 24 }] };
      }
      if (sql.includes("passcode_fingerprint = $1")) {
        return { rows: [] };
      }
      if (sql.includes("create_room_authoritative")) {
        return { rows: [{ result: "prem-room-name" }] };
      }
      return { rows: [] };
    };

    const premDurationExceeded = await makeRequest("POST", "/createRoom", {
      roomTitle: "Prem Over Dur",
      passcode: "prem1111",
      maxParticipants: 20,
      durationHours: 25,
    }, { Authorization: "Bearer token-alice" });
    test("POST /createRoom: 400 when premium durationHours exceeds ceiling",
      premDurationExceeded.status === 400);

    const premValidCustom = await makeRequest("POST", "/createRoom", {
      roomTitle: "Prem Custom Room",
      passcode: "prem2222",
      maxParticipants: 20,
      durationHours: 16,
    }, { Authorization: "Bearer token-alice" });
    test("POST /createRoom: 200 when premium user customizes capacity and duration within limits",
      premValidCustom.status === 200 && premValidCustom.json?.name === "test-room-name");

    // Forged client plan fields must be ignored; malformed duration rejected; RPC policy errors mapped
    customQueryHandler = async (sql) => {
      if (sql.includes("resolve_account_entitlement")) {
        return { rows: [{ plan_id: "free", has_overrides: false, max_participant_capacity: 4, max_room_duration_hours: 4 }] };
      }
      return { rows: [] };
    };

    const forgedPlanCreate = await makeRequest("POST", "/createRoom", {
      roomTitle: "Forged Plan Room",
      passcode: "forged11",
      isPremium: true,
      planId: "premium",
      maxParticipants: 10,
      durationHours: 12,
    }, { Authorization: "Bearer token-alice" });
    test("POST /createRoom: ignores forged isPremium/planId and rejects > free ceiling",
      forgedPlanCreate.status === 400);

    const forgedFreeDur = await makeRequest("POST", "/createRoom", {
      roomTitle: "Forged Plan Dur",
      passcode: "forged22",
      isPremium: true,
      planId: "premium",
      maxParticipants: 4,
      durationHours: 12,
    }, { Authorization: "Bearer token-alice" });
    test("POST /createRoom: ignores forged isPremium/planId and rejects duration > 4h",
      forgedFreeDur.status === 400);

    const boolDurationCreate = await makeRequest("POST", "/createRoom", {
      roomTitle: "Malformed Dur",
      passcode: "maldur11",
      maxParticipants: 4,
      durationHours: true,
    }, { Authorization: "Bearer token-alice" });
    test("POST /createRoom: 400 on boolean durationHours",
      boolDurationCreate.status === 400);

    const floatDurationCreate = await makeRequest("POST", "/createRoom", {
      roomTitle: "Float Dur",
      passcode: "maldur22",
      maxParticipants: 4,
      durationHours: 2.5,
    }, { Authorization: "Bearer token-alice" });
    test("POST /createRoom: 400 on fractional durationHours",
      floatDurationCreate.status === 400);

    customQueryHandler = async (sql) => {
      if (sql.includes("resolve_account_entitlement")) {
        return { rows: [{ plan_id: "premium", has_overrides: false, max_participant_capacity: 25, max_room_duration_hours: 24 }] };
      }
      if (sql.includes("passcode_fingerprint = $1")) {
        return { rows: [] };
      }
      if (sql.includes("create_room_authoritative")) {
        throw new Error("PREMIUM_CAPACITY_CUSTOMIZATION_REQUIRED");
      }
      return { rows: [] };
    };
    const rpcCapDenied = await makeRequest("POST", "/createRoom", {
      roomTitle: "RPC Policy",
      passcode: "rpcpol11",
      maxParticipants: 20,
      durationHours: 16,
    }, { Authorization: "Bearer token-alice" });
    test("POST /createRoom: maps RPC PREMIUM_CAPACITY_CUSTOMIZATION_REQUIRED to 403 PREMIUM_REQUIRED",
      rpcCapDenied.status === 403 && rpcCapDenied.json?.error?.code === "PREMIUM_REQUIRED");

    // =========================================================================
    // 4. POST /updateRoomCover
    // =========================================================================
    console.log("\n--- Testing POST /updateRoomCover ---");

    const noAuthCover = await makeRequest("POST", "/updateRoomCover", { roomId: "r1", coverPhoto: "img.jpg" });
    test("POST /updateRoomCover: 401 on missing token", noAuthCover.status === 401);

    const unverifiedCover = await makeRequest("POST", "/updateRoomCover", { roomId: "r1", coverPhoto: "img.jpg" }, {
      Authorization: "Bearer token-unverified",
    });
    test("POST /updateRoomCover: 403 on unverified email", unverifiedCover.status === 403 && unverifiedCover.json?.error?.code === "EMAIL_NOT_VERIFIED");

    const missingParamsCover = await makeRequest("POST", "/updateRoomCover", { roomId: "" }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /updateRoomCover: 400 on missing parameters", missingParamsCover.status === 400);

    // Room not owned by caller
    customQueryHandler = async (sql) => {
      if (sql.includes('SELECT status, "expiresAt", "isPermanent" FROM rooms')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [] };
    };
    const notOwnerCover = await makeRequest("POST", "/updateRoomCover", { roomId: "r1", coverPhoto: "img.jpg" }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /updateRoomCover: 403 when room not owned by caller", notOwnerCover.status === 403);

    // Room active in DB -> rejected
    customQueryHandler = async (sql) => {
      if (sql.includes('SELECT status, "expiresAt", "isPermanent" FROM rooms')) {
        return { rows: [{ status: "active", expiresAt: new Date(Date.now() + 3600000).toISOString(), isPermanent: true }], rowCount: 1 };
      }
      return { rows: [] };
    };
    const activeCover = await makeRequest("POST", "/updateRoomCover", { roomId: "r1", coverPhoto: "img.jpg" }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /updateRoomCover: 403 when room is active", activeCover.status === 403);

    // Success Case (inactive room)
    customQueryHandler = async (sql) => {
      if (sql.includes('SELECT status, "expiresAt", "isPermanent" FROM rooms')) {
        return { rows: [{ status: "inactive", expiresAt: null, isPermanent: true }], rowCount: 1 };
      }
      if (sql.includes("update_room_metadata_authoritative")) {
        return { rows: [{ result: true }], rowCount: 1 };
      }
      return { rows: [] };
    };
    const successCover = await makeRequest("POST", "/updateRoomCover", { roomId: "r1", coverPhoto: "img.jpg" }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /updateRoomCover: 200 on successful cover update",
      successCover.status === 200 && successCover.json?.success === true);

    // =========================================================================
    // 5. POST /updateRoomSettings
    // =========================================================================
    console.log("\n--- Testing POST /updateRoomSettings ---");

    const noAuthSettings = await makeRequest("POST", "/updateRoomSettings", { roomId: "r1" });
    test("POST /updateRoomSettings: 401 on missing token", noAuthSettings.status === 401);

    const unverifiedSettings = await makeRequest("POST", "/updateRoomSettings", { roomId: "r1", roomTitle: "Test", isPermanent: false, isChatDisabled: false }, {
      Authorization: "Bearer token-unverified",
    });
    test("POST /updateRoomSettings: 403 on unverified email", unverifiedSettings.status === 403 && unverifiedSettings.json?.error?.code === "EMAIL_NOT_VERIFIED");

    const badPayloadSettings = await makeRequest("POST", "/updateRoomSettings", {
      roomId: "r1",
      roomTitle: 123, // invalid type
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /updateRoomSettings: 400 on invalid payload", badPayloadSettings.status === 400);

    const badPasscodeSettings = await makeRequest("POST", "/updateRoomSettings", {
      roomId: "r1",
      roomTitle: "New Title",
      isPermanent: true,
      isChatDisabled: false,
      password: "short",
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /updateRoomSettings: 400 when password is not 8 chars", badPasscodeSettings.status === 400);

    // Transaction & Row Lock: Not owner
    customClientQueryHandler = async (sql) => {
      if (sql.includes("SELECT status, \"expiresAt\", \"isSubRoom\", \"isPermanent\" FROM rooms WHERE \"roomId\" = $1 AND owner_id = $2 FOR UPDATE")) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    };
    const notOwnerSettings = await makeRequest("POST", "/updateRoomSettings", {
      roomId: "r1",
      roomTitle: "New Title",
      isPermanent: true,
      isChatDisabled: false,
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /updateRoomSettings: 403 when row lock fails / room not owned by caller", notOwnerSettings.status === 403);

    // Conflicting accessPolicy='open' with non-empty password -> 400
    const conflictSettings = await makeRequest("POST", "/updateRoomSettings", {
      roomId: "r1",
      roomTitle: "New Title",
      isPermanent: true,
      isChatDisabled: false,
      accessPolicy: "open",
      password: "87654321",
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /updateRoomSettings: 400 when accessPolicy='open' has non-empty password", conflictSettings.status === 400);

    // Switching Open room -> Protected without providing passcode -> 400
    customClientQueryHandler = async (sql) => {
      if (sql.includes("FOR UPDATE")) {
        return { rows: [{ status: "inactive", expiresAt: null, isPermanent: true, access_policy: "open", passcode: null }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };
    const openToProtectedNoPass = await makeRequest("POST", "/updateRoomSettings", {
      roomId: "r1",
      roomTitle: "New Title",
      isPermanent: true,
      isChatDisabled: false,
      accessPolicy: "passcode",
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /updateRoomSettings: 400 when switching Open room to Protected without password", openToProtectedNoPass.status === 400);

    // Room active in memory -> rejected
    const activeMemRoom = new Room(mockIo, "active-r1");
    activeMemRoom.status = "active";
    rooms.set("active-r1", activeMemRoom);
    customClientQueryHandler = async (sql) => {
      if (sql.includes("FOR UPDATE")) {
        return { rows: [{ status: "inactive", expiresAt: null, isPermanent: true }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };
    const activeMemSettings = await makeRequest("POST", "/updateRoomSettings", {
      roomId: "active-r1",
      roomTitle: "New Title",
      isPermanent: true,
      isChatDisabled: false,
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /updateRoomSettings: 403 when memory room is active", activeMemSettings.status === 403);

    // Successful update with permanence changed RPC and metadata RPC
    let permanenceRpcCalled = false;
    let metadataRpcCalled = false;
    customClientQueryHandler = async (sql) => {
      if (sql.includes("FOR UPDATE")) {
        return { rows: [{ status: "inactive", expiresAt: null, isPermanent: false }], rowCount: 1 };
      }
      if (sql.includes("set_room_permanence_authoritative")) {
        permanenceRpcCalled = true;
        return { rows: [{ result: true }], rowCount: 1 };
      }
      if (sql.includes("update_room_metadata_authoritative")) {
        metadataRpcCalled = true;
        return { rows: [{ result: true }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };
    const successSettings = await makeRequest("POST", "/updateRoomSettings", {
      roomId: "r1",
      roomTitle: "Updated Title",
      roomDescription: "Updated Description",
      isPermanent: true, // changed from false to true
      isChatDisabled: true,
      removePassword: true,
    }, {
      Authorization: "Bearer token-alice",
    });
    test("POST /updateRoomSettings: 200 with success: true",
      successSettings.status === 200 && successSettings.json?.success === true);
    test("POST /updateRoomSettings: invokes set_room_permanence_authoritative when permanence changes",
      permanenceRpcCalled);
    test("POST /updateRoomSettings: invokes update_room_metadata_authoritative",
      metadataRpcCalled);

  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log("\n================================================================");
  console.log(`ROOM CONFIG ROUTER TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log("================================================================\n");

  if (failed > 0) {
    process.exit(1);
  }
}

runRoomConfigRouterTests()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error("Test execution aborted:", err);
    process.exit(1);
  });
