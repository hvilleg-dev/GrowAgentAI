# Testing Guide

How the tests are organised and how to run them.

| Suite | Tool | Where | Needs |
|-------|------|-------|-------|
| Backend unit tests | Jest + ts-jest | `backend/tests/unit`, `backend/src/**/__tests__` | nothing |
| Backend integration tests | Jest + supertest | `backend/tests/integration` | a local PostgreSQL with pgvector (a disposable test database) |
| Web app tests | Vitest + Testing Library (jsdom) | `frontend/packages/web/src/**/*.test.{ts,tsx}` | nothing |
| End-to-end tests | Playwright | `frontend/packages/web/e2e` | the web app's dev server and Playwright browsers |

## Backend (Jest)

`backend/jest.config.js` defines **two Jest projects**:

- **`unit`** - pure logic with no database and no network: provider routing and configuration, rate limits,
  authentication helpers, the five-step phase parser.
- **`integration`** - the real Express application (built by `createApp()`) exercised over HTTP with supertest,
  against a real PostgreSQL database with pgvector. The AI provider is replaced by an in-process fake, so
  these tests need no API keys and make no network calls.

Run everything from `backend/`:

| Command | What it does |
|---------|--------------|
| `npm test` | Both projects, one after the other (`jest --runInBand`). Needs the test database |
| `npm run test:unit` | Unit project only. No database |
| `npm run test:integration` | Integration project only (`--runInBand`). Needs the test database |
| `npm run test:watch` | Unit project in watch mode |
| `npm run test:coverage` | Both projects with coverage and the thresholds below |
| `npm run test:db:up` | Starts a disposable PostgreSQL + pgvector with Docker (see below) |
| `npm run test:db:down` | Stops and removes that container |
| `npm run typecheck` | `tsc --noEmit` over the backend sources |

`npm run lint` and `npm run format` (ESLint and Prettier) are defined in `backend/package.json`, but no ESLint
configuration file is committed yet, so `lint` does not run today. `typecheck` is the static check CI uses.

### The test database

Integration tests **drop and recreate the `public` schema** of the database they connect to, so they must only
ever run against a disposable database. The harness (`backend/tests/setup/testDatabase.ts`) enforces this:

- It reads **`TEST_DATABASE_URL`** (never `DATABASE_URL`).
- The host must be local (`localhost`, `127.0.0.1`, `::1`, or `postgres`).
- The database name must **end in `_test`**.
- If the database cannot be reached, the run fails with an explanation; tests are never silently skipped.

The easiest way to get a matching database is the compose file in `backend/`:

```bash
cd backend
npm run test:db:up          # PostgreSQL 18 + pgvector on 127.0.0.1:55432, database growagentai_test (data kept in memory)
npm run test:integration
npm run test:db:down
```

When `TEST_DATABASE_URL` is not set, the default is the database that `test:db:up` starts:
`postgresql://postgres:test@127.0.0.1:55432/growagentai_test`.

To use your own local PostgreSQL with pgvector instead, create a database whose name ends in `_test` and set:

```bash
export TEST_DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/growagentai_test
```

(PowerShell: `$env:TEST_DATABASE_URL = "..."`.)

### Coverage

`npm run test:coverage` writes a report to `backend/coverage/` (text summary in the terminal, plus HTML and
`json-summary`). `jest.config.js` sets a global threshold of **68% statements, 68% lines, 68% functions and 50%
branches**, and the run fails if coverage falls below it. The thresholds are a ratchet: they are raised as
coverage grows and are not lowered to make a build pass. Migrations and `src/scripts` are excluded from coverage.

### Writing backend tests

- Test the real code. An assertion on a value the test declared itself proves nothing.
- Integration tests use the helpers in `backend/tests/helpers/testApp.ts`:
  `buildTestApp()` (initialises the test database and builds the real app around a `FakeProviderRouter`),
  `resetDatabase()` (empties every table, call it in `beforeEach`), `registerUser()` (creates a user through the
  public API and returns a token) and `bearer(token)`.
- `FakeProviderRouter` records the prompt context and history it receives, so tests can assert on them.

A minimal integration test looks like this (compare `backend/tests/integration/goals.test.ts`):

