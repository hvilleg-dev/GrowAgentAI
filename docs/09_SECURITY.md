# Security Notes

What the GrowAgentAI backend actually does for security, where to find it in the code, and what an
operator still has to take care of. The policy and the vulnerability-reporting process are in
[SECURITY.md](../SECURITY.md); this page adds the detail and must stay consistent with it.

> **Status.** The project is **not certified or audited** against any standard, and no independent
> penetration test has been done. The measures below are implemented and covered by automated tests where noted,
> but "implemented" does not mean "complete". The gaps are listed openly in [Known gaps](#known-gaps).
> For personal-data handling see [Compliance status](10_COMPLIANCE.md).

GrowAgentAI stores coaching conversations and personal goals, so treat the database, the logs and the AI provider
account as sensitive.

## What the application implements

### Passwords

- Hashed with **scrypt** (Node's built-in implementation): N=32768, r=8, p=1, a random 16-byte salt per password,
  64-byte derived key. The parameters are stored with each hash so they can be raised later; a hash with weaker
  parameters is re-hashed on the next successful login. Code: `backend/src/utils/password.ts`.
- Verification uses constant-time comparison. When the email is unknown, the server spends the same time as a real
  check so the response time does not reveal which emails are registered.
- The backend rejects empty passwords and passwords longer than 1024 characters.
- Credentials stored by older versions are upgraded to scrypt at the next successful login. To migrate a whole
  database in one go, run `npm run hash-legacy-passwords` from `backend/` (a dry run by default; `-- --apply` writes;
  take a backup first).
- `backend/src/utils/crypto.ts` contains older helper functions (PBKDF2 hashing, AES-GCM text encryption) that no code
  imports. They are not part of how the application stores passwords or data.

### Session tokens (JWT)

- Login returns a **session JWT valid for 24 hours**, signed with `JWT_SECRET`. Its payload is the user id and email.
  Code: `backend/src/middleware/auth.middleware.ts`.
- With `NODE_ENV=production` the server refuses to start, and refuses to sign or verify tokens, unless `JWT_SECRET` is
  at least 32 characters and is not the development default that ships in the repository.
- There are no refresh tokens and no OAuth/social login. Logout clears the token on the client; a token otherwise
  expires after 24 hours, and rotating `JWT_SECRET` invalidates every issued token.
- The web client keeps the token in the browser's `localStorage`.

### Two-factor authentication (optional, TOTP)

- A user can turn on a time-based one-time-password second factor (authenticator app). Setup: `POST /api/auth/enable-2fa`
  returns the secret and a QR code; the factor is only switched on after `POST /api/auth/verify-2fa` succeeds with a
  valid code.
- When 2FA is enabled, the password step of login returns `requires2FA` and a **short-lived (5 minutes),
  single-purpose token**. It can only be used for the second-factor step; a normal session token cannot be used in
  its place, and this token is rejected as a session.
- Code: `backend/src/routes/auth.routes.ts`. Covered by `backend/tests/integration/twoFactor.test.ts`.

### Authorization (ownership checks)

- The identity of the caller always comes from the verified token. A `userId` sent in a body or URL is accepted only if
  it matches the token's user (otherwise 403).
- A session, chat history or goal that belongs to someone else answers exactly like one that does not exist (404), and
  the owner is part of the database lookup itself. Code: `backend/src/utils/ownership.ts`; covered by
  `backend/tests/integration/ownership.test.ts`.
- A user can only read their own profile.

### Rate limiting

Counters live in memory in the backend process: a restart clears them, and running several instances would need a
shared store. Exceeding a limit returns HTTP 429 with code `RATE_LIMIT_ERROR`.

| Scope | Default | Configurable |
|---|---|---|
| Whole `/api`, per client IP (`/api/health` is exempt) | 300 requests / minute | `RATE_LIMIT_IP_PER_MINUTE` |
| Chat, sessions, goals and feedback, per signed-in user | 120 requests / minute | `RATE_LIMIT_USER_PER_MINUTE` |
| `POST /api/chat` (each message calls the AI provider), per user | 10 / minute and 200 / 24 h | `CHAT_MAX_PER_MINUTE`, `CHAT_MAX_PER_DAY` |
| Login | 10 failed attempts / 15 min per IP and email; 60 failed / 15 min per IP | fixed in code |
| Registration | 20 / hour per IP | fixed in code |
| Two-factor verification | 10 failed / 15 min per IP and user | fixed in code |
| Password change | 5 failed / 15 min per IP and user | fixed in code |

A missing or invalid value in the environment keeps the default. `TRUST_PROXY` (default `loopback`) tells Express where
the real client IP comes from; set it to match your proxy chain so the per-IP limits see the real client address. Code: `backend/src/middleware/apiRateLimit.ts`, `backend/src/middleware/rateLimit.ts`,
`backend/src/createApp.ts`.

### CORS and headers

- **CORS allow-list** (`backend/src/createApp.ts`): `http://localhost:3000`, `http://localhost:5173`,
  `https://growagentai.vercel.app`, `https://growagentai.solucionesvirtuales.net` and the value of `CORS_ORIGIN`.
  **If you run your own deployment, edit this list** so it contains only origins you control.
- **Helmet** with its default settings sets the standard security headers (content security policy,
  Strict-Transport-Security, X-Content-Type-Options and others).

### Input handling

- Validation is applied route by route, not yet uniformly: hand-written checks on the authentication routes and the
  chat route (message length at most 5000 characters, identifiers must be UUIDs where they select a record) and Joi
  schemas on session creation and goal updates. JSON request bodies are limited to Express's default of 100 kb.
- Database access goes through TypeORM repositories and the query builder, plus a few raw SQL statements that use bound
  parameters. No user input is concatenated into SQL in the request-handling code.
- Unexpected errors return a generic 500 body; details go to the log, not to the client.

### Secrets

- Secrets (`JWT_SECRET`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `DATABASE_URL`, `SENTRY_DSN`) are read from
  environment variables, loaded from `backend/.env`, which must never be committed. Use `backend/.env.example` as the
  template. In production the file is read by the systemd unit (see [`deploy/README.md`](../deploy/README.md)).

## Transport and infrastructure

- The Node process listens on **`localhost:3000` over plain HTTP**. HTTPS is terminated by a reverse proxy in front of
  it (Caddy in the reference deployment, see [`deploy/Caddyfile.growagentai.example`](../deploy/Caddyfile.growagentai.example)
  and [`deploy/README.md`](../deploy/README.md)). That example block only does `reverse_proxy` and `encode gzip`, so TLS
  versions and certificates are whatever Caddy does by default; this repository does not pin them.
- There is no WebSocket or streaming transport: chat is a normal request/response call.
- **Database connection.** Put `sslmode=verify-full` in `DATABASE_URL` (as in the example env file): it encrypts the connection and verifies the
  server's certificate. `DB_SSL=true` (see [06_DATABASE.md](06_DATABASE.md)) encrypts but does **not** verify the
  certificate, so leave it unset. `sslmode=require` currently also verifies in the `pg` driver used here, but a future
  major version of the driver will stop verifying for `require`; `verify-full` states what is meant and does not depend on that.
- **Encryption at rest** is provided by the database host and its backups; the application does not add its own layer.
- **Backups** are not made by the application. The deployment runbook asks for a database snapshot before applying
  migrations. Keep dumps encrypted and outside the repository, for example:

  ```bash
  pg_dump "$DATABASE_URL" | gpg --symmetric > backup.sql.gpg
  ```

## Logging and monitoring

- **Winston** writes to the console and to `logs/error.log` and `logs/combined.log` (5 MB per file, 5 files each) in
  the backend's working directory; `LOG_LEVEL` sets the verbosity. Logs can contain error details, so restrict who can
  read them. Per-turn coaching telemetry is logged without message content.
- **Sentry** is optional: the backend reports to Sentry only when `SENTRY_DSN` is set, and the web client only when
  `VITE_SENTRY_DSN` is set. The user-feedback endpoint (`POST /api/feedback`) sends the feedback text and the user id to
  Sentry. Treat Sentry as a place where user data can end up, and review its project settings before enabling it.
- There is **no audit log** (no record of who read or changed what) and no alerting rules in the repository.

## Automated checks

- `.github/workflows/security-scan.yml` runs on pushes and pull requests to `main` and weekly (Mondays 06:00 UTC):
  - `pnpm audit --prod --audit-level high` on the **backend's production dependencies** (fails on high or critical
    advisories);
  - **TruffleHog** over the full git history, verified secrets only.
- `.github/workflows/ci.yml` runs type checking, the unit and integration tests (against PostgreSQL with pgvector) and
  the build on Node 18 and 22.
- **Not in place:** static code analysis (SAST), container scanning, automated dependency-update pull requests,
  independent penetration tests.

## Known gaps

Kept consistent with [SECURITY.md](../SECURITY.md):

- Audit logging.
- A consent flow (see [Compliance status](10_COMPLIANCE.md)); personal-data export and account deletion exist (`GET /api/auth/export`, `DELETE /api/auth/account`).
- Input validation is not yet applied uniformly to every endpoint.
- Static analysis, container scanning and independent penetration testing.

Possible future work is described in the [roadmap](13_ROADMAP.md).

## Operator checklist

Things that depend on your deployment and that the code cannot verify for you:

- [ ] The API is reachable only through HTTPS (reverse proxy in front of `localhost:3000`) and the Node port is not
  exposed directly.
- [ ] `NODE_ENV=production` and a random `JWT_SECRET` of at least 32 characters.
- [ ] `TRUST_PROXY` matches your proxy chain; `CORS_ORIGIN` and the allow-list in `createApp.ts` match your frontend
  origins.
- [ ] Database connection uses TLS, the database user has only the privileges the application needs, and a snapshot is
  taken before every migration.
- [ ] Backups exist, are encrypted and are kept outside the repository and the web root.
- [ ] Rate-limit budgets (`RATE_LIMIT_*`, `CHAT_MAX_*`) fit your expected usage and AI-provider spend.
- [ ] `backend/.env` is readable only by the service user; `logs/` is not world-readable.
- [ ] Dependencies are kept up to date (`pnpm audit` in `backend/`).
- [ ] You decided deliberately whether to enable Sentry, knowing that user data may reach it.
- [ ] Your own privacy and data-protection obligations are covered (see [Compliance status](10_COMPLIANCE.md)).

## If you suspect a compromise

There is no audit log, so reconstruction relies on the application logs, the reverse-proxy logs and your database
provider's logs.

1. **Contain:** rotate `JWT_SECRET` (this invalidates every session token), the AI-provider API keys and the database
   credentials.
2. **Investigate:** review `logs/`, `journalctl --user -u growagent-backend` and the proxy and database provider logs;
   identify which data could have been reached.
3. **Notify and fix:** inform affected users and any authority as your jurisdiction requires, then fix the cause.
   To report a vulnerability in GrowAgentAI itself, follow [SECURITY.md](../SECURITY.md) (never a public issue).

## References

- [OWASP Top 10](https://owasp.org/www-project-top-ten/)
- [Node.js security best practices](https://nodejs.org/en/docs/guides/security/)
- [npm security advisories](https://www.npmjs.com/advisories)

---

[Back to Docs](00_START_HERE.md) | [Security policy](../SECURITY.md) | [Compliance](10_COMPLIANCE.md)
