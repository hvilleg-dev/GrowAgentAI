# Deployment Guide

How GrowAgentAI is deployed to production, and the configuration the backend needs there.

**The real production runbook is [`deploy/README.md`](../deploy/README.md).** It describes the server layout, the
deployment script, the first switch to compiled code, rollback and the planned Node upgrade. This page is a short
overview plus the generic configuration guidance; when the two differ, `deploy/README.md` wins.

## How production runs

| Part | How it runs |
|------|-------------|
| Backend | A systemd **user** unit (`deploy/growagent-backend.service`) that runs the compiled build with `node start.js` from `backend/`. It restarts automatically. It is **not** run with Docker |
| Port | `3000`, bound to `localhost` only. The API is not reachable from outside the machine except through the reverse proxy |
| Reverse proxy | Caddy terminates HTTPS and forwards to `localhost:3000` (an example site block is in `deploy/Caddyfile.growagentai.example`; it is documentation, Caddy itself is managed on the server) |
| Database | Neon PostgreSQL with the pgvector extension |
| Secrets | `backend/.env` on the server, loaded by the unit through `EnvironmentFile=`; never committed |
| Web app | Vercel, built from `main` (see [Web app on Vercel](#web-app-on-vercel)) |

The repository also contains a `Dockerfile` and `docker-compose*.yml` files. They are not the supported way to
deploy: production does not use them, and a port published from a container cannot reach a backend that listens
only on `localhost`.

## Deploying the backend

The deployment is run **on the server**, as the unprivileged service user, from the repository checkout:

```bash
cd ~/GrowAgentAI
deploy/deploy.sh --dry-run     # prints every step, changes nothing
deploy/deploy.sh               # the deployment
```

In order, `deploy/deploy.sh`:

1. Runs pre-flight checks (not root, required tools, checkout on `main` with no local changes to tracked files,
   `backend/.env` present).
2. Updates the code with `git pull --ff-only`.
3. Installs dependencies with a pinned pnpm and the frozen lockfile.
4. Builds the TypeScript (`npm run build`) into a new `dist` folder and swaps it in, keeping the previous build.
5. Shows `npm run migrate:status` and applies pending migrations only after a backup confirmation.
6. Restarts the unit and waits for `/health` to answer `"status":"ok"`.

If a step fails, the script stops and prints the rollback steps. Options, environment overrides, the first-time
switch from ts-node to compiled code and the full rollback procedure are in
[`deploy/README.md`](../deploy/README.md) (see its sections on deploying and on rollback).

Operating the service:

```bash
systemctl --user status growagent-backend
journalctl --user -u growagent-backend -f        # logs
curl -fsS http://localhost:3000/health           # {"status":"ok", ...}
```

## Backend configuration

The backend reads `backend/.env` (loaded by the unit's `EnvironmentFile=`). The template is
[`backend/.env.example`](../backend/.env.example); [Installation](01_INSTALLATION.md#environment-variables) lists
every variable. For production:

| Variable | Notes |
|----------|-------|
| `NODE_ENV` | `production` |
| `JWT_SECRET` | **Required.** At least 32 characters, random. Unless `NODE_ENV` is explicitly `development` or `test`, the server refuses to start otherwise. Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `DATABASE_URL` | **Required.** Connection string of the Neon database (use `sslmode=verify-full` so the server's certificate is verified) |
| `OPENAI_API_KEY` | **Required** for the coach's replies and for retrieval embeddings. Models default to `gpt-6-luna` with `gpt-6.1-terra` as fallback (`OPENAI_MODEL`, `OPENAI_FALLBACK_MODEL`) |
| `CORS_ORIGIN` | The origin of the web app when it is served from an address other than the ones the backend already allows |
| `TRUST_PROXY` | Needed when the backend runs behind a proxy that forwards `X-Forwarded-For`, so rate limits see the real client address. The default, `loopback`, fits a proxy on the same machine (as with Caddy here). It accepts a hop count (`1`), `true`/`false`, or a subnet (`10.0.0.0/8`). Set it to match your topology |
| `PORT` | `3000` by default |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | Optional. Anthropic is registered only when both are set |
| `SENTRY_DSN` | Optional error tracking |
| `RATE_LIMIT_IP_PER_MINUTE`, `RATE_LIMIT_USER_PER_MINUTE`, `CHAT_MAX_PER_MINUTE`, `CHAT_MAX_PER_DAY` | Optional request budgets (defaults 300, 120, 10 and 200) |

Keep exactly one `backend/.env`, readable only by the service user (`chmod 600`). The backend runs as a single
instance, and its rate-limit counters are kept in the process's memory (a restart clears them).

## Database and migrations

- The schema changes only through TypeORM migrations in `backend/src/database/migrations`.
- Pending migrations are applied when the backend starts (all in one transaction); set `DB_RUN_MIGRATIONS=false`
  to skip that. `deploy/deploy.sh` applies them first, so a failing migration stops the deployment while the
  previous build keeps serving.
- **Take a database snapshot (a Neon branch or snapshot) before applying migrations to real data.**
- From `backend/`: `npm run migrate:status` lists applied and pending migrations, `npm run migrate` applies
  them, and `npm run migrate:revert` reverts only the last one. Revert deliberately: a revert can drop data.
- Applied migrations are not rolled back when you roll back the code; each rollback of the database is a
  separate, deliberate decision (see "Rollback" in [`deploy/README.md`](../deploy/README.md#rollback)).
- The knowledge-base loader (`npm run seed:kb`) is a manual maintenance task. Do not run it against the
  production database without a backup.

## Web app on Vercel

The web app (`frontend/packages/web`) is a static Vite build hosted on Vercel, which builds `main`
automatically; it is not part of `deploy/deploy.sh`. `frontend/packages/web/vercel.json` holds the build
settings: install with `npm install --legacy-peer-deps`, build with `npm run build` (`vite build`), publish the
`dist` folder, and rewrite all non-asset paths to `index.html` so client-side routes work.

The address of the API the app talks to is the build-time variable `VITE_API_URL`. If you host the web app
somewhere else, set it to your API's HTTPS address and add the web app's origin to the backend's
`CORS_ORIGIN`.

To check a production build locally:

```bash
cd frontend/packages/web
npm run build
npm run preview
```

## Pre-deployment checklist

- [ ] CI is green on the commit to deploy (`typecheck`, unit and integration tests with coverage, build and
      the compiled-server smoke test): see [Testing](07_TESTING.md#continuous-integration)
- [ ] `backend/.env` on the server has `NODE_ENV=production`, a `JWT_SECRET` of 32+ characters,
      `DATABASE_URL`, `OPENAI_API_KEY` and, if needed, `CORS_ORIGIN` and `TRUST_PROXY`
- [ ] A Neon snapshot or branch exists if the deployment includes pending migrations
- [ ] `deploy/deploy.sh --dry-run` looks right
- [ ] After the deployment: `/health` answers through the public HTTPS address, then sign in and send one chat
      message from the web app

## Related

- [`deploy/README.md`](../deploy/README.md) - the production runbook
- [Installation](01_INSTALLATION.md) - local development setup
- [Troubleshooting](12_TROUBLESHOOTING.md)
- [Security](09_SECURITY.md)

---

[Back to Docs](00_START_HERE.md)
