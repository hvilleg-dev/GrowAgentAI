# GrowAgentAI - Installation Guide

How to set up GrowAgentAI for local development. Production runs differently (a systemd unit behind a reverse
proxy, not Docker): see [Deployment](08_DEPLOYMENT.md) and [`deploy/README.md`](../deploy/README.md).

## Prerequisites

- **Git**
- **Node.js 18 or newer** (CI tests Node 18 and 22) and **npm 9+**. pnpm also works: the repository's lockfile
  is pnpm's (`pnpm-lock.yaml`), and CI and production install with pnpm 10 and `--frozen-lockfile`. With npm,
  dependency versions are resolved fresh.
- **PostgreSQL with the [pgvector](https://github.com/pgvector/pgvector) extension.** Production and CI use
  PostgreSQL 18. Use pgvector 0.5 or newer (a migration creates an HNSW index). A free
  [Neon](https://neon.tech) database also works.
- **An OpenAI API key.** It is required for the coach's replies and for the embeddings used by knowledge retrieval.
  An Anthropic key is optional.
- **Docker** is only needed if you want the disposable test database described in the [Testing Guide](07_TESTING.md).

## Step 1: Clone the repository

```bash
git clone https://github.com/hvilleg-dev/GrowAgentAI.git
cd GrowAgentAI
```

## Step 2: Prepare the database

Create an empty PostgreSQL database that has the `vector` extension available. You do not create tables by
hand: the schema is created by migrations (see [Migrations](#migrations)).

### Option A: Neon

Create a project at [neon.tech](https://neon.tech) and copy its connection string. It looks like
`postgresql://USER:PASSWORD@HOST/DBNAME?sslmode=require`; use it as `DATABASE_URL`, changing `sslmode=require` to `sslmode=verify-full` so the server's certificate is verified (Neon recommends it).

### Option B: local PostgreSQL

Install PostgreSQL and the pgvector extension (see the pgvector README for your platform), then:

```bash
createdb growagentai
psql growagentai -c "CREATE EXTENSION IF NOT EXISTS vector;"
```

Your `DATABASE_URL` will be similar to `postgresql://user:password@localhost:5432/growagentai`.

## Step 3: Configure and install the backend

All backend commands run from `backend/`.

```bash
cd backend
npm install                    # or: pnpm install

cp .env.example .env           # Windows PowerShell: Copy-Item .env.example .env
```

The backend reads **`backend/.env`** only (it is loaded from the folder where you start the server). A file
named `.env.local` is not read. `.env` is ignored by git; never commit it.

Open `backend/.env` and set at least:

| Variable | What to put |
|----------|-------------|
| `DATABASE_URL` | The connection string from Step 2 |
| `JWT_SECRET` | A long random string: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `OPENAI_API_KEY` | Your OpenAI key (needed for chat) |

`CORS_ORIGIN` is already `http://localhost:5173` in the template, which is the address of the web app's
dev server. The complete list of variables is in [Environment variables](#environment-variables).

## Step 4: Start the backend

```bash
npm run dev
```

`npm run dev` starts the API with ts-node (no build step). On start it connects to the database and applies any
pending migrations. A healthy start prints lines like:

```
✅ Database initialized
✅ Applied 2 migration(s): ...        (or: Database schema is up to date)
✅ GrowAgentAI Backend running on http://localhost:3000
```

Check it from another terminal:

```bash
curl http://localhost:3000/health
# {"status":"ok", ...}
```

The backend listens on **port 3000** (`PORT`) and binds to `localhost`, so it is reachable only from the
same machine.

## Step 5: Start the web app

In a second terminal:

```bash
cd frontend/packages/web
```

Create the file `frontend/packages/web/.env.development.local` with this single line, so the dev server
talks to your local backend (this file overrides `.env.development` and is ignored by git):

```env
VITE_API_URL=http://localhost:3000
```

Then install and run:

```bash
npm install                    # if npm reports peer-dependency conflicts: npm install --legacy-peer-deps
npm run dev
```

The web app is served at **http://localhost:5173**. Open it, choose to register, and create your own user.
There is no pre-created demo account.

## Migrations

The database schema changes only through TypeORM migrations. Run these from `backend/`:

```bash
npm run migrate:status     # lists applied and pending migrations; changes nothing
npm run migrate            # applies pending migrations (all in one transaction)
npm run migrate:revert     # reverts only the LAST applied migration
```

- Pending migrations are also applied automatically when the server starts. Set `DB_RUN_MIGRATIONS=false` in
  `backend/.env` to connect without migrating.
- The first migration (the baseline) cannot be reverted.
- Take a database backup or snapshot before running `migrate` or `migrate:revert` against a database that holds
  real data.

## Knowledge base (optional)

Coaching knowledge is retrieved from a `knowledge_chunks` table in PostgreSQL. The source corpus is not
distributed in this repository. If you have one, load it manually from `backend/`:

```bash
npm run seed:kb
```

- Set `GROW_KB_SOURCE_PATH` (a folder with `es/` and `en/` subfolders), `OPENAI_API_KEY` and `DATABASE_URL` as
  environment variables of the shell that runs the command: the script reads the process environment and
  does not load `backend/.env` itself.
- The script calls OpenAI to create the embeddings.
- It is a maintenance task, not part of setup. Never run it against a production database without a backup.

`npm run seed` does not exist as a working command, and no sample users are created.

## Environment variables

Backend (`backend/.env`; the template is [`backend/.env.example`](../backend/.env.example)):

| Variable | Default | Notes |
|----------|---------|-------|
| `DATABASE_URL` | none | **Required.** PostgreSQL connection string |
| `JWT_SECRET` | none | Signs login tokens. **Required** unless `NODE_ENV` is explicitly `development` or `test`: with any other value (or none) the server refuses to start unless it has at least 32 characters |
| `OPENAI_API_KEY` | none | **Required for chat** and for retrieval embeddings |
| `OPENAI_MODEL` | `gpt-6-luna` | Primary chat model |
| `OPENAI_REASONING_EFFORT` | `none` | Reasoning effort for the primary model |
| `OPENAI_MAX_COMPLETION_TOKENS` | `2048` | Maximum tokens per reply |
| `OPENAI_PROMPT_CACHE` | unset (off) | `explicit` sends the coach's fixed system prompt as a cache breakpoint, so the API reuses it on every turn instead of re-reading about 4,000 tokens. Any other value leaves it off |
| `TURN_ANALYSIS_MODE` | unset (off) | `close` reads a session once when it is closed and stores up to 2 proposed commitments and 1 proposed learning (`status: proposed`) for the person to accept or discard. Needs the classifier model; skipped for sessions with a safety reply, too short, already analysed, or when the monthly AI budget is used up. Any other value leaves it off |
| `OPENAI_FALLBACK_MODEL` | `gpt-6.1-terra` | Second OpenAI model (about 10 times the primary price per token), tried only when the primary fails. An empty value disables it |
| `OPENAI_FALLBACK_REASONING_EFFORT` | `none` | Reasoning effort for the fallback model |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | none | Optional. Anthropic is used only when **both** are set |
| `PORT` | `3000` | API port |
| `NODE_ENV` | none | `development`, `production` or `test`. Set it explicitly: an unset or unrecognised value is treated as production by the `JWT_SECRET` check |
| `LOG_LEVEL` | `info` | `error`, `warn`, `info` or `debug` |
| `CORS_ORIGIN` | none | One extra allowed browser origin (`http://localhost:3000`, `http://localhost:5173` and the project's own deployed addresses are always allowed) |
| `TRUST_PROXY` | `loopback` | Where the client IP comes from when the API runs behind a reverse proxy that sends `X-Forwarded-For` (a hop count such as `1`, `true`/`false`, or a subnet) |
| `RATE_LIMIT_IP_PER_MINUTE` | `300` | Requests per client IP per minute |
| `RATE_LIMIT_USER_PER_MINUTE` | `120` | Requests per signed-in user per minute |
| `CHAT_MAX_PER_MINUTE` | `10` | Chat messages per user per minute |
| `CHAT_MAX_PER_DAY` | `200` | Chat messages per user per 24 hours |
| `DB_RUN_MIGRATIONS` | on | Set to `false` to skip the automatic migration at startup |
| `SENTRY_DSN` | none | Optional error tracking |
| `GROW_PROMPTS_PATH` | `backend/base_conocimientos` | Folder with `system_prompt_es.md` / `system_prompt_en.md` |
| `GROW_KB_SOURCE_PATH` | none | Source corpus for the manual `seed:kb` script only |

`backend/.env.example` also lists GitHub OAuth and `FRONTEND_URL` entries; the current backend code does not
read them, so they can be left as they are.

Web app (`frontend/packages/web`; see its `.env.example`):

| Variable | Notes |
|----------|-------|
| `VITE_API_URL` | Backend address. For local development: `http://localhost:3000` in `.env.development.local` |
| `VITE_SENTRY_DSN` | Optional |
| `VITE_APP_NAME`, `VITE_APP_VERSION` | Display metadata |

## Docker files

The repository contains a `Dockerfile` and `docker-compose*.yml` files. They are not the supported way to
run GrowAgentAI: the backend binds to `localhost`, so a port published from a container is not reachable from
outside it, and production does not use Docker. Use the steps above for development. The only Docker file
this documentation relies on is `backend/docker-compose.test.yml`, which starts a disposable test database
(see the [Testing Guide](07_TESTING.md)).

## Having trouble?

See [Troubleshooting](12_TROUBLESHOOTING.md) for the common problems (database connection, missing pgvector,
port in use, CORS, chat not answering).

## Next steps

- [Quick Start](02_QUICK_START.md) - the commands on one page
- [Architecture](03_ARCHITECTURE.md) - how the system fits together
- [Testing Guide](07_TESTING.md) - run the test suites
- [Deployment](08_DEPLOYMENT.md) - how production is deployed

---

[Back to Docs](00_START_HERE.md)
