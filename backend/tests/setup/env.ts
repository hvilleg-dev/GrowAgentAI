import { getTestDatabaseUrl } from './testDatabase';

// Runs in every integration test file before any application module is imported.
// The app reads DATABASE_URL when src/database/db.ts is first loaded.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = getTestDatabaseUrl();
process.env.JWT_SECRET = 'integration-test-jwt-secret-0123456789abcdef';
process.env.LOG_LEVEL = 'error';

// No outbound calls and no real third-party credentials in tests.
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.SENTRY_DSN;
