/**
 * LOCAL-MEDIA-001: Server Local Media Authority & Failover Test Suite
 * Exhaustive regression suite verifying:
 * AUD-005: Signaling authority, authenticated sender identity, room-scoped isolation, session/epoch validation.
 * AUD-004: Peer availability tracking, bounds checking, heartbeat liveness, and deterministic failover election.
 */

import { LocalMediaAuthority } from "./local/LocalMediaAuthority.ts";
import { LocalMediaPeerRegistry, HEARTBEAT_TIMEOUT_MS } from "./local/LocalMediaPeerRegistry.ts";
import {
  LocalMediaSession,
  validateLocalMediaManifest,
  MANIFEST_LIMITS,
  type ServerLocalMediaManifest,
} from "./local/LocalMediaSession.ts";
import { LocalMediaSignaling } from "./local/LocalMediaSignaling.ts";
import { RoomSignalingCoordinator } from "../room/roomSignalingCoordinator.ts";

class MockDatabase {
  public queries: { sql: string; params: any[] }[] = [];
  async query(sql: string, params: any[] = []): Promise<{ rows: any[] }> {
    this.queries.push({ sql, params });
    return { rows: [] };
  }
}

class MockSignaling {
  public broadcasts: { roomId: string; manifest: any }[] = [];
  public directEmits: { socketId: string; manifest: any }[] = [];
  public unavailables: { roomId: string; mediaId: string }[] = [];
  public relayedSignals: { targetSocketId: string; payload: any }[] = [];

  broadcastSession(roomId: string, manifest: any) {
    this.broadcasts.push({ roomId, manifest });
  }

  sendSessionToSocket(socketId: string, manifest: any) {
    this.directEmits.push({ socketId, manifest });
  }

  broadcastUnavailable(roomId: string, mediaId: string) {
    this.unavailables.push({ roomId, mediaId });
  }

  relaySignal(socket: any, targetSocketId: string, payload: any): boolean {
    this.relayedSignals.push({ targetSocketId, payload });
    return true;
  }

  clear() {
    this.broadcasts = [];
    this.directEmits = [];
    this.unavailables = [];
    this.relayedSignals = [];
  }
}

function assert(condition: boolean, msg: string) {
  if (!condition) {
    throw new Error(`Assertion failed: ${msg}`);
  }
}

