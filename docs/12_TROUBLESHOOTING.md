# Troubleshooting Guide

Common problems and fixes, using the real commands of the project. Backend commands run from `backend/`; web app
commands run from `frontend/packages/web/`. For setup details see the [Installation Guide](01_INSTALLATION.md).

## Quick checks

```bash
# Is the backend up? (backend default port is 3000; /api/health answers too)
curl http://localhost:3000/health          # expected: {"status":"ok", ...}

# Which migrations are applied or pending? (from backend/)
npm run migrate:status
```

The web app dev server is http://localhost:5173. Backend logs appear in the terminal that runs `npm run dev`
(in production: `journalctl --user -u growagent-backend -n 100 --no-pager`).

## Starting the backend

### "Cannot find module" or other errors right after cloning

Dependencies are missing or the command ran from the wrong folder.

```bash
cd backend
rm -rf node_modules
npm install              # or: pnpm install
npm run dev
```

### The settings in `.env` are ignored

The backend reads only `backend/.env`, from the folder where it is started. Check that the file is named `.env`
(not `.env.local`), is in `backend/`, and that you start the backend from `backend/`. Restart the backend after
editing it.

### "JWT_SECRET must be set to a random value of at least 32 characters in production"

With `NODE_ENV=production` the server refuses to start without a strong `JWT_SECRET`. Set one in `backend/.env`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

For local development, keep `NODE_ENV=development`.

### "Port 3000 is already in use" (`EADDRINUSE`)

Another process is using the port. Either stop it, or choose another port in `backend/.env` (`PORT=3001`) and
update the web app to match (`VITE_API_URL=http://localhost:3001` in `.env.development.local`).

```bash
# find the process: macOS / Linux
lsof -i :3000
# Windows (PowerShell or cmd)
netstat -ano | findstr :3000
```

## Database

### Connection refused (`ECONNREFUSED 127.0.0.1:5432`)

PostgreSQL is not running or `DATABASE_URL` points to the wrong host, port or database.

```bash
pg_isready                                  # is a local server accepting connections?
psql "$DATABASE_URL" -c "SELECT 1;"         # does the URL in your environment work?
```

Start PostgreSQL, or correct `DATABASE_URL` in `backend/.env`. For a hosted database such as Neon, use the
connection string as the provider gives it, with `sslmode=verify-full` in place of `sslmode=require`; hosted
databases that require TLS need one of them, and `verify-full` also checks the server's certificate.

### `extension "vector" is not available` or `type "vector" does not exist`

