import crypto from 'node:crypto';
import {
  hashRoomPasscode,
  verifyRoomPasscode,
  isBcryptHash,
  encryptPasscodeForOwner,
  decryptPasscodeForOwner,
  computePasscodeFingerprint,
} from './roomPasscode.ts';

async function runTests() {
  console.log('Running roomPasscode tests...');

  // Test 1: Empty passcodes
  const h1 = await hashRoomPasscode('');
  if (h1 !== null) throw new Error('Expected null for empty string');
  const h2 = await hashRoomPasscode(null);
  if (h2 !== null) throw new Error('Expected null for null');

  // Test 2: Valid hashing and verification
  const pass = 'superSecret123!';
  const hash = await hashRoomPasscode(pass);
  if (!hash) throw new Error('Hash was null');
  
  const isValid = await verifyRoomPasscode(pass, hash);
  if (!isValid) throw new Error('Failed to verify correct passcode');

  const isInvalid = await verifyRoomPasscode('wrongPass', hash);
  if (isInvalid) throw new Error('Incorrectly verified wrong passcode');

  // Test 3: isBcryptHash
  if (!isBcryptHash(hash)) throw new Error('Failed to recognize valid bcrypt hash');
  if (isBcryptHash('plaintext_password')) throw new Error('Incorrectly recognized plaintext as hash');

  // Test 4: Too long passcode (byte length > 72)
  const longPass = 'a'.repeat(73);
  try {
    await hashRoomPasscode(longPass);
    throw new Error('Should have thrown on >72 bytes');
  } catch (e: any) {
    if (e.message !== 'ROOM_PASSCODE_TOO_LONG') {
      throw e;
    }
  }

  // Test 5: Unicode >72 bytes
  const unicodePass = '\u{20AC}'.repeat(25); // Euro sign is 3 bytes, 25 * 3 = 75 bytes
  try {
    await hashRoomPasscode(unicodePass);
    throw new Error('Should have thrown on unicode >72 bytes');
  } catch (e: any) {
    if (e.message !== 'ROOM_PASSCODE_TOO_LONG') {
      throw e;
    }
  }

  // Test 6: Owner encryption and decryption
  const secretPasscode = 'MySecretPasscode@2026';
  const encrypted = encryptPasscodeForOwner(secretPasscode);
  if (!encrypted || encrypted === secretPasscode) throw new Error('Encryption failed');
  const decrypted = decryptPasscodeForOwner(encrypted);
  if (decrypted !== secretPasscode) throw new Error(`Decryption failed: expected ${secretPasscode}, got ${decrypted}`);

  // Test 7: Encryption empty/null cases
  if (encryptPasscodeForOwner('') !== null) throw new Error('Expected null for empty passcode');
  if (encryptPasscodeForOwner(null) !== null) throw new Error('Expected null for null passcode');
  if (decryptPasscodeForOwner('') !== null) throw new Error('Expected null for empty encrypted data');
  if (decryptPasscodeForOwner(null) !== null) throw new Error('Expected null for null encrypted data');
  if (decryptPasscodeForOwner('invalid:token') !== null) throw new Error('Expected null for malformed encrypted data');

  // Test 8: Passcode fingerprint generation and uniqueness
  const fp1 = computePasscodeFingerprint('aB3dE7gH');
  const fp2 = computePasscodeFingerprint('aB3dE7gH');
  const fp3 = computePasscodeFingerprint('aB3dE7gI');
  if (!fp1 || fp1.length !== 64) throw new Error(`Invalid fingerprint format: ${fp1}`);
  if (fp1 !== fp2) throw new Error('Fingerprint must be deterministic for identical passcodes');
  if (fp1 === fp3) throw new Error('Fingerprint must be unique for distinct passcodes');
  const bareSha256 = crypto.createHash('sha256').update('aB3dE7gH', 'utf8').digest('hex');
  if (fp1 === bareSha256) throw new Error('Fingerprint must be keyed HMAC-SHA256, not bare unsalted SHA-256');
  try {
    computePasscodeFingerprint('');
    throw new Error('Should have thrown on empty passcode for fingerprint');
  } catch (e: any) {
    if (e.message !== 'ROOM_PASSCODE_REQUIRED') throw e;
  }

  console.log('All tests passed!');
}

runTests().catch(console.error);
