import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import config from '../config.ts';

const DEDICATED_ENCRYPTION_SECRET = process.env.PASSCODE_ENCRYPTION_KEY?.trim() || "";
const LEGACY_ENCRYPTION_SECRET = config.SUPABASE_SECRET_KEY || config.STATS_KEY || "";
const CONFIGURED_ENCRYPTION_SECRET = DEDICATED_ENCRYPTION_SECRET || LEGACY_ENCRYPTION_SECRET;

export function assertPasscodeEncryptionConfigured(): string {
  if (CONFIGURED_ENCRYPTION_SECRET) {
    if (!DEDICATED_ENCRYPTION_SECRET && config.NODE_ENV === "production") {
      console.warn(
        "[SECURITY WARN] PASSCODE_ENCRYPTION_KEY is not set; falling back to legacy secret. Configure a dedicated PASSCODE_ENCRYPTION_KEY to decouple room passcode encryption from SUPABASE_SECRET_KEY."
      );
    }
    return CONFIGURED_ENCRYPTION_SECRET;
  }
  if (config.NODE_ENV === "production") {
    throw new Error(
      "[SECURITY] Missing PASSCODE_ENCRYPTION_KEY (or legacy SUPABASE_SECRET_KEY / STATS_KEY) in production for room passcode encryption."
    );
  }
  return "cowatch-dev-room-passcode-salt-key-32b";
}

function getEncryptionKey(): Buffer {
  return crypto.createHash("sha256").update(assertPasscodeEncryptionConfigured()).digest();
}

/**
 * Validates and hashes a room passcode.
 * @param passcode The plaintext passcode to hash.
 * @returns The bcrypt hash, or null if the passcode is empty.
 */
export async function hashRoomPasscode(passcode?: string | null): Promise<string | null> {
  if (!passcode || passcode.length === 0) {
    return null;
  }
  
  const byteLength = Buffer.byteLength(passcode, 'utf8');
  if (byteLength > 72) {
    throw new Error('ROOM_PASSCODE_TOO_LONG');
  }
  
  // Cost 10 keeps strong bcrypt protection for 8-char room passcodes while cutting
  // pure-JS bcryptjs event-loop blocking by ~4x (existing cost-12 hashes still verify).
  return await bcrypt.hash(passcode, 10);
}

/**
 * Verifies a plaintext passcode against a hash.
 * @param passcode The plaintext passcode provided by the user.
 * @param hash The bcrypt hash stored in the database.
 * @returns True if the passcode matches the hash.
 */
export async function verifyRoomPasscode(passcode: string, hash: string): Promise<boolean> {
  if (!passcode || !hash) {
    return false;
  }
  return await bcrypt.compare(passcode, hash);
}

/**
 * Checks if a given string looks like a bcrypt hash format we support ($2a$, $2b$).
 * @param hash The string to check.
 */
export function isBcryptHash(hash: string): boolean {
  if (!hash) return false;
  return hash.startsWith('$2a$') || hash.startsWith('$2b$');
}

/**
 * Encrypts a room passcode using AES-256-GCM so verified room owners can retrieve and view it.
 */
export function encryptPasscodeForOwner(passcode?: string | null): string | null {
  if (!passcode || passcode.length === 0) {
    return null;
  }
  try {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(passcode, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  } catch (e) {
    console.error('Failed to encrypt room passcode for owner', e);
    return null;
  }
}

/**
 * Decrypts a room passcode previously encrypted for the room owner.
 */
export function decryptPasscodeForOwner(encryptedData?: string | null): string | null {
  if (!encryptedData || typeof encryptedData !== 'string') {
    return null;
  }
  try {
    const parts = encryptedData.split(':');
    if (parts.length !== 3) return null;
    const [ivHex, tagHex, contentHex] = parts;
    if (!ivHex || !tagHex || !contentHex) return null;
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const encrypted = Buffer.from(contentHex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString('utf8');
  } catch (e) {
    console.error('Failed to decrypt room passcode for owner', e);
    return null;
  }
}

function getFingerprintKey(): Buffer {
  const dedicated = process.env.PASSCODE_FINGERPRINT_KEY?.trim() || "";
  const secret = dedicated || assertPasscodeEncryptionConfigured();
  return crypto.createHash("sha256").update(`cowatch-passcode-fingerprint-v1:${secret}`, "utf8").digest();
}

/**
 * Computes a deterministic keyed HMAC-SHA256 fingerprint for a room passcode.
 * Used to enforce uniqueness across all rooms in the database via rooms_passcode_fingerprint_key
 * without exposing raw passcodes to offline unsalted SHA-256 rainbow-table attacks.
 * @param passcode The plaintext room passcode.
 * @returns 64-character lowercase hex string.
 */
export function computePasscodeFingerprint(passcode?: string | null): string {
  if (!passcode || typeof passcode !== 'string') {
    throw new Error('ROOM_PASSCODE_REQUIRED');
  }
  return crypto.createHmac('sha256', getFingerprintKey()).update(passcode, 'utf8').digest('hex');
}