The database does not have the pgvector extension. Install pgvector for your PostgreSQL version (see the
[pgvector README](https://github.com/pgvector/pgvector)), then enable it in the database:

```bash
psql growagentai -c "CREATE EXTENSION IF NOT EXISTS vector;"
```

This needs a role that may create extensions. On Neon the extension is available.

### "Baseline migration refused to run: the database has only part of the schema"

The target database already contains some, but not all, of the application's tables, and the first migration
will not guess how to complete them. Point `DATABASE_URL` at a new, empty database (for example create another
one with `createdb growagentai_dev`) and start the backend again. Do not edit tables by hand.

### `relation "..." does not exist` or `column "..." does not exist`

The schema is behind the code. Check and apply the migrations:

```bash
npm run migrate:status      # lists Applied and Pending migrations
npm run migrate             # applies the pending ones (all in one transaction)
```

Pending migrations are applied automatically when the backend starts, unless `DB_RUN_MIGRATIONS=false` is set.
If a migration fails, none of the pending ones are applied; fix the cause shown in the error and run it again.
Take a backup or snapshot before migrating a database that holds real data. `npm run migrate:revert` reverts only
the last migration, and the first (baseline) migration cannot be reverted.

### "DATABASE_URL is not set"

Printed by the migration commands when `backend/.env` is missing or has no `DATABASE_URL`. See
"The settings in `.env` are ignored" above.

## Running the tests

### "Integration tests need a Postgres test database but could not connect"

The integration project needs a database it may wipe. Start the disposable one (Docker must be running) or point
`TEST_DATABASE_URL` at your own:

```bash
npm run test:db:up
npm run test:integration
npm run test:db:down
```

### "Refusing to run integration tests: ..."

The safety checks accepted nothing: `TEST_DATABASE_URL` must use a local host (`localhost`, `127.0.0.1`, `::1`
or `postgres`) and a database name that ends in `_test`. See the [Testing Guide](07_TESTING.md).

### `npm test` fails but `npm run test:unit` passes

`npm test` also runs the integration project, which needs the test database. Start it with
`npm run test:db:up`, or run only the unit tests.

## API and requests

### The browser reports a CORS error

The backend only accepts browser requests from `http://localhost:3000`, `http://localhost:5173`, the project's
deployed web addresses and the single origin in `CORS_ORIGIN`. If the dev server picked another port (for
example 5174 because 5173 was busy), set it exactly, without a trailing slash, and restart the backend:

```env
CORS_ORIGIN=http://localhost:5174
```

### 429 "Demasiadas solicitudes, intenta más tarde"

A rate limit was reached. The response includes `retryAfter` (seconds). Wait and retry. Limits are per client IP
(default 300 per minute), per signed-in user (120 per minute), per user for chat messages (10 per minute and 200
per day), plus limits on sign-in and registration attempts. The first four can be changed with
`RATE_LIMIT_IP_PER_MINUTE`, `RATE_LIMIT_USER_PER_MINUTE`, `CHAT_MAX_PER_MINUTE` and `CHAT_MAX_PER_DAY` in
`backend/.env`. Counters live in memory, so restarting the backend clears them.

When the backend runs behind a reverse proxy and many different users hit the limit together, the proxy's address
is being used as the client address: set `TRUST_PROXY` (see [Deployment](08_DEPLOYMENT.md#backend-configuration)).

### 400 "message must be text of at most 5000 characters"

The chat message is too long. Send a shorter message.

### 500 errors

Read the backend log (the terminal, or `journalctl` in production). The same lines are written to
`backend/logs/combined.log` and `backend/logs/error.log`. For more detail set `LOG_LEVEL=debug` in `backend/.env`
and restart. In `NODE_ENV=development`, database queries are logged as well.

## Web app

### Blank page, or "Failed to fetch" / network errors

1. Open the browser console (F12) and the Network tab and look at the failing request.
2. Check that the backend answers: `curl http://localhost:3000/health`.
3. The app calls the address in `VITE_API_URL`. For a local backend, create
   `frontend/packages/web/.env.development.local` containing `VITE_API_URL=http://localhost:3000`.
4. Restart `npm run dev`: Vite reads the `.env` files only when it starts.
5. If the Network tab shows a CORS error, see "The browser reports a CORS error" above.

### `npm install` reports peer-dependency conflicts

```bash
npm install --legacy-peer-deps      # the same flag the Vercel build uses
```

### Styling looks broken or stale

Stop the dev server, clear Vite's cache and start it again, then hard-refresh the browser
(Ctrl+Shift+R, or Cmd+Shift+R on macOS):

```bash
rm -rf node_modules/.vite
npm run dev
```

### Port 5173 is in use

Vite starts on the next free port (for example 5174) and prints it. Open that address and add it to
`CORS_ORIGIN` as described above, or free port 5173.

## Chat and coaching

### The coach does not answer, or the chat shows an error

Check the backend log for these lines:

- `Provider openai skipped: disabled or missing apiKey/model` at startup: `OPENAI_API_KEY` is missing in
  `backend/.env`. Set it and restart the backend. Without a configured provider the chat request fails.
- `provider_fallback: ... failed, trying next provider`: a provider call failed (an invalid key, no quota, or a
  model name that your account cannot use) and the next provider was tried. Check the key and the usage limits
  in your OpenAI account, and the model names in `OPENAI_MODEL` and `OPENAI_FALLBACK_MODEL`. When every
  provider fails, the chat request returns an error status (typically 502 with code `PROVIDER_ERROR`).
- Anthropic is not used even though a key is set: it is registered only when both `ANTHROPIC_API_KEY` and
  `ANTHROPIC_MODEL` are set.

Replies are returned in one piece when the model has finished, so a long reply appears all at once.

### Replies are cut short

The reply length is capped by `OPENAI_MAX_COMPLETION_TOKENS` (default 2048). Raise it in `backend/.env` and
restart the backend.

### The coach does not use the knowledge base

Retrieval reads the `knowledge_chunks` table. It is empty until chunks are loaded with `npm run seed:kb`, which
is a manual task that needs a source corpus (see the [Installation Guide](01_INSTALLATION.md#knowledge-base-optional));
the coach still answers without it. If the backend log shows `Knowledge search failed`, check that the
migrations are applied (`npm run migrate:status`) and that the pgvector extension is enabled.

### Messages are not saved

Look for database errors in the backend log, then check the connection and the schema:

```bash
npm run migrate:status
```

## Authentication

### "Invalid credentials" when signing in

Check the email and the password (the email is not case-sensitive). There is no pre-created demo account:
register a user in the web app. On a local development database you can always register a new one.

### 401 "Invalid token" or you are signed out

Session tokens are valid for 24 hours. Sign in again. If it keeps happening, clear the site's stored data in the
browser (F12, Application, Local Storage) and sign in again. Changing `JWT_SECRET` signs everyone out.

### Two-factor code is rejected

Codes come from an authenticator app (TOTP) and depend on the device clock: make sure the phone's time is
set automatically. The second step must be completed within 5 minutes of the password step; otherwise sign in
again.

## Production server

For the deployed backend (systemd user unit, see [`deploy/README.md`](../deploy/README.md)):

```bash
systemctl --user status growagent-backend
journalctl --user -u growagent-backend -n 100 --no-pager
curl -fsS http://localhost:3000/health
systemctl --user restart growagent-backend
```

If a deployment misbehaves, follow the rollback steps in [`deploy/README.md`](../deploy/README.md#rollback). The
deployment script prints them when a step fails. Take a database snapshot before reverting any migration.

## Getting more help

1. Search the [FAQ](11_FAQ.md) and the [documentation index](00_START_HERE.md).
2. Search or open a [GitHub issue](https://github.com/hvilleg-dev/GrowAgentAI/issues). Include your Node version
   (`node -v`), the command you ran, and the relevant log lines. Remove API keys, tokens, passwords and
   connection strings first.
3. For a security problem, follow [SECURITY.md](../SECURITY.md) instead of opening a public issue.

---

[Back to Docs](00_START_HERE.md) | [FAQ](11_FAQ.md)
