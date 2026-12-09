import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash, ScryptOptions } from 'crypto';

/**
 * Password hashing with scrypt (Node built-in, memory-hard, non-blocking).
 *
 * Stored format: scrypt$N$r$p$<salt base64>$<hash base64>
 * The cost parameters are stored with each hash so they can be raised later;
 * verifyPassword() reports `needsRehash` when a stored hash uses weaker parameters.
 *
 * Rows created before hashing was introduced hold the password in plain text.
 * They are recognised by the missing "scrypt$" prefix, verified in constant time,
 * and reported with `needsRehash: true` so the caller can upgrade them on login.
 */

const PREFIX = 'scrypt$';
const COST = { N: 32768, r: 8, p: 1 }; // ~32 MiB and ~100 ms per hash
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const MAX_MEMORY = 128 * 1024 * 1024;

/** Longest password we accept. Bounds the CPU/memory an attacker can make us spend. */
export const MAX_PASSWORD_LENGTH = 1024;

function derive(password: string, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> {
  const options: ScryptOptions = { N, r, p, maxmem: MAX_MEMORY };
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, KEY_LENGTH, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

export function isPasswordHashed(stored: string | null | undefined): boolean {
  return typeof stored === 'string' && stored.startsWith(PREFIX);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const key = await derive(password, salt, COST.N, COST.r, COST.p);
  return `${PREFIX}${COST.N}$${COST.r}$${COST.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

/** Constant-time string comparison (digests first, so lengths never leak). */
function constantTimeEqual(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}

export interface PasswordCheck {
  valid: boolean;
  /** The stored value is legacy plain text or uses outdated parameters. */
  needsRehash: boolean;
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<PasswordCheck> {
  if (typeof stored !== 'string' || stored.length === 0) {
    return { valid: false, needsRehash: false };
  }

  if (!isPasswordHashed(stored)) {
    const valid = constantTimeEqual(password, stored);
    return { valid, needsRehash: valid };
  }

  const parts = stored.slice(PREFIX.length).split('$');
  if (parts.length !== 5) return { valid: false, needsRehash: false };

  const [nText, rText, pText, saltText, hashText] = parts;
  const N = Number(nText);
  const r = Number(rText);
  const p = Number(pText);
  if (![N, r, p].every(Number.isInteger)) return { valid: false, needsRehash: false };

  const expected = Buffer.from(hashText, 'base64');
  let actual: Buffer;
  try {
    actual = await derive(password, Buffer.from(saltText, 'base64'), N, r, p);
  } catch {
    return { valid: false, needsRehash: false };
  }

  const valid = expected.length === actual.length && timingSafeEqual(expected, actual);
  const weaker = N < COST.N || r < COST.r || p < COST.p;
  return { valid, needsRehash: valid && weaker };
}

const DUMMY_SALT = Buffer.alloc(SALT_LENGTH, 7);

/**
 * Spend the same time as a real verification. Call it when the account does not
 * exist so response time does not reveal which emails are registered.
 */
export async function burnPasswordCheck(password: string): Promise<void> {
  await derive(password, DUMMY_SALT, COST.N, COST.r, COST.p);
}
