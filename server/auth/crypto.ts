import crypto from "node:crypto";
import argon2 from "argon2";
import bcrypt from "bcryptjs";

export type PasswordAlgo = "argon2id" | "bcrypt_legacy";
export type AuthAudience = "customer" | "admin";

export const ARGON2_PARAMS_VERSION = 1;
const ARGON2_OPTIONS: argon2.HashOptions & { raw?: false } = {
  type: argon2.argon2id as 2,
  memoryCost: 65536, // 64 MiB (OWASP baseline)
  timeCost: 3,
  parallelism: 1,
  hashLength: 32,
  raw: false,
};

// Built-in compact common/breached password denylist (no external password leakage).
const COMMON_PASSWORDS = new Set([
  "12345678", "123456789", "1234567890", "password", "password1", "password123",
  "qwerty123", "qwertyuiop", "letmein123", "welcome1", "welcome123", "admin123",
  "administrator", "iloveyou", "sunshine", "princess", "football", "monkey123",
  "dragon123", "master123", "abc12345", "11111111", "00000000", "passw0rd",
  "p@ssw0rd", "p@ssword", "changeme", "trustno1", "cowatch123", "cowatch2026",
]);

export function checkPasswordPolicy(password: string, email?: string): { ok: true } | { ok: false; reason: string } {
  if (typeof password !== "string" || password.length < 10) {
    return { ok: false, reason: "Password must be at least 10 characters long." };
  }
  if (password.length > 256) {
    return { ok: false, reason: "Password must be at most 256 characters long." };
  }
  const lower = password.toLowerCase().trim();
  if (COMMON_PASSWORDS.has(lower) || /^(.)\1+$/.test(password)) {
    return { ok: false, reason: "Password is too common or easy to guess. Choose a stronger password." };
  }
  if (email) {
    const localPart = email.trim().toLowerCase().split("@")[0];
    if (localPart && localPart.length >= 4 && lower.includes(localPart)) {
      return { ok: false, reason: "Password must not contain your email name." };
    }
  }
  return { ok: true };
}

export async function hashPassword(plain: string): Promise<{ hash: string; algo: "argon2id"; paramsVersion: number }> {
  const hash = await argon2.hash(plain, ARGON2_OPTIONS);
  return { hash, algo: "argon2id", paramsVersion: ARGON2_PARAMS_VERSION };
}

export async function verifyPassword(
  plain: string,
  storedHash: string | null | undefined,
  algo: PasswordAlgo | null | undefined,
  paramsVersion = ARGON2_PARAMS_VERSION,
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

  if (algo === "argon2id") {
    try {
      const valid = await argon2.verify(storedHash, plain);
      const needsRehash = valid && (paramsVersion < ARGON2_PARAMS_VERSION || argon2.needsRehash(storedHash, ARGON2_OPTIONS));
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

// ── AES-256-GCM Encryption for TOTP Secrets ─────────────────────────────────
export function parseEncryptionKey(rawKey: string): Buffer {
  const trimmed = (rawKey || "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const buf = Buffer.from(trimmed, "base64");
  if (buf.length === 32) return buf;
  throw new Error("AUTH_TOTP_ENCRYPTION_KEY must be a 32-byte key (64 hex chars or base64)");
}

export function encryptSecret(plaintext: string, rawKey: string): { ciphertext: Buffer; iv: Buffer; authTag: Buffer } {
  const key = parseEncryptionKey(rawKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return { ciphertext, iv, authTag };
}

export function decryptSecret(ciphertext: Buffer, iv: Buffer, authTag: Buffer, rawKey: string): string {
  const key = parseEncryptionKey(rawKey);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plain.toString("utf8");
}

// ── RFC 6238 TOTP (Base32 secret, SHA-1, 6 digits, 30s step) ────────────────
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/=+$/g, "").replace(/[\s-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error("Invalid base32 character");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function buildOtpauthUri(secret: string, accountEmail: string, issuer = "CoWatch"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountEmail)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function computeTotpCode(secretBase32: string, step: number): string {
  const key = base32Decode(secretBase32);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac("sha1", key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binCode % 1_000_000).padStart(6, "0");
}

/**
 * Verifies a 6-digit TOTP code allowing ±1 step clock skew, strictly rejecting
 * any step <= lastUsedStep to prevent replay attacks.
 */
export function verifyTotpCode(
  secretBase32: string,
  code: string,
  options?: { nowMs?: number; lastUsedStep?: number | null; windowSteps?: number },
): { valid: boolean; matchedStep: number | null } {
  const clean = (code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return { valid: false, matchedStep: null };
  const currentStep = Math.floor((options?.nowMs ?? Date.now()) / 30_000);
  const windowSteps = options?.windowSteps ?? 1;
  const lastStep = options?.lastUsedStep ?? null;

  for (let delta = -windowSteps; delta <= windowSteps; delta += 1) {
    const step = currentStep + delta;
    if (lastStep !== null && step <= lastStep) continue;
    const expected = computeTotpCode(secretBase32, step);
    if (constantTimeEqual(clean, expected)) {
      return { valid: true, matchedStep: step };
    }
  }
  return { valid: false, matchedStep: null };
}

// ── Single-Use MFA Recovery Codes ───────────────────────────────────────────
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function normalizeRecoveryCode(raw: string): string {
  return (raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function generateRecoveryCodes(count = 10): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const bytes = crypto.randomBytes(10);
    let chars = "";
    for (let j = 0; j < 10; j += 1) {
      chars += RECOVERY_ALPHABET[bytes[j] % RECOVERY_ALPHABET.length];
    }
    codes.push(`${chars.slice(0, 5)}-${chars.slice(5, 10)}`);
  }
  return codes;
}

export function hashRecoveryCode(rawCode: string): string {
  return sha256Hex(normalizeRecoveryCode(rawCode));
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function parseCookieValue(cookieHeader: string | string[] | undefined, cookieName: string): string | null {
  if (!cookieHeader) return null;
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join("; ") : cookieHeader;
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key !== cookieName) continue;
    const val = part.slice(idx + 1).trim();
    try {
      return val ? decodeURIComponent(val) : null;
    } catch {
      return null;
    }
  }
  return null;
}
