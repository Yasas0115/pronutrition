// Password hashing with Node's built-in scrypt — no native deps to build on
// Windows (unlike bcrypt). Format: scrypt$<saltHex>$<hashHex>.
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export function hashPassword(plain: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(plain, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

// A person the owner has just added has no password yet — they choose it
// through an emailed invite link. Until then their stored hash is this marker,
// which is not in the scrypt format, so verifyPassword() can never match it.
const UNSET_PREFIX = 'unset$';

export function unsetPasswordHash(): string {
  return `${UNSET_PREFIX}${randomBytes(32).toString('hex')}`;
}

export function isPasswordUnset(stored: string): boolean {
  return stored.startsWith(UNSET_PREFIX);
}

export function verifyPassword(plain: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  const actual = scryptSync(plain, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
