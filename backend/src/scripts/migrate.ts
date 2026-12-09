/**
 * Runs database migrations without starting the server.
 *
 *   npm run migrate:status   # lists applied and pending migrations; changes nothing
 *   npm run migrate          # applies pending migrations (all in one transaction)
 *   npm run migrate:revert   # reverts the LAST applied migration
 *
 * Take a database backup/snapshot before `migrate` or `migrate:revert` on real data.
 * Prints migration names only, never connection strings.
 */
import dotenv from 'dotenv';
dotenv.config();

import { AppDataSource } from '@/database/db';

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'status';
  if (!['status', 'run', 'revert'].includes(command)) {
    throw new Error(`Unknown command "${command}". Use: status | run | revert`);
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');

  await AppDataSource.initialize();
  try {
    // Before the first migration run the control table does not exist yet (not an error).
    const [{ present }] = await AppDataSource.query("SELECT to_regclass('migraciones_typeorm') IS NOT NULL AS present");
    const executed: Array<{ name: string }> = present
      ? await AppDataSource.query('SELECT name FROM migraciones_typeorm ORDER BY id')
      : [];
    const executedNames = new Set(executed.map(row => row.name));
    const timestampOf = (name: string): number => Number(name.match(/(\d{13})$/)?.[1] ?? 0);
    const known = AppDataSource.migrations
      .map(migration => migration.name ?? migration.constructor.name)
      .sort((a, b) => timestampOf(a) - timestampOf(b));
    const pending = known.filter(name => !executedNames.has(name));

    if (command === 'status') {
      console.log(`Applied (${executed.length}):${executed.map(row => `\n  ✔ ${row.name}`).join('') || ' none'}`);
      console.log(`Pending (${pending.length}):${pending.map(name => `\n  ○ ${name}`).join('') || ' none'}`);
      return;
    }

    if (command === 'run') {
      const applied = await AppDataSource.runMigrations({ transaction: 'all' });
      console.log(applied.length ? `Applied: ${applied.map(m => m.name).join(', ')}` : 'Nothing to apply: schema is up to date.');
      return;
    }

    await AppDataSource.undoLastMigration({ transaction: 'all' });
    console.log('Reverted the last migration.');
  } finally {
    await AppDataSource.destroy();
  }
}

main().catch(error => {
  console.error('Migration command failed:', error.message);
  process.exit(1);
});
