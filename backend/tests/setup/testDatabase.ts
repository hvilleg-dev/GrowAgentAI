/**
 * Safety rails for the integration test database.
 *
 * Integration tests wipe and recreate the schema, so they must NEVER be pointed
 * at a real database. We therefore (1) read TEST_DATABASE_URL, never DATABASE_URL,
 * and (2) refuse anything that is not a local/CI host with a "_test" database name.
 */
export const DEFAULT_TEST_DATABASE_URL = 'postgresql://postgres:test@127.0.0.1:55432/growagentai_test';

const ALLOWED_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'postgres']);

export function getTestDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.TEST_DATABASE_URL || DEFAULT_TEST_DATABASE_URL;
  assertSafeTestDatabaseUrl(url);
  return url;
}

export function assertSafeTestDatabaseUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('TEST_DATABASE_URL is not a valid URL.');
  }

  const database = parsed.pathname.replace(/^\//, '');
  if (!ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `Refusing to run integration tests: database host "${parsed.hostname}" is not local. ` +
        'Tests drop and recreate the schema; use a disposable local/CI database (docker-compose.test.yml).'
    );
  }
  if (!/_test$/.test(database)) {
    throw new Error(
      `Refusing to run integration tests: database name "${database}" must end with "_test".`
    );
  }
}
