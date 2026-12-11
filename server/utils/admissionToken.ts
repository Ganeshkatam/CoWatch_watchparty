import crypto from "crypto";
import config from "../config.ts";
import { isTerminalRoom } from "../lifecycle/types.ts";

const MAX_ADMISSION_TOKEN_LENGTH = 4096;
const MAX_ADMISSION_TTL_SECONDS = 3600;
const MAX_CLOCK_SKEW_SECONDS = 60;
const MIN_SECRET_LENGTH = 32;

function getAdmissionSecret(): string {
  const dedicated = process.env.ADMISSION_TOKEN_SECRET?.trim() || "";
  if (process.env.NODE_ENV === "production") {
    if (dedicated.length < MIN_SECRET_LENGTH) {
      throw new Error("ADMISSION_TOKEN_SECRET_NOT_CONFIGURED");
    }
    return dedicated;
  }
  const fallback =
    dedicated ||
    config.SUPABASE_SECRET_KEY ||
    config.STATS_KEY ||
    "cowatch-participant-admission-salt-32b";
  if (!fallback || fallback.length < MIN_SECRET_LENGTH) {
    throw new Error("ADMISSION_TOKEN_SECRET_NOT_CONFIGURED");
  }
  return fallback;
}

export interface AdmissionPayload {
  roomId: string;
  userId: string;
  sessionId: string;
  iat: number;
  exp: number;
  jti: string;
}

export interface AdmissionVerificationResult {
  valid: boolean;
  error?: string;
  reason?: string;
  userId?: string;
  sessionId?: string;
  payload?: AdmissionPayload;
}

function toBase64Url(buffer: Buffer): string {
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(str: string): Buffer {
  let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4 !== 0) {
    base64 += "=";
  }
  return Buffer.from(base64, "base64");
}

/**
 * Computes a non-reversible 12-char fingerprint of an admission token for secure correlation across trace checkpoints.
 */
export function fingerprintToken(token?: string | null): string {
  if (!token || typeof token !== "string") return "none";
  let h1 = 0x811c9dc5;
  let h2 = 0x9dc5811c;
  for (let i = 0; i < token.length; i++) {
    const ch = token.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch << 1), 0x01000193);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const hex2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return (hex1 + hex2).slice(0, 12);
}

/**
 * Generates a signed, short-lived admission token for a participant.
 * Binds the room ID, verified user ID, and client session ID.
 */
export function generateAdmissionToken(params: {
  roomId: string;
  userId: string;
  sessionId: string;
  ttlSeconds?: number;
}): string {
  const { roomId, userId, sessionId, ttlSeconds = 900 } = params;
  const cleanRoomId = typeof roomId === "string" ? roomId.trim() : "";
  const cleanUserId = typeof userId === "string" ? userId.trim() : "";
  const cleanSessionId = typeof sessionId === "string" ? sessionId.trim() : "";

  if (
    !cleanRoomId || cleanRoomId.length > 128 ||
    !cleanUserId || cleanUserId.length > 128 ||
    !cleanSessionId || cleanSessionId.length > 128
  ) {
    throw new Error("ADMISSION_TOKEN_INVALID_PARAMS");
  }

  if (
    typeof ttlSeconds !== "number" ||
    !Number.isInteger(ttlSeconds) ||
    ttlSeconds <= 0 ||
    ttlSeconds > MAX_ADMISSION_TTL_SECONDS
  ) {
    throw new Error("ADMISSION_TOKEN_INVALID_TTL");
  }

  const now = Math.floor(Date.now() / 1000);
  const payload: AdmissionPayload = {
    roomId: cleanRoomId,
    userId: cleanUserId,
    sessionId: cleanSessionId,
    iat: now,
    exp: now + ttlSeconds,
    jti: crypto.randomUUID(),
  };

  const payloadBuffer = Buffer.from(JSON.stringify(payload), "utf8");
  const payloadEncoded = toBase64Url(payloadBuffer);

  const hmac = crypto.createHmac("sha256", getAdmissionSecret());
  hmac.update(payloadEncoded);
  const signatureEncoded = toBase64Url(hmac.digest());

  return `${payloadEncoded}.${signatureEncoded}`;
}

/**
 * Verifies an admission token against cryptographic signature, expiration,
 * room ID (or set of aliased room IDs), verified user ID, and client session ID.
 */
