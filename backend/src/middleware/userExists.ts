import { AppDataSource } from '@/database/db';

/**
 * A signed session token stays valid for 24 hours, even after the account behind it has been deleted.
 * authMiddleware therefore asks whether the user still exists. To keep that to roughly one cheap lookup
 * a minute per active user, a positive answer is remembered briefly; the entry is dropped as soon as
 * this process deletes the account, so the delay only matters for a deletion done by another process.
 * A "no" is never cached, and a failed lookup is an error (never an implicit "yes").
 */
const CONFIRMED_TTL_MS = 60_000;
const MAX_ENTRIES = 10_000;

const confirmedUntil = new Map<string, number>();

export async function userStillExists(userId: string, now: number = Date.now()): Promise<boolean> {
  const until = confirmedUntil.get(userId);
  if (until !== undefined && until > now) {
    return true;
  }
  confirmedUntil.delete(userId);

  const rows: unknown[] = await AppDataSource.query('SELECT 1 FROM usuarios WHERE id = $1', [userId]);
  if (rows.length === 0) {
    return false;
  }

  if (confirmedUntil.size >= MAX_ENTRIES) {
    for (const [id, expires] of confirmedUntil) {
      if (expires <= now) confirmedUntil.delete(id);
    }
    if (confirmedUntil.size >= MAX_ENTRIES) {
      confirmedUntil.clear();
    }
  }
  confirmedUntil.set(userId, now + CONFIRMED_TTL_MS);
  return true;
}

/** Forget a user right away (call after the account is deleted). */
export function forgetUser(userId: string): void {
  confirmedUntil.delete(userId);
}

/** For tests. */
export function clearUserExistsCache(): void {
  confirmedUntil.clear();
}