```typescript
import request from 'supertest';
import type { Express } from 'express';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, RegisteredUser } from '../helpers/testApp';

describe('Goals API', () => {
  let app: Express;
  let user: RegisteredUser;

  beforeAll(async () => {
    ({ app } = await buildTestApp());
  });
  beforeEach(async () => {
    await resetDatabase();
    user = await registerUser(app);
  });
  afterAll(async () => {
    await closeTestApp();
  });

  it('rejects a request without a token', async () => {
    const res = await request(app).get(`/api/goals/${user.id}`);
    expect(res.status).toBe(401);
  });

  it('lists the goals of the signed-in user', async () => {
    const res = await request(app).get(`/api/goals/${user.id}`).set(bearer(user.token));
    expect(res.status).toBe(200);
  });
});
```

See `backend/tests/README.md` for the same rules next to the tests.

## Web app (Vitest)

From `frontend/packages/web`:

```bash
npm install
npm test                    # Vitest in watch mode
npm test -- --run           # a single run, then exit (use this in scripts)
npm run test:ui             # Vitest UI in the browser
```

Tests live next to the code as `*.test.ts` / `*.test.tsx` (mostly in `__tests__` folders) and run in jsdom with
Testing Library; the shared setup is `src/test/setup.ts` and the configuration is `vitest.config.ts`.

For a type check of the web app:

```bash
npx tsc --noEmit -p tsconfig.app.json
```

## End-to-end tests (Playwright)

From `frontend/packages/web`:

```bash
npx playwright install      # once: downloads the browsers
npm run e2e                 # runs the specs in ./e2e
npm run e2e:ui              # Playwright UI
npm run e2e:headed          # visible browser
npm run e2e:debug           # step-by-step debugger
```

- `playwright.config.ts` starts the web app with `npm run dev` on http://localhost:5173 if it is not already
  running, and runs the specs in three projects: desktop Chrome, a Pixel 5 profile and an iPhone 12 profile.
- Set `E2E_URL` to point the tests at another address.
- The current spec is `e2e/ux-audit.spec.ts`, which checks the login page and the responsive layout.
- HTML reports, screenshots and traces are written under `playwright-report/`, `screenshots/` and
  `test-results/` in that folder.

## Continuous integration

`.github/workflows/ci.yml` runs on pushes and pull requests to `main` and `develop`. The `backend` job runs on
Node 18 and Node 22, with a `pgvector/pgvector:pg18` service container and `TEST_DATABASE_URL` pointing at it:

1. Install dependencies with pnpm and `--frozen-lockfile`.
2. `typecheck`.
3. `test:coverage` (unit and integration projects, with the coverage thresholds).
4. `build`.
5. A smoke test: starts the compiled server (`node start.js`) and checks that `/health` answers `"status":"ok"`.

Other workflows: `security-scan.yml` (dependency audit of the backend's production dependencies and a secret
scan), `deploy-lint.yml` (shellcheck for the files in `deploy/`) and `release.yml` (desktop installers, started
by hand). The web app's Vitest and Playwright suites are run locally.

## Best practices

1. Test behavior, not implementation.
2. Use descriptive test names.
3. Keep tests focused (arrange, act, assert).
4. Mock external dependencies (the AI providers are faked in the integration tests).
5. Cover edge cases and error responses, not only the happy path.
6. Run `npm run typecheck` and the unit tests before committing; run the integration tests when you change
   routes, controllers or migrations.

## Debugging a test

```bash
cd backend
# run one unit test file
npx jest tests/unit/providersConfig.test.ts --selectProjects unit

# run one integration test file (needs the test database)
npx jest tests/integration/health.test.ts --selectProjects integration --runInBand

# attach the Node inspector
node --inspect-brk node_modules/jest/bin/jest.js --selectProjects unit --runInBand
```

## References

- [Jest](https://jestjs.io/)
- [Supertest](https://github.com/ladjs/supertest)
- [Vitest](https://vitest.dev/)
- [Testing Library](https://testing-library.com/)
- [Playwright](https://playwright.dev/)

---

[Back to Docs](00_START_HERE.md)