export function verifyAdmissionToken(
  token: string | undefined | null,
  expectedRoomId: string | string[],
  callerUid?: string | null,
  clientSessionId?: string | null
): AdmissionVerificationResult {
  if (!token || typeof token !== "string" || token.length > MAX_ADMISSION_TOKEN_LENGTH) {
    return { valid: false, error: !token || typeof token !== "string" ? "ADMISSION_TOKEN_MISSING" : "ADMISSION_TOKEN_MALFORMED" };
  }

  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, error: "ADMISSION_TOKEN_MALFORMED" };
  }

  const [payloadEncoded, signatureEncoded] = parts;

  let secret: string;
  try {
    secret = getAdmissionSecret();
  } catch {
    return { valid: false, error: "ADMISSION_SECRET_UNCONFIGURED" };
  }

  // Verify HMAC signature in constant time
  const hmac = crypto.createHmac("sha256", secret);
  hmac.update(payloadEncoded);
  const expectedSignatureBuffer = hmac.digest();
  const actualSignatureBuffer = fromBase64Url(signatureEncoded);

  if (
    actualSignatureBuffer.length !== expectedSignatureBuffer.length ||
    !crypto.timingSafeEqual(actualSignatureBuffer, expectedSignatureBuffer)
  ) {
    return { valid: false, error: "ADMISSION_TOKEN_SIGNATURE_INVALID" };
  }

  let payload: AdmissionPayload;
  try {
    const rawJson = fromBase64Url(payloadEncoded).toString("utf8");
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { valid: false, error: "ADMISSION_TOKEN_PAYLOAD_INVALID" };
    }
    payload = parsed as AdmissionPayload;
  } catch {
    return { valid: false, error: "ADMISSION_TOKEN_PAYLOAD_INVALID" };
  }

  // Comprehensive schema & temporal validation
  if (
    typeof payload.roomId !== "string" || payload.roomId.length === 0 || payload.roomId.length > 128 ||
    typeof payload.userId !== "string" || payload.userId.length === 0 || payload.userId.length > 128 ||
    typeof payload.sessionId !== "string" || payload.sessionId.length === 0 || payload.sessionId.length > 128 ||
    typeof payload.jti !== "string" || payload.jti.length === 0 || payload.jti.length > 128 ||
    typeof payload.iat !== "number" || !Number.isFinite(payload.iat) ||
    typeof payload.exp !== "number" || !Number.isFinite(payload.exp)
  ) {
    return { valid: false, error: "ADMISSION_TOKEN_PAYLOAD_INVALID" };
  }

  const now = Math.floor(Date.now() / 1000);
  if (payload.iat > now + MAX_CLOCK_SKEW_SECONDS) {
    return { valid: false, error: "ADMISSION_TOKEN_IAT_FUTURE" };
  }
  if (payload.exp < now) {
    return { valid: false, error: "ADMISSION_TOKEN_EXPIRED" };
  }
  if (payload.exp <= payload.iat || payload.exp - payload.iat > MAX_ADMISSION_TTL_SECONDS) {
    return { valid: false, error: "ADMISSION_TOKEN_LIFETIME_INVALID" };
  }

  const matchesRoom = Array.isArray(expectedRoomId)
    ? expectedRoomId.some((r) => r && r.trim() === payload.roomId)
    : Boolean(expectedRoomId && expectedRoomId.trim() === payload.roomId);

  if (!matchesRoom) {
    return { valid: false, error: "ADMISSION_TOKEN_ROOM_MISMATCH" };
  }

  const cleanCallerUid = (callerUid || "").trim();
  if (!cleanCallerUid || payload.userId !== cleanCallerUid) {
    return { valid: false, error: "ADMISSION_TOKEN_USER_MISMATCH" };
  }

  const cleanClientSessionId = (clientSessionId || "").trim();
  if (!cleanClientSessionId || payload.sessionId !== cleanClientSessionId) {
    return { valid: false, error: "ADMISSION_TOKEN_SESSION_MISMATCH" };
  }

  return { valid: true, payload };
}

export interface AdmissionMemoryRoom {
  maxParticipants?: number | null;
  isRoomFull?: (isHost: boolean, sessionId?: string, callerUid?: string) => boolean;
}

export interface IssueRoomAdmissionTokenParams {
  roomId: string;
  callerUid: string;
  sessionId: string;
  roomRow: {
    roomId?: string;
    owner_id?: string;
    status?: string;
    isPermanent?: boolean | null;
    expiresAt?: string | null;
    participants_locked?: boolean | null;
    max_participants?: number | null;
    [key: string]: unknown;
  };
  memoryRoom?: AdmissionMemoryRoom;
  isHost: boolean;
  ttlSeconds?: number;
  isRestoration?: boolean;
}

export interface IssueRoomAdmissionTokenResult {
  allowed: boolean;
  status: number;
  error?: string;
  code?: string;
  admissionToken?: string;
}

/**
 * Shared Authoritative Admission Engine
 * Enforces post-credential checks: room lifecycle, participant lock, and live capacity,
 * then generates a cryptographically signed admissionToken bound to { roomId, callerUid, sessionId }.
 */
export function issueRoomAdmissionToken(
  params: IssueRoomAdmissionTokenParams
): IssueRoomAdmissionTokenResult {
  const { roomId, callerUid, sessionId, roomRow, memoryRoom, isHost, ttlSeconds = 900, isRestoration = false } = params;

  // 1. Room lifecycle check (handles dynamic expiration for temporary rooms)
  if (isTerminalRoom(roomRow)) {
    return {
      allowed: false,
      status: 400,
      error: "This room has ended or expired.",
      code: "ROOM_TERMINAL",
    };
  }

  // 2. Participant lock check: returning admitted participants with active admission are not new participants
  if (roomRow.participants_locked && !isHost && !isRestoration) {
    return {
      allowed: false,
      status: 403,
      error: "This room is currently locked to new participants.",
      code: "PARTICIPANTS_LOCKED",
    };
  }

  // 3. Live capacity check
  if (memoryRoom && !isHost) {
    if (typeof roomRow.max_participants === "number") {
      memoryRoom.maxParticipants = roomRow.max_participants;
    }
    const isFull = typeof memoryRoom.isRoomFull === "function"
      ? memoryRoom.isRoomFull(isHost, sessionId, callerUid)
      : false;
    if (isFull) {
      return {
        allowed: false,
        status: 403,
        error: "This room has reached its participant limit.",
        code: "ROOM_FULL",
      };
    }
  }

  // 4. Generate cryptographic admission token
  const admissionToken = generateAdmissionToken({
    roomId,
    userId: callerUid,
    sessionId,
    ttlSeconds,
  });

  return {
    allowed: true,
    status: 200,
    admissionToken,
  };
}

