/**
 * Password hashing.
 *
 * Argon2id with the OWASP-recommended parameters for this use case.
 * Plain-text passwords are never stored, logged or returned.
 */
import { hash, verify } from '@node-rs/argon2';

/**
 * Argon2id.
 *
 * The identifier is written out rather than imported as a constant enum, so the
 * module stays compatible with `isolatedModules`.
 */
const ARGON2ID = 2;

const OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 19_456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
} as const;

export async function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  if (!storedHash || !password) return false;
  try {
    return await verify(storedHash, password);
  } catch {
    return false;
  }
}

/** Minimum accepted password strength. */
export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < 10) {
    return 'Your password must be at least 10 characters long.';
  }
  if (password.length > 200) {
    return 'Your password must be 200 characters or fewer.';
  }
  if (/^\s+$/.test(password)) {
    return 'Your password cannot be only spaces.';
  }
  if (!/[a-zA-Z]/.test(password)) {
    return 'Your password must contain at least one letter.';
  }
  if (!/[0-9]/.test(password)) {
    return 'Your password must contain at least one number.';
  }
  return null;
}

/** Index numbers are stored upper-case and stripped of surrounding spaces. */
export function normaliseIndexNumber(value: string): string {
  return value.trim().toUpperCase();
}
