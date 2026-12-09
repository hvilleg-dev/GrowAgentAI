import { Client } from 'pg';
import { getTestDatabaseUrl } from './testDatabase';

/**
 * Runs once before the integration project. Verifies the database is reachable
 * (failing loudly if it is not), enables pgvector and starts from an empty schema.
 */
export default async function globalSetup(): Promise<void> {
  const url = getTestDatabaseUrl();
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });

  try {
    await client.connect();
  } catch (error) {
    throw new Error(
      'Integration tests need a Postgres test database but could not connect.\n' +
        `  URL: ${url.replace(/:[^:@/]+@/, ':****@')}\n` +
        '  Start one with `npm run test:db:up` (Docker) or set TEST_DATABASE_URL.\n' +
        `  Cause: ${(error as Error).message}`
    );
  }

  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
    await client.query('CREATE EXTENSION IF NOT EXISTS vector');
  } finally {
    await client.end();
  }
}
