# Deployment (production backend)

How the GrowAgentAI backend is deployed and operated. Everything in this folder is run **on the server**
as the service user; nothing here is executed by CI and nothing touches the production database by itself.

> **Resumen (ES).** Producción no usa Docker: el backend corre como unidad **systemd de usuario**
> (`growagent-backend.service`) en el puerto **3000**, detrás de Caddy, con Neon como base de datos.
> `deploy/deploy.sh` hace: `git pull --ff-only` → instalar dependencias → `npm run build` →
> migraciones → reiniciar la unidad → comprobar `/health`. Úsalo con `--dry-run` primero. Las migraciones
> pendientes exigen un snapshot de Neon previo (`--confirm-backup`). La sección
> [Cambio único a código compilado](#one-time-switch-from-ts-node-to-compiled-code) explica el primer
> despliegue, [Rollback](#rollback) cómo volver atrás y
> [Node 18 → 22](#upgrading-production-from-node-18-to-node-22-lts) la actualización pendiente de Node.
> Los scripts `DEPLOY.sh`, `DEPLOY_FREE.sh` y `deploy_oracle_vm.sh` se eliminaron: describían Railway y Docker en
> el puerto 3001, que no es como corre producción (siguen en el historial de git).

## What production looks like

| Item | Value |
|---|---|
| Host | Oracle VM (Ubuntu), user `ubuntu` |
| Code | `/home/ubuntu/GrowAgentAI` (git clone of `origin`, branch `main`); backend in `./backend` |
| Process | systemd **user** unit `growagent-backend.service`, `Restart=always` |
| Port | `3000`, bound to `localhost` only (`backend/src/app.ts`) |
| Reverse proxy | Caddy (outside this repo, shared with other services), HTTPS -> `localhost:3000` |
| Database | Neon Postgres + pgvector (`DATABASE_URL` in `backend/.env`) |
| Runtime | Node 18.20, npm 10; **pnpm is not installed** |
| Secrets | `backend/.env`, read through `EnvironmentFile=`; never in the repository |
| Frontend | Vercel (deploys `main` by itself); it is not part of this flow |
| Public API | `https://growagentai.solucionesvirtuales.net` |

## Files

| File | What it is |
|---|---|
| `growagent-backend.service` | The systemd user unit, ready to run the **compiled** build (`node start.js`). |
| `Caddyfile.growagentai.example` | The GrowAgentAI site block of the server's Caddyfile. **Documentation only**: Caddy is managed by hand on the server. |
| `deploy.sh` | The deployment script (below). Passes `shellcheck`. |

## Deploying

```bash
ssh ubuntu@<server>
cd ~/GrowAgentAI
deploy/deploy.sh --dry-run          # prints every step, changes nothing
deploy/deploy.sh                    # the deployment
```

Options: `--dry-run`, `--confirm-backup`, `--install-unit`, `--no-pull`, `--detached` (only with `--no-pull`, for rollbacks), `--help`.
Overrides (environment): `DEPLOY_BRANCH` (`main`), `DEPLOY_REMOTE` (`origin`), `SERVICE_NAME`,
`HEALTH_URL` (`http://localhost:3000/health`), `HEALTH_TIMEOUT` (`60`), `PNPM_VERSION`.

What it does, in order (it stops at the first failure and prints the rollback steps):

1. **Pre-flight.** Not root; `git`, `node` (>= 18), `npm`, `curl`, `systemctl` present; the checkout is on
   `main` with no local modifications to tracked files; `backend/.env` exists (its contents are never read or printed).
2. **`git fetch` + `git pull --ff-only`.** Never merges or rewrites history. A server that has diverged from
   `origin` stops here instead of producing a merge.
3. **Install dependencies** with pnpm `PNPM_VERSION`, `--frozen-lockfile`, at the repo root (the workspace root).
4. **Build** (`npm run build`, i.e. `tsc`) into `backend/dist.next`, then swap it into `backend/dist`
   (the previous build stays as `dist.prev`).
5. **Migrations.** `npm run migrate:status` is printed; if any are pending they are applied with `npm run migrate`
   **only after a backup confirmation** (interactive `yes`, or `--confirm-backup` for non-interactive runs).
6. **Restart** the unit and **poll `/health`** until it answers `"status":"ok"` (60 s by default).

### Decisions and why

- **pnpm through `npx`, not `npm ci`.** The only lockfile in the repository is pnpm's
  (`pnpm-lock.yaml`); it is what CI installs and tests, and it carries a dependency override that npm ignores.
  An `npm ci` would need a second lockfile (not tracked, so not reproducible), and a plain `npm install` would
  resolve different versions from the ones CI verified. Production has npm 10 and no pnpm; enabling corepack
  would need root and relies on the old corepack bundled with Node 18.20, so the script runs a **pinned** pnpm via
  `npx --yes pnpm@<version>`: no root, no global install, nothing to maintain on the server. Bump `PNPM_VERSION`
  together with the version CI uses. Development dependencies are installed on purpose (`tsc` builds, `ts-node`
  runs migrations).
- **`node start.js`, not `node dist/app.js`.** The sources use path aliases (`@/services/...`). `start.js`
  registers them against `dist/` and then loads `dist/app.js`; it is the entrypoint the CI smoke test boots.
  `npm run build` produces `dist/app.js`.
- **Build into `dist.next` and swap.** Migrations are discovered by a glob in `dist/database/migrations`, so a
  stale compiled file from a removed source must never survive, and a failed build must not leave a half-written
  `dist/`.
- **Migrations run before the restart *and* at startup.** The app applies pending migrations when it connects
  (opt out with `DB_RUN_MIGRATIONS=false`). Running them first in the script means a failing migration aborts the
  deployment while the previous build keeps serving; at startup it is then a no-op. They run in one transaction.
  Rule: **never apply migrations without a database snapshot** (Neon branch or snapshot, taken by the owner).
- **`--ff-only` and a fixed branch.** Deploys follow `main` only. If the server is on another branch (for
  example a hotfix branch), the script refuses; switch deliberately with `git switch main`.

## One-time switch from ts-node to compiled code

Production started with `ts-node`. Today's unit (kept here as documentation and for rollback):

```ini
[Service]
WorkingDirectory=/home/ubuntu/GrowAgentAI/backend
EnvironmentFile=/home/ubuntu/GrowAgentAI/backend/.env
ExecStart=/home/ubuntu/GrowAgentAI/backend/node_modules/.bin/ts-node -P tsconfig.json -r tsconfig-paths/register src/app.ts
Restart=always
RestartSec=10
```

Switch (do it in a quiet moment; expect a short restart):

1. Take a **Neon snapshot/branch** (the owner does this).
2. If the checkout is not on `main` (for example it still follows a hotfix branch), move it:
   `git fetch origin && git switch main && git pull --ff-only`. Untracked files are left alone.
3. Check `backend/.env`. If it sets `NODE_ENV=production`, startup requires a `JWT_SECRET` of at least 32
   characters that differs from the development fallback. Do not change `.env` at the same time as the switch
   unless you have verified that.
4. `deploy/deploy.sh --dry-run`, then `deploy/deploy.sh --install-unit --confirm-backup`.
   The first run replaces the npm-installed `backend/node_modules` with the pnpm layout (the script stops the unit
   first and says so), installs the compiled unit, and checks `/health`.
5. Verify through Caddy: `curl -fsS https://growagentai.solucionesvirtuales.net/health`, then log in and send one
   chat message from the web app.

**Back to ts-node** if the compiled run misbehaves: put the `ExecStart` line above in the installed unit
(`~/.config/systemd/user/growagent-backend.service`), then `systemctl --user daemon-reload && systemctl --user restart growagent-backend`.

### Operating the service

```bash
systemctl --user status growagent-backend
journalctl --user -u growagent-backend -f          # logs
loginctl show-user "$USER" -p Linger               # must say Linger=yes (else: loginctl enable-linger "$USER")
```

## Rollback

Code (the database is **not** rolled back automatically):

- **Quick**, when dependencies did not change and `dist.prev` exists:
  `mv backend/dist backend/dist.broken && mv backend/dist.prev backend/dist && systemctl --user restart growagent-backend`
- **Full**, to the commit that was deployed before (the script prints its SHA on failure and at the end of every
  run):
  `git switch --detach <previous-sha> && deploy/deploy.sh --no-pull --detached`. Nothing is rewritten: the branch
  stays where it was, and the checkout is left on a detached HEAD. To deploy normally again, run
  `git switch main` first (`deploy.sh` refuses to run on any other checkout), and also revert or fix the change on `main`.

Database: applied migrations stay applied. Each one has a `down`, and `cd backend && npm run migrate:revert`
reverts only the **last** applied migration; do that, or restore the Neon snapshot taken before the deployment,
only as a deliberate decision (a revert can drop data). A backward-compatible migration normally needs no revert:
the previous build keeps working against it.

## Upgrading production from Node 18 to Node 22 LTS

Node 18 reached end of life in April 2025, and `openai` 7.x requires Node 22. CI already runs the backend on 18 and
22. This section is the procedure; **it has not been executed** (it needs the server). The approach installs
Node 22 *next to* Node 18 and switches the service with a drop-in, so rollback is deleting one file.

1. **Before:** Neon snapshot; a quiet moment; the last `deploy.sh` run was healthy. Note `uname -m`
   (x86_64 or aarch64: pick the matching tarball).
2. **Install Node 22 without root** from the official release (check the checksum against `SHASUMS256.txt`
   published next to the tarball):
   ```bash
   cd /tmp
   curl -fsSLO https://nodejs.org/dist/latest-v22.x/node-v22.<minor>.<patch>-linux-<arch>.tar.xz
   curl -fsSLO https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt
   sha256sum -c --ignore-missing SHASUMS256.txt
   mkdir -p ~/.local/node && tar -xJf node-v22.*.tar.xz -C ~/.local/node
   ~/.local/node/node-v22.*/bin/node -v
   ```
3. **Rehearse** with the new Node: `export PATH=~/.local/node/node-v22.<x>/bin:$PATH` and run
   `deploy/deploy.sh --dry-run`, then `deploy/deploy.sh` (reinstalls dependencies and rebuilds under Node 22; the
   service still runs on Node 18 until step 4).
4. **Switch the service** with a drop-in (`systemctl --user edit growagent-backend`):
   ```ini
   [Service]
   Environment=PATH=/home/ubuntu/.local/node/node-v22.<x>/bin:/usr/local/bin:/usr/bin:/bin
   ```
   then `systemctl --user daemon-reload && systemctl --user restart growagent-backend`.
5. **Verify:** `/health`; the runtime really is 22:
   `readlink /proc/$(systemctl --user show -p MainPID --value growagent-backend)/exe`; log in and send a chat
   message through the web app (real provider calls); watch `journalctl --user -u growagent-backend` for a while.
6. **Make it permanent** for future `deploy.sh` runs (add the same `PATH` line to the service user's
   `~/.profile`), and in a later PR raise `engines.node` to `>=22` and drop 18 from the CI matrix.

**Rollback:** delete the drop-in directory (`rm -r ~/.config/systemd/user/growagent-backend.service.d`),
`systemctl --user daemon-reload`, restart; the unit runs Node 18 again. Reinstall dependencies under Node 18 afterwards (`deploy/deploy.sh --no-pull` with the
old `PATH`) so `node_modules` matches the runtime.

**Follow-ups, out of scope here** (each its own PR; each needs *real* provider calls before merging, not only the
unit tests, because the SDKs' request/response shapes change between majors):

- `openai` 4.x -> 7.x (needs Node 22): chat completion, `reasoning_effort`, `max_completion_tokens`, fallback on
  provider errors, embeddings.
- `@anthropic-ai/sdk` 0.20 -> current: messages API, model identifiers, streaming if used, fallback.

## Untracked files on the server (the owner archives them)

The server checkout has files that are not in git (database backups, one-off query scripts, `.env` copies,
`*.backup`). To keep the working tree clean and secrets in one place:

```bash
cd ~/GrowAgentAI
git status --porcelain --ignored          # what exists outside git
```

- Copy anything worth keeping **off the server** (or into a private directory outside the checkout, e.g.
  `~/archive/<date>/`), then remove it from the checkout. Check that the copy is readable before deleting.
- Backups of `.env` and database dumps contain secrets or user data: keep them encrypted, never inside the
  repository directory, never committed.
- Keep exactly one `backend/.env`, readable only by the service user (`chmod 600`).
- `deploy.sh` ignores untracked files, so this is housekeeping, not a prerequisite.

## What was verified, and what was not

Verified (clean `node:18` and `node:22` containers, user without root, Postgres 18 + pgvector, a local bare repo
as `origin`, a stub `systemctl` that starts `node start.js` the way the unit does): `--dry-run` changes nothing;
the full run from a checkout with an npm-installed `node_modules`; the pending-migration guard in a
non-interactive run; a second run and an update run (`pull` of a new commit); a failing health check and a
failing step both exit non-zero and print the rollback steps; the pre-flight guards (dirty tree, wrong branch,
unknown option); the build outputs `dist/app.js` and the compiled server answers `/health`;
`shellcheck` (style severity) and `systemd-analyze verify` on the unit.

**Not verified:** a run against the real server, real systemd user sessions, Caddy, Neon, or an ARM host; the Node 22
switch on the server; `loginctl` lingering state. Run `--dry-run` first and watch the first real deployment.
