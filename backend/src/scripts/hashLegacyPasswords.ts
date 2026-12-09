/**
 * One-off: replace plain-text passwords with scrypt hashes.
 *
 *   npm run hash-legacy-passwords             # dry run: prints counts only
 *   npm run hash-legacy-passwords -- --apply  # writes the hashes
 *
 * Take a database backup before running with --apply. Uses a plain pg connection
 * (no TypeORM), so it cannot trigger schema synchronization.
 * Prints counts only; never passwords or hashes.
 */
import dotenv from 'dotenv';
dotenv.config();

import { Client } from 'pg';
import { hashLegacyPasswords } from '@/services/legacyPasswordMigration';

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set');
  }

  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const result = await hashLegacyPasswords(async (sql, params) => (await client.query(sql, params as any[])).rows, { apply });
    console.log(
      `${apply ? 'APPLIED' : 'DRY RUN'}: ${result.totalUsers} users, ` +
        `${result.legacyUsers} with a plain-text password, ${result.migrated} migrated.`
    );
    if (!apply && result.legacyUsers > 0) {
      console.log('Re-run with --apply to hash them (take a backup first).');
    }
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error('Migration failed:', error.message);
  process.exit(1);
});
