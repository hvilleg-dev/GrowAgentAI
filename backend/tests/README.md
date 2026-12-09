# Backend tests

| Project | What it covers | Needs |
|---|---|---|
| `unit` (`tests/unit`, `src/**/__tests__`) | Pure logic: provider router/config, phase parser, JWT helpers | nothing |
| `integration` (`tests/integration`) | The real Express app over HTTP (supertest) against a real Postgres + pgvector | a test database |

```bash
npm run test:unit            # fast, no database
npm run test:db:up           # disposable Postgres on 127.0.0.1:55432 (Docker)
npm run test:integration     # fails loudly if the database is unreachable; never skips
npm run test:coverage        # both projects + coverage thresholds
npm run test:db:down
```

Rules for writing tests:

- **Test the real code.** A test that only asserts on values it declared itself proves nothing.
  No `try { ... } catch { expect(true) }` patterns.
- The AI provider is replaced by `FakeProviderRouter` (`tests/helpers/testApp.ts`): no network, no keys.
  It records the prompt context and history so tests can assert on them.
- Integration tests wipe the schema. The harness only accepts `TEST_DATABASE_URL` pointing at a local/CI host
  with a database name ending in `_test` (`tests/setup/testDatabase.ts`). Never point it at a real database.
- Use `resetDatabase()` in `beforeEach` and `registerUser()` to create users through the public API.
- Dates: session columns are `timestamp without time zone`; set times from JS, not the database `NOW()`.
- Coverage thresholds in `jest.config.js` are a ratchet: raise them as coverage grows, never lower them.
