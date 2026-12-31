import crypto from "node:crypto";
import bcrypt from "bcryptjs";

export type PasswordAlgo = "scrypt" | "bcrypt_legacy";
export type AuthAudience = "customer" | "admin";

export interface AccessTokenPayload {
  sub: string;
  email: string;
  aud: AuthAudience;
  sid: string;
  emailVerified: boolean;
}

export interface VerifiedAccessPayload extends AccessTokenPayload {
  iss: string;
  iat: number;
  exp: number;
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LEN = 64;
const MIN_SECRET_LENGTH = 32;

function scryptAsync(
  password: string,
  salt: Buffer,
  keyLen: number,
  options: crypto.ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keyLen, options, (err, derived) => {
      if (err) return reject(err);
      resolve(derived);
    });
  });
}

export async function hashPassword(plain: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(plain, salt, SCRYPT_KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

export async function verifyPassword(
  plain: string,
  storedHash: string | null | undefined,
  algo: PasswordAlgo | null | undefined,
): Promise<{ valid: boolean; needsRehash: boolean }> {
  if (!plain || !storedHash || !algo) {
    return { valid: false, needsRehash: false };
  }

  if (algo === "bcrypt_legacy") {
    try {
      const valid = await bcrypt.compare(plain, storedHash);
      return { valid, needsRehash: valid };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  if (algo === "scrypt") {
    const parts = storedHash.split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") {
      return { valid: false, needsRehash: false };
    }
    const n = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p) || n < 1024 || r < 1 || p < 1) {
      return { valid: false, needsRehash: false };
    }
    try {
      const salt = Buffer.from(parts[4], "base64url");
      const expected = Buffer.from(parts[5], "base64url");
      if (salt.length < 8 || expected.length < 16) {
        return { valid: false, needsRehash: false };
      }
      const derived = await scryptAsync(plain, salt, expected.length, {
        N: n,
        r,
        p,
        maxmem: 64 * 1024 * 1024,
      });
      if (derived.length !== expected.length) {
        return { valid: false, needsRehash: false };
      }
      const valid = crypto.timingSafeEqual(derived, expected);
      const needsRehash = valid && (n !== SCRYPT_N || r !== SCRYPT_R || p !== SCRYPT_P || expected.length !== SCRYPT_KEY_LEN);
      return { valid, needsRehash };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  return { valid: false, needsRehash: false };
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function base64UrlEncodeJson(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}

function signHmacSha256(input: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(input, "utf8").digest("base64url");
}

export function signAccessToken(
  payload: AccessTokenPayload,
  secret: string,
  ttlSec = 900,
  issuer = "cowatch",
  nowSec = Math.floor(Date.now() / 1000),
): string {
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`AUTH_JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);
  }
  const headerB64 = base64UrlEncodeJson({ alg: "HS256", typ: "JWT" });
  const claims: VerifiedAccessPayload = {
    sub: payload.sub,
    email: payload.email,
    aud: payload.aud,
    sid: payload.sid,
    emailVerified: Boolean(payload.emailVerified),
    iss: issuer,
    iat: nowSec,
    exp: nowSec + ttlSec,
  };
  const payloadB64 = base64UrlEncodeJson(claims);
  const signingInput = `${headerB64}.${payloadB64}`;
  const signatureB64 = signHmacSha256(signingInput, secret);
  return `${signingInput}.${signatureB64}`;
}

export function verifyAccessToken(
  token: string,
  expectedAud: AuthAudience,
  secret: string,
  expectedIssuer = "cowatch",
  nowSec = Math.floor(Date.now() / 1000),
): VerifiedAccessPayload | null {
  if (!token || !secret || secret.length < MIN_SECRET_LENGTH) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, signatureB64] = parts;
  if (!headerB64 || !payloadB64 || !signatureB64) return null;

  const expectedSig = signHmacSha256(`${headerB64}.${payloadB64}`, secret);
  if (!constantTimeEqual(signatureB64, expectedSig)) return null;

  let header: { alg?: unknown; typ?: unknown };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (header.alg !== "HS256" || header.typ !== "JWT") return null;
  if (claims.iss !== expectedIssuer) return null;
  if (claims.aud !== expectedAud) return null;
  if (typeof claims.sub !== "string" || !claims.sub) return null;
  if (typeof claims.sid !== "string" || !claims.sid) return null;
  if (typeof claims.email !== "string" || !claims.email) return null;
  if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || claims.exp <= nowSec) return null;
  if (typeof claims.iat !== "number" || !Number.isFinite(claims.iat)) return null;
  if (typeof claims.emailVerified !== "boolean") return null;

  return {
    sub: claims.sub,
    email: claims.email,
    aud: claims.aud as AuthAudience,
    sid: claims.sid,
    emailVerified: claims.emailVerified,
    iss: claims.iss,
    iat: claims.iat,
    exp: claims.exp,
  };
}