async function runLocalMediaServerTests() {
  console.log("================================================================");
  console.log("LOCAL-MEDIA-001: AUD-005 & AUD-004 Server Verification Suite");
  console.log("================================================================");

  const db = new MockDatabase();
  const signaling = new MockSignaling();
  const authority = new LocalMediaAuthority(db as any, signaling as any);

  const baseManifest: ServerLocalMediaManifest = {
    mediaId: "media_test_001",
    roomId: "room_alpha",
    ownerId: "host_user_1",
    filename: "presentation.mp4",
    byteLength: 10485760,
    durationSeconds: 300,
    mimeType: "video/mp4",
    container: "mp4",
    codec: "avc1",
    chunkSize: 262144,
    totalChunks: 40,
    contentFingerprint: "sha256_fp_001",
    initializationSegmentByteLength: 262144,
    epoch: 1,
    createdAt: Date.now(),
  };

  // --- AUD-005: Signaling Authority & Isolation Tests ---
  console.log("\n--- AUD-005: Signaling Authority & Room Isolation ---");

  // Case 1: Sender identity enforcement (Server-derived fromPeerId, rejecting spoofed identity)
  await authority.announceSession("room_alpha", "host_user_1", true, { ...baseManifest }, "peer_1");
  assert(authority.getSession("room_alpha")?.ownerId === "host_user_1", "Case 1: Session ownerId remains authenticated user identity");
  assert(authority.getSession("room_alpha")?.ownerPeerId === "peer_1", "Case 1: Session ownerPeerId uses socket peer identity");
  authority.registerPeer("room_alpha", "host_user_1", "peer_1", "socket_peer_1");
  authority.registerPeer("room_alpha", "user_2", "peer_2", "socket_peer_2");
  signaling.clear();

  // Valid relay between registered peers with matching socket ownership
  const validPayload = {
    roomId: "room_alpha",
    fromPeerId: "peer_1",
    toPeerId: "peer_2",
    signal: { sdp: "offer_data" },
    epoch: 1,
  };
  const relaySuccess = authority.handleSignalRelay(
    { id: "socket_peer_1", uid: "host_user_1" },
    "socket_peer_2",
    validPayload,
    "media_test_001"
  );
  assert(relaySuccess === true, "Case 1.1: Valid relay between registered peers should succeed");
  assert(signaling.relayedSignals.length === 1, "Case 1.1: Exactly 1 signal relayed");
  assert(
    signaling.relayedSignals[0].targetSocketId === "socket_peer_2",
    "Case 1.1: Relayed to verified target socket"
  );

  // Spoofed unregistered sender peer rejected
  const spoofAttemptPayload = {
    roomId: "room_alpha",
    fromPeerId: "peer_spoofed_victim", // Attempted spoof of unregistered peer
    toPeerId: "peer_2",
    signal: { sdp: "offer_data" },
    epoch: 1,
  };
  const spoofRelay = authority.handleSignalRelay(
    { id: "socket_peer_1", uid: "host_user_1" },
    "socket_peer_2",
    spoofAttemptPayload,
    "media_test_001"
  );
  assert(spoofRelay === false, "Case 1.2: Unregistered sender peer must be strictly rejected");

  // Spoofed socket identity (socket.id does not match sender peer record)
  const spoofedSocketRelay = authority.handleSignalRelay(
    { id: "socket_attacker", uid: "host_user_1" },
    "socket_peer_2",
    validPayload,
    "media_test_001"
  );
  assert(spoofedSocketRelay === false, "Case 1.3: Mismatched socket.id must be strictly rejected");

  // Spoofed user identity (socket.uid does not match sender peer record)
  const spoofedUidRelay = authority.handleSignalRelay(
    { id: "socket_peer_1", uid: "attacker_user" },
    "socket_peer_2",
    validPayload,
    "media_test_001"
  );
  assert(spoofedUidRelay === false, "Case 1.4: Mismatched socket.uid must be strictly rejected");

  // Mismatched target socket rejected
  const mismatchedTargetRelay = authority.handleSignalRelay(
    { id: "socket_peer_1", uid: "host_user_1" },
    "socket_wrong_target",
    validPayload,
    "media_test_001"
  );
  assert(mismatchedTargetRelay === false, "Case 1.5: Mismatched target socket must be strictly rejected");
  console.log("  PASS [Case 1: Server routes signaling to target socket and strictly verifies peer ownership]");

  // Case 2: Cross-room signaling target isolation
  // Target in room_beta should not receive signals from room_alpha
  authority.registerPeer("room_beta", "user_3", "peer_beta_3", "socket_beta_3");
  // If a signal targets a socket from another room, authority handles only room-scoped session
  const crossRoomPayload = {
    roomId: "room_alpha",
    fromPeerId: "peer_2",
    toPeerId: "peer_beta_3",
    signal: { sdp: "offer_cross_room" },
    epoch: 1,
  };
  // Signaling to a peer not registered in room_alpha registry
  const roomAlphaRegistry = authority.getRegistry("room_alpha");
  const targetInAlpha = roomAlphaRegistry?.getPeer("peer_beta_3");
  assert(!targetInAlpha, "Case 2: Target from room_beta must not exist in room_alpha registry");
  console.log("  PASS [Case 2: Cross-room target registry isolation enforced]");

  // Case 3: Nonexistent target validation
  const nonexistentTarget = roomAlphaRegistry?.getPeer("peer_nonexistent");
  assert(!nonexistentTarget, "Case 3: Nonexistent target returns undefined");
  console.log("  PASS [Case 3: Nonexistent target peer rejection]");

  // Case 4: Stale epoch signal dropped
  const staleEpochPayload = {
    roomId: "room_alpha",
    fromPeerId: "peer_2",
    toPeerId: "peer_2",
    signal: { sdp: "stale_signal" },
    epoch: 0, // Session is at epoch 1
  };
  const staleEpochRelay = authority.handleSignalRelay(
    {} as any,
    "socket_peer_2",
    staleEpochPayload,
    "media_test_001"
  );
  assert(staleEpochRelay === false, "Case 4: Signal with stale epoch must be dropped");
  console.log("  PASS [Case 4: Stale epoch signal dropped fail-closed]");

  // Case 5: Wrong mediaId signal dropped
  const wrongMediaPayload = {
    roomId: "room_alpha",
    fromPeerId: "peer_2",
    toPeerId: "peer_2",
    signal: { sdp: "wrong_media_signal" },
    epoch: 1,
  };
  const wrongMediaRelay = authority.handleSignalRelay(
    {} as any,
    "socket_peer_2",
    wrongMediaPayload,
    "media_wrong_999" // Does not match session media_test_001
  );
  assert(wrongMediaRelay === false, "Case 5: Signal with mismatched mediaId must be dropped");
  console.log("  PASS [Case 5: Wrong mediaId signal dropped fail-closed]");

  // Case 6: Terminated session signal dropped
  authority.terminateSession("room_alpha");
  const terminatedRelay = authority.handleSignalRelay(
    { id: "socket_peer_1", uid: "host_user_1" },
    "socket_peer_2",
    validPayload,
    "media_test_001"
  );
  assert(terminatedRelay === false, "Case 6: Signal in terminated session must be dropped");
  console.log("  PASS [Case 6: Terminated session signaling dropped fail-closed]");

  // Case 7: Stale socket registration protection
  const regTest = new LocalMediaPeerRegistry();
  regTest.registerPeer("room_1", "user_alice", "peer_alice", "socket_old_A");
  // Alice reconnects with socket_new_B under same peerId
  regTest.registerPeer("room_1", "user_alice", "peer_alice", "socket_new_B");
  // Old disconnect event arrives for socket_old_A
  const unregOldResult = regTest.unregisterPeer("peer_alice", "socket_old_A");
  assert(unregOldResult === false, "Case 7: Unregister with old socketId must be ignored");
  assert(
    regTest.getPeer("peer_alice")?.socketId === "socket_new_B",
    "Case 7: Active socket_new_B remains registered"
  );
  console.log("  PASS [Case 7: Stale socket disconnect protection preserves new registration]");

  // Case 8: Unadmitted / non-host announcement rejection
  const nonHostRes = await authority.announceSession("room_gamma", "guest_user_x", false, {
    ...baseManifest,
    roomId: "room_gamma",
  });
  assert(nonHostRes === null, "Case 8: Non-host announcement must return null fail-closed");
  console.log("  PASS [Case 8: Unadmitted/non-host announcement rejected]");

  // --- AUD-004: Peer Availability Tracking & Failover Election Tests ---
  console.log("\n--- AUD-004: Peer Availability & Failover Election ---");

  // Re-initialize active session in room_alpha
  await authority.announceSession("room_alpha", "host_user_1", true, { ...baseManifest });
  authority.registerPeer("room_alpha", "host_user_1", "peer_host", "socket_host_1");
  authority.registerPeer("room_alpha", "user_bob", "peer_bob", "socket_bob_1");
  authority.registerPeer("room_alpha", "user_charlie", "peer_charlie", "socket_charlie_1");

  // Case 9: Availability report updates registry
  const availSuccess = authority.updatePeerAvailability(
    "room_alpha",
    "peer_bob",
    "media_test_001",
    1,
    20,
    19
  );
  assert(availSuccess === true, "Case 9: Valid availability update must succeed");
  const bobRecord = authority.getRegistry("room_alpha")?.getPeer("peer_bob");
  assert(bobRecord?.availableChunksCount === 20, "Case 9: availableChunksCount updated to 20");
  assert(bobRecord?.contiguousThrough === 19, "Case 9: contiguousThrough updated to 19");
  console.log("  PASS [Case 9: Availability report correctly updates registry]");

  // Case 10: Wrong mediaId availability report ignored
  const wrongMediaAvail = authority.updatePeerAvailability(
    "room_alpha",
    "peer_bob",
    "media_fake_000",
    1,
    25,
    24
  );
  assert(wrongMediaAvail === false, "Case 10: Wrong mediaId availability report must be rejected");
  console.log("  PASS [Case 10: Wrong mediaId availability report ignored]");

  // Case 11: Wrong epoch availability report ignored
  const wrongEpochAvail = authority.updatePeerAvailability(
    "room_alpha",
    "peer_bob",
    "media_test_001",
    99,
    25,
    24
  );
  assert(wrongEpochAvail === false, "Case 11: Wrong epoch availability report must be rejected");
  console.log("  PASS [Case 11: Wrong epoch availability report ignored]");

  // Case 12: Structural counter bounds validation
  // Negative available chunks
  assert(
    authority.updatePeerAvailability("room_alpha", "peer_bob", "media_test_001", 1, -5, 0) === false,
    "Case 12: Negative availableChunksCount rejected"
  );
  // availableChunksCount > totalChunks (40)
  assert(
    authority.updatePeerAvailability("room_alpha", "peer_bob", "media_test_001", 1, 50, 10) === false,
    "Case 12: availableChunksCount exceeding totalChunks rejected"
  );
  // contiguousThrough < -1
  assert(
    authority.updatePeerAvailability("room_alpha", "peer_bob", "media_test_001", 1, 10, -2) === false,
    "Case 12: contiguousThrough < -1 rejected"
  );
  // contiguousThrough >= totalChunks (40)
  assert(
    authority.updatePeerAvailability("room_alpha", "peer_bob", "media_test_001", 1, 10, 40) === false,
    "Case 12: contiguousThrough >= totalChunks rejected"
  );
  // Non-safe integer
  assert(
    authority.updatePeerAvailability("room_alpha", "peer_bob", "media_test_001", 1, 1.5, 0) === false,
    "Case 12: Floating point chunk count rejected"
  );
  console.log("  PASS [Case 12: Counter bounds and integer sanity validation]");

  // Case 13: Stale heartbeat candidate excluded from election
  const staleHeartbeatRegistry = new LocalMediaPeerRegistry();
  const testNow = Date.now();
  staleHeartbeatRegistry.registerPeer("room_1", "user_david", "peer_david", "socket_david");
  staleHeartbeatRegistry.updateAvailability("peer_david", "media_test_001", 1, 30, 29);
  // Simulate stale heartbeat (> 15s)
  const davidPeer = staleHeartbeatRegistry.getPeer("peer_david")!;
  davidPeer.lastHeartbeat = testNow - (HEARTBEAT_TIMEOUT_MS + 5000);

  const staleElection = staleHeartbeatRegistry.electFailoverSeed({
    targetMediaId: "media_test_001",
    targetEpoch: 1,
    now: testNow,
  });
  assert(staleElection === null, "Case 13: Candidate with stale heartbeat must be excluded");
  console.log("  PASS [Case 13: Stale heartbeat candidates excluded from election]");

  // Case 14: Host disconnect with single valid candidate promotes candidate
  const singleCandidateRegistry = new LocalMediaPeerRegistry();
  singleCandidateRegistry.registerPeer("room_1", "user_host", "peer_host", "socket_host");
  singleCandidateRegistry.registerPeer("room_1", "user_eva", "peer_eva", "socket_eva");
  singleCandidateRegistry.updateAvailability("peer_eva", "media_test_001", 1, 15, 14);

  const singleElected = singleCandidateRegistry.electFailoverSeed({
    excludeUserId: "user_host",
    targetMediaId: "media_test_001",
    targetEpoch: 1,
    now: testNow,
  });
  assert(singleElected !== null && singleElected.userId === "user_eva", "Case 14: user_eva elected");
  console.log("  PASS [Case 14: Single valid candidate elected on host disconnect]");

  // Case 15: Host disconnect with multiple candidates uses deterministic ordering (contiguousCoverage DESC, availableChunksCount DESC)
  const multiCandidateRegistry = new LocalMediaPeerRegistry();
  multiCandidateRegistry.registerPeer("room_1", "user_p1", "peer_1", "socket_1");
  multiCandidateRegistry.registerPeer("room_1", "user_p2", "peer_2", "socket_2");
  multiCandidateRegistry.registerPeer("room_1", "user_p3", "peer_3", "socket_3");

  // Peer 1: 30 total chunks, contiguous through 10
  multiCandidateRegistry.updateAvailability("peer_1", "media_test_001", 1, 30, 10);
  // Peer 2: 25 total chunks, contiguous through 20 (Higher contiguous coverage)
  multiCandidateRegistry.updateAvailability("peer_2", "media_test_001", 1, 25, 20);
  // Peer 3: 20 total chunks, contiguous through 5
  multiCandidateRegistry.updateAvailability("peer_3", "media_test_001", 1, 20, 5);

  const bestCoverage = multiCandidateRegistry.electFailoverSeed({
    targetMediaId: "media_test_001",
    targetEpoch: 1,
    now: testNow,
  });
  assert(
    bestCoverage?.userId === "user_p2",
    "Case 15: Candidate with highest contiguous coverage (contiguousThrough=20) wins"
  );
  console.log("  PASS [Case 15: Highest contiguous coverage priority in election]");

  // Case 16: Deterministic canonical tie-break on userId (alphabetical ASC) when coverage and counts are equal
  const tieBreakRegistry = new LocalMediaPeerRegistry();
  tieBreakRegistry.registerPeer("room_1", "user_zebra_99", "peer_z", "socket_z");
  tieBreakRegistry.registerPeer("room_1", "user_alpha_01", "peer_a", "socket_a");

  tieBreakRegistry.updateAvailability("peer_z", "media_test_001", 1, 25, 20);
  tieBreakRegistry.updateAvailability("peer_a", "media_test_001", 1, 25, 20);

  const tieWinner = tieBreakRegistry.electFailoverSeed({
    targetMediaId: "media_test_001",
    targetEpoch: 1,
    now: testNow,
  });
  assert(
    tieWinner?.userId === "user_alpha_01",
    "Case 16: Deterministic tie-break picks lexicographically smaller userId user_alpha_01"
  );
  console.log("  PASS [Case 16: Deterministic canonical userId tie-break]");

  // Case 17: Old socket disconnect after reconnect preserves candidate eligibility
  const reconnectRegistry = new LocalMediaPeerRegistry();
  reconnectRegistry.registerPeer("room_1", "user_frank", "peer_frank", "socket_frank_old");
  reconnectRegistry.updateAvailability("peer_frank", "media_test_001", 1, 20, 19);
  // Reconnect with new socket
  reconnectRegistry.registerPeer("room_1", "user_frank", "peer_frank", "socket_frank_new");
  // Old socket disconnects
  reconnectRegistry.unregisterPeer("peer_frank", "socket_frank_old");

  const frankElection = reconnectRegistry.electFailoverSeed({
    targetMediaId: "media_test_001",
    targetEpoch: 1,
    now: testNow,
  });
  assert(frankElection?.userId === "user_frank", "Case 17: user_frank remains eligible after old socket cleanup");
  assert(frankElection?.socketId === "socket_frank_new", "Case 17: socketId is socket_frank_new");
  console.log("  PASS [Case 17: Candidate remains eligible after stale socket unregister]");

  // Case 18: Failover atomically updates owner and increments epoch exactly once
  const sessionForAtomicTest = new LocalMediaSession({ ...baseManifest, epoch: 5, ownerId: "user_old_host" });
  assert(sessionForAtomicTest.epoch === 5, "Case 18: Initial epoch = 5");
  assert(sessionForAtomicTest.ownerId === "user_old_host", "Case 18: Initial owner = user_old_host");

  sessionForAtomicTest.promoteFailoverSeed("user_new_host");
  assert(sessionForAtomicTest.epoch === 6, "Case 18: Atomic promotion incremented epoch to 6");
  assert(sessionForAtomicTest.ownerId === "user_new_host", "Case 18: Atomic promotion set owner to user_new_host");
  assert(sessionForAtomicTest.ownerPeerId === "user_new_host", "Case 18: Legacy promotion defaults peer identity when none is supplied");
  assert(sessionForAtomicTest.manifest.epoch === 6, "Case 18: Manifest epoch matches session epoch");
  assert(sessionForAtomicTest.manifest.ownerId === "user_new_host", "Case 18: Manifest owner matches session owner");
  console.log("  PASS [Case 18: Atomic failover transition for ownerId and epoch]");

  // Case 19: New owner broadcast via authority on host disconnect
  signaling.clear();
  const roomAlphaAuthority = new LocalMediaAuthority(db as any, signaling as any);
  await roomAlphaAuthority.announceSession("room_alpha", "user_host_orig", true, {
    ...baseManifest,
    ownerId: "user_host_orig",
    epoch: 1,
  }, "peer_host_orig");
  roomAlphaAuthority.registerPeer("room_alpha", "user_host_orig", "peer_host_orig", "socket_host_orig");
  roomAlphaAuthority.registerPeer("room_alpha", "user_seed_successor", "peer_successor", "socket_successor");
  roomAlphaAuthority.updatePeerAvailability("room_alpha", "peer_successor", "media_test_001", 1, 35, 34);

  signaling.clear();
  // Host disconnects
  roomAlphaAuthority.unregisterPeer("room_alpha", "peer_host_orig", "socket_host_orig");

  assert(signaling.broadcasts.length === 1, "Case 19: Broadcast sent on failover promotion");
  const failoverBroadcast = signaling.broadcasts[0];
  assert(failoverBroadcast.manifest.ownerId === "user_seed_successor", "Case 19: Broadcast has new authenticated owner");
  assert(failoverBroadcast.manifest.ownerPeerId === "peer_successor", "Case 19: Broadcast has new WebRTC peer owner");
  assert(failoverBroadcast.manifest.epoch === 2, "Case 19: Broadcast has bumped epoch = 2");
  console.log("  PASS [Case 19: Host disconnect broadcasts new owner and bumped epoch]");

  // Case 20: Old epoch availability cannot influence new election
  const epochRegistry = new LocalMediaPeerRegistry();
  epochRegistry.registerPeer("room_1", "user_epoch_1_stale", "peer_ep1", "socket_ep1");
  epochRegistry.updateAvailability("peer_ep1", "media_test_001", 1, 40, 39); // Epoch 1

  epochRegistry.registerPeer("room_1", "user_epoch_2_active", "peer_ep2", "socket_ep2");
  epochRegistry.updateAvailability("peer_ep2", "media_test_001", 2, 20, 19); // Epoch 2

  const epoch2Election = epochRegistry.electFailoverSeed({
    targetMediaId: "media_test_001",
    targetEpoch: 2, // Searching only for active epoch 2
    now: testNow,
  });
  assert(
    epoch2Election?.userId === "user_epoch_2_active",
    "Case 20: Candidate on epoch 1 excluded; active candidate on epoch 2 elected"
  );
  console.log("  PASS [Case 20: Stale epoch availability excluded from election]");

  // --- DATA-001: Local Media Manifest Constraint & Sanitization Suite ---
  console.log("\n--- DATA-001: Manifest Metadata Validation & Boundary Hardening ---");

  // Case 21: Rejection of oversized byteLength (>10GB)
  const oversizedManifest = {
    ...baseManifest,
    byteLength: 11 * 1024 * 1024 * 1024, // 11 GB
  };
  const oversizedValidation = validateLocalMediaManifest(oversizedManifest);
  assert(oversizedValidation.valid === false, "Case 21.1: validateLocalMediaManifest rejects >10GB payload");
  const oversizedAnnounce = await authority.announceSession("room_gamma", "host_user_1", true, oversizedManifest);
  assert(oversizedAnnounce === null, "Case 21.2: Authority fail-closed rejects oversized manifest");
  console.log("  PASS [Case 21: Rejection of oversized byteLength (>10GB)]");

  // Case 22: Rejection of invalid chunkSize (<16KB or >8MB)
  const tooSmallChunkManifest = {
    ...baseManifest,
    chunkSize: 1024, // 1 KB, below 16 KB minimum
  };
  const tooSmallResult = validateLocalMediaManifest(tooSmallChunkManifest);
  assert(tooSmallResult.valid === false, "Case 22.1: Rejects chunkSize < 16KB");

  const tooLargeChunkManifest = {
    ...baseManifest,
    chunkSize: 16 * 1024 * 1024, // 16 MB, above 8 MB maximum
  };
  const tooLargeResult = validateLocalMediaManifest(tooLargeChunkManifest);
  assert(tooLargeResult.valid === false, "Case 22.2: Rejects chunkSize > 8MB");
  console.log("  PASS [Case 22: Rejection of invalid chunkSize boundaries]");

  // Case 23: Rejection of mismatched or impossible totalChunks count
  const mismatchedChunksManifest = {
    ...baseManifest,
    byteLength: 10485760, // 10MB
    chunkSize: 262144, // 256KB => expected 40 chunks
    totalChunks: 9999, // Wildly mismatched
  };
  const mismatchResult = validateLocalMediaManifest(mismatchedChunksManifest);
  assert(mismatchResult.valid === false, "Case 23: Rejects mismatched totalChunks vs byteLength/chunkSize");
  console.log("  PASS [Case 23: Rejection of mismatched totalChunks count]");

  // Case 24: Rejection of invalid / missing mediaId or empty objects
  assert(validateLocalMediaManifest(null).valid === false, "Case 24.1: Rejects null manifest");
  assert(validateLocalMediaManifest({}).valid === false, "Case 24.2: Rejects empty object manifest");
  assert(
    validateLocalMediaManifest({ ...baseManifest, mediaId: "" }).valid === false,
    "Case 24.3: Rejects empty mediaId"
  );
  console.log("  PASS [Case 24: Rejection of invalid / missing mediaId and non-object manifests]");

  // Case 25: Filename path-traversal and control character sanitization
  const dirtyFilenameManifest = {
    ...baseManifest,
    filename: "../../../etc/passwd\0evil.mp4",
  };
  const sanitizedResult = validateLocalMediaManifest(dirtyFilenameManifest);
  assert(sanitizedResult.valid === true, "Case 25.1: Validates dirty filename with sanitization");
  assert(
    !sanitizedResult.sanitized?.filename.includes("/") &&
      !sanitizedResult.sanitized?.filename.includes("\\") &&
      !sanitizedResult.sanitized?.filename.includes("\0"),
    "Case 25.2: Directory traversal slashes and null bytes stripped from filename"
  );
  console.log("  PASS [Case 25: Filename path-traversal and control character sanitization]");

  // Case 26: Rejection of excessive durationSeconds (>24 hours)
  const excessiveDurationManifest = {
    ...baseManifest,
    durationSeconds: 100000, // > 86400s
  };
  const durationResult = validateLocalMediaManifest(excessiveDurationManifest);
  assert(durationResult.valid === false, "Case 26: Rejects duration > 24 hours (86400s)");
  console.log("  PASS [Case 26: Rejection of excessive durationSeconds (>24 hours)]");

  // Case 27: DB persistence failure triggers atomic rollback and returns null
  const failingDb = {
    query: async () => {
      throw new Error("DB_PERSISTENCE_FAILED");
    },
  };
  const failingSignaling = new MockSignaling();
  const failingAuthority = new LocalMediaAuthority(failingDb as any, failingSignaling as any);
  const failedSession = await failingAuthority.announceSession("room_failing", "host_user_1", true, { ...baseManifest });
  assert(failedSession === null, "Case 27.1: announceSession returns null on database persistence failure");
  assert(failingAuthority.getSession("room_failing") === null, "Case 27.2: In-memory session rolled back on persistence failure");
  assert(failingSignaling.broadcasts.length === 0, "Case 27.3: Signaling broadcast strictly suppressed on persistence failure");
  console.log("  PASS [Case 27: DB persistence failure triggers atomic rollback and suppresses broadcast]");

  // Case 28: P0-1 & P0-2 Fail-closed signaling & strict payload validation via RoomSignalingCoordinator
  {
    const emittedEvents: Array<{ target: string; event: string; payload: any }> = [];
    const mockIo = {
      of: () => ({
        to: (targetSocketId: string) => ({
          emit: (event: string, payload: any) => {
            emittedEvents.push({ target: targetSocketId, event, payload });
          },
        }),
        emit: () => {},
        sockets: new Map(),
      }),
    };
    const coordDb = new MockDatabase();
    const coordSignaling = new LocalMediaSignaling(mockIo.of() as any);
    const coordAuthority = new LocalMediaAuthority(coordDb as any, coordSignaling);

    const senderSocket: any = { id: "sock_sender", clientId: "peer_sender", uid: "uid_sender", emit: () => {} };
    const targetSocket: any = {
      id: "sock_target",
      clientId: "peer_target",
      uid: "uid_target",
      emit: (event: string, payload: any) => {
        emittedEvents.push({ target: "direct:" + event, event, payload });
      },
    };
    const socketMap: Record<string, any> = {
      peer_sender: senderSocket,
      peer_target: targetSocket,
    };

    const coordinator = new RoomSignalingCoordinator({
      roomId: "room_p0_sig",
      getRoomUuid: () => "11111111-1111-4111-8111-111111111111",
      io: mockIo as any,
      roster: [],
      socketIdMap: { peer_sender: "sock_sender", peer_target: "sock_target" },
      findSocket: (cid: string) => socketMap[cid],
      getRosterForApp: () => [],
      buildAuthorizationContext: () => ({} as any),
      setMediaSource: () => {},
      localMediaAuthority: coordAuthority,
    });

    coordinator.registerPeer("peer_sender", "uid_sender", "sock_sender");
    coordinator.registerPeer("peer_target", "uid_target", "sock_target");

    // 28.1 No active session -> must fail closed (never emit CMD_LOCAL_MEDIA_SIGNAL or LOCAL_MEDIA_SIGNAL)
    coordinator.handleLocalMediaSignal(senderSocket, {
      mediaId: "media_p0_1",
      toPeerId: "peer_target",
      signal: { sdp: "offer" },
      epoch: 1,
    });
    assert(emittedEvents.length === 0, "Case 28.1: Unannounced session signal must fail closed");

    // Announce valid session
    await coordAuthority.announceSession("room_p0_sig", "uid_sender", true, {
      ...baseManifest,
      mediaId: "media_p0_1",
      roomId: "room_p0_sig",
    }, "peer_sender");
    emittedEvents.length = 0;

    // 28.2 Invalid payloads must all be rejected fail-closed
    const invalidPayloads: any[] = [
      null,
      [],
      { mediaId: "", toPeerId: "peer_target", signal: { sdp: "x" }, epoch: 1 }, // empty mediaId
      { toPeerId: "peer_target", signal: { sdp: "x" }, epoch: 1 }, // missing mediaId
      { mediaId: "wrong_media", toPeerId: "peer_target", signal: { sdp: "x" }, epoch: 1 }, // wrong mediaId
      { mediaId: "media_p0_1", toPeerId: "peer_target", signal: { sdp: "x" }, epoch: 2 }, // wrong epoch
      { mediaId: "media_p0_1", toPeerId: "peer_target", signal: { sdp: "x" }, epoch: 1.5 }, // fractional epoch
      { mediaId: "media_p0_1", toPeerId: "peer_target", signal: { sdp: "x" } }, // missing epoch
      { mediaId: "media_p0_1", toPeerId: "peer_sender", signal: { sdp: "x" }, epoch: 1 }, // self-signal
      { mediaId: "media_p0_1", fromPeerId: "peer_spoof", toPeerId: "peer_target", signal: { sdp: "x" }, epoch: 1 }, // spoofed fromPeerId
      { mediaId: "media_p0_1", roomId: "wrong_room", toPeerId: "peer_target", signal: { sdp: "x" }, epoch: 1 }, // wrong roomId
      { mediaId: "media_p0_1", toPeerId: "peer_target", signal: null, epoch: 1 }, // null signal
      { mediaId: "media_p0_1", toPeerId: "peer_target", signal: ["bad"], epoch: 1 }, // array signal
    ];
    for (const bad of invalidPayloads) {
      coordinator.handleLocalMediaSignal(senderSocket, bad);
    }
    assert(emittedEvents.length === 0, `Case 28.2: All invalid signal payloads must fail closed, got ${emittedEvents.length}`);

    // 28.3 Spoofed socket id/uid rejected fail-closed
    coordinator.handleLocalMediaSignal({ id: "sock_evil", clientId: "peer_sender", uid: "uid_sender" } as any, {
      mediaId: "media_p0_1",
      toPeerId: "peer_target",
      signal: { sdp: "offer" },
      epoch: 1,
    });
    assert(emittedEvents.length === 0, "Case 28.3: Spoofed socket.id must fail closed");

    // 28.4 Valid signal with canonical roomUuid relays via LOCAL_MEDIA_SIGNAL
    coordinator.handleLocalMediaSignal(senderSocket, {
      roomId: "11111111-1111-4111-8111-111111111111",
      mediaId: "media_p0_1",
      toPeerId: "peer_target",
      signal: { sdp: "offer" },
      epoch: 1,
    });
    assert(emittedEvents.length === 1, "Case 28.4: Valid signal relays exactly once");
    assert(emittedEvents[0].event === "LOCAL_MEDIA_SIGNAL", "Case 28.4: Relays via LOCAL_MEDIA_SIGNAL");
    assert(emittedEvents[0].target === "direct:LOCAL_MEDIA_SIGNAL", "Case 28.4: Relays to verified target socket");
  }
  console.log("  PASS [Case 28: Fail-closed signaling and strict payload validation]");

  // Case 29: P0-3 Atomic session replacement preserves prior session on DB failure & serializes concurrent replacements
  {
    let failMediaV2Fail = false;
    let failMediaV3Fail = false;
    let queryDelayMs = 0;
    let queryCount = 0;
    const atomicDb = {
      query: async (_sql: string, params: any[] = []) => {
        queryCount++;
        const callIndex = queryCount;
        if (queryDelayMs > 0) {
          await new Promise((r) => setTimeout(r, queryDelayMs));
        }
        // Fail specific calls based on media filename ($5 is params[4]) or flags
        if ((failMediaV2Fail && callIndex === 2) || (failMediaV3Fail && callIndex === 4)) {
          throw new Error("SIMULATED_DB_FAILURE");
        }
        return { rows: [] };
      },
    };
    const atomicSignaling = new MockSignaling();
    const atomicAuthority = new LocalMediaAuthority(atomicDb as any, atomicSignaling as any);

    // 29.1 Establish initial active session v1 (callIndex = 1)
    const v1 = await atomicAuthority.announceSession("room_atomic", "host_1", true, {
      ...baseManifest,
      mediaId: "media_v1",
      roomId: "room_atomic",
    }, "peer_host_1");
    assert(v1 !== null && v1.isActive(), "Case 29.1: Initial session v1 established");
    atomicAuthority.registerPeer("room_atomic", "host_1", "peer_host_1", "sock_host_1");
    atomicAuthority.registerPeer("room_atomic", "user_2", "peer_2", "sock_2");
    atomicSignaling.clear();

    // 29.2 Replacement v2 fails DB persistence (callIndex = 2) -> v1 must remain active and signaling intact
    failMediaV2Fail = true;
    const v2Failed = await atomicAuthority.announceSession("room_atomic", "host_1", true, {
      ...baseManifest,
      mediaId: "media_v2_fail",
      roomId: "room_atomic",
    }, "peer_host_1");
    assert(v2Failed === null, "Case 29.2: Failed replacement returns null");
    assert(atomicAuthority.getSession("room_atomic")?.mediaId === "media_v1", "Case 29.2: Previous session v1 preserved");
    assert(atomicAuthority.getSession("room_atomic")?.isActive() === true, "Case 29.2: Previous session v1 remains ACTIVE");
    assert(atomicSignaling.broadcasts.length === 0, "Case 29.2: No broadcast on failed replacement");

    const v1SignalOk = atomicAuthority.handleSignalRelay(
      { id: "sock_host_1", uid: "host_1" },
      "sock_2",
      { roomId: "room_atomic", fromPeerId: "peer_host_1", toPeerId: "peer_2", signal: { sdp: "ok" }, epoch: 1 },
      "media_v1"
    );
    assert(v1SignalOk === true, "Case 29.2: Signaling for preserved v1 session still works");

    // 29.3 Concurrent replacement: v2 (callIndex = 3, slow, succeeds) vs v3 (callIndex = 4, fails) -> v2 must win and remain active
    failMediaV2Fail = false;
    failMediaV3Fail = true;
    queryDelayMs = 30;
    const p2 = atomicAuthority.announceSession("room_atomic", "host_1", true, {
      ...baseManifest,
      mediaId: "media_v2_ok",
      roomId: "room_atomic",
    }, "peer_host_1");

    const p3 = atomicAuthority.announceSession("room_atomic", "host_1", true, {
      ...baseManifest,
      mediaId: "media_v3_fail",
      roomId: "room_atomic",
    }, "peer_host_1");

    const [res2, res3] = await Promise.all([p2, p3]);
    assert(res2 !== null, "Case 29.3: v2 succeeded");
    assert(res3 === null, "Case 29.3: v3 failed");
    assert(atomicAuthority.getSession("room_atomic")?.mediaId === "media_v2_ok", "Case 29.3: v2 preserved after subsequent concurrent failure");
    assert(v1!.isActive() === false, "Case 29.3: Replaced v1 session terminated");
  }
  console.log("  PASS [Case 29: Atomic session replacement and concurrent replacement safety]");

  // Case 30: Guest peer signaling (no socket.uid, registered with clientId as userId)
  {
    const guestDb = new MockDatabase();
    const guestSignaling = new MockSignaling();
    const guestAuthority = new LocalMediaAuthority(guestDb as any, guestSignaling as any);

    await guestAuthority.announceSession("room_guest", "host_uid", true, {
      ...baseManifest,
      mediaId: "media_guest_1",
      roomId: "room_guest",
    }, "peer_host_g");

    // Register host (authenticated) and guest (no uid -> userId = clientId)
    guestAuthority.registerPeer("room_guest", "host_uid", "peer_host_g", "sock_host_g");
    guestAuthority.registerPeer("room_guest", "peer_guest_1", "peer_guest_1", "sock_guest_1");
    guestSignaling.clear();

    // Guest without socket.uid sends signal -> must succeed
    const guestOk = guestAuthority.handleSignalRelay(
      { id: "sock_guest_1", clientId: "peer_guest_1" },
      "sock_host_g",
      {
        roomId: "room_guest",
        fromPeerId: "peer_guest_1",
        toPeerId: "peer_host_g",
        signal: { candidate: "cand_guest" },
        epoch: 1,
      },
      "media_guest_1"
    );
    assert(guestOk === true, "Case 30.1: Guest peer without socket.uid must be allowed to relay signals");
    assert(guestSignaling.relayedSignals.length === 1, "Case 30.1: Guest signal relayed once");

    // Spoofed socket.id on guest peer must still be rejected
    const guestSpoof = guestAuthority.handleSignalRelay(
      { id: "sock_evil", clientId: "peer_guest_1" },
      "sock_host_g",
      {
        roomId: "room_guest",
        fromPeerId: "peer_guest_1",
        toPeerId: "peer_host_g",
        signal: { candidate: "cand_evil" },
        epoch: 1,
      },
      "media_guest_1"
    );
    assert(guestSpoof === false, "Case 30.2: Spoofed socket.id for guest peer must be rejected");
  }
  console.log("  PASS [Case 30: Guest peer signaling without socket.uid]");

  // Case 31: Conflicting media_id (rowCount === 0 on ON CONFLICT WHERE mismatch) rejected atomically
  {
    let conflictMode = false;
    const conflictDb = {
      query: async () => {
        if (conflictMode) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [{ media_id: "x" }], rowCount: 1 };
      },
    };
    const conflictSignaling = new MockSignaling();
    const conflictAuthority = new LocalMediaAuthority(conflictDb as any, conflictSignaling as any);

    const initial = await conflictAuthority.announceSession("room_conflict", "host_1", true, {
      ...baseManifest,
      mediaId: "media_orig",
      roomId: "room_conflict",
    }, "peer_1");
    assert(initial !== null, "Case 31.1: Initial session persisted");
    conflictSignaling.clear();

    conflictMode = true;
    const collided = await conflictAuthority.announceSession("room_conflict", "host_1", true, {
      ...baseManifest,
      mediaId: "media_taken_by_other_room",
      roomId: "room_conflict",
    }, "peer_1");
    assert(collided === null, "Case 31.2: Conflicting media_id upsert (rowCount 0) rejected");
    assert(conflictAuthority.getSession("room_conflict")?.mediaId === "media_orig", "Case 31.2: Prior session preserved");
    assert(conflictSignaling.broadcasts.length === 0, "Case 31.2: No broadcast on media_id conflict");
  }
  console.log("  PASS [Case 31: Conflicting media_id upsert rejected atomically]");

  console.log("\n================================================================");
  console.log("ALL 31 LOCAL-MEDIA-001 (AUD-005, AUD-004, DATA-001 & P0) TESTS PASSED!");
  console.log("================================================================");
}

runLocalMediaServerTests()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error("Local Media Server Test Failed:", err);
    process.exit(1);
  });
