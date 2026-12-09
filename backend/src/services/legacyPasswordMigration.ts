import { hashPassword } from '@/utils/password';

/** Minimal query function so this works with TypeORM's DataSource.query and with a pg Client. */
export type QueryFn = (sql: string, params?: unknown[]) => Promise<any[]>;

export interface LegacyPasswordMigrationResult {
  totalUsers: number;
  /** Users whose password is still stored in plain text. */
  legacyUsers: number;
  /** Users migrated by this run (0 in dry-run mode). */
  migrated: number;
}

/**
 * Replaces plain-text passwords with scrypt hashes, in place.
 *
 * - Idempotent: rows that already hold a hash are never touched.
 * - Safe against races: each update only applies if the row still holds the same
 *   plain-text value (a login that upgraded the row in the meantime wins).
 * - Never logs or returns passwords or hashes, only counts.
 * - Dry run unless `apply` is true.
 *
 * Logins also upgrade a user's row transparently, so running this is optional; it
 * removes the plain-text values of accounts that have not logged in since the fix.
 */
export async function hashLegacyPasswords(query: QueryFn, options: { apply: boolean }): Promise<LegacyPasswordMigrationResult> {
  const [{ total }] = await query('SELECT COUNT(*)::int AS total FROM usuarios');
  const legacy = await query(`SELECT id, "passwordHash" FROM usuarios WHERE "passwordHash" NOT LIKE 'scrypt$%'`);

  let migrated = 0;
  if (options.apply) {
    for (const row of legacy) {
      const hashed = await hashPassword(row.passwordHash);
      // The UPDATE is wrapped in a CTE that ends in a SELECT so every driver returns the
      // same shape (TypeORM answers a bare UPDATE ... RETURNING with [rows, count]).
      const updated = await query(
        `WITH changed AS (
           UPDATE usuarios SET "passwordHash" = $1 WHERE id = $2 AND "passwordHash" = $3 RETURNING id
         ) SELECT id FROM changed`,
        [hashed, row.id, row.passwordHash]
      );
      migrated += updated.length;
    }
  }

  return { totalUsers: Number(total), legacyUsers: legacy.length, migrated };
}
