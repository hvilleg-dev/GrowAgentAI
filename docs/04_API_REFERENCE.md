# API Reference

REST API of the GrowAgentAI backend (Express + TypeORM, PostgreSQL). This document describes the routes that
are mounted in `backend/src/createApp.ts` and implemented in `backend/src/routes/`, `backend/src/controllers/`
and `backend/src/middleware/`.

## Base URLs

| Environment | Base URL |
|-------------|----------|
| Local | `http://localhost:3000` (port taken from `PORT`, default `3000`) |
| Production | `https://growagentai.solucionesvirtuales.net` (see [deploy/README.md](../deploy/README.md)) |

The web client (`frontend/packages/web`) reads the base URL from `VITE_API_URL` and falls back to
`http://localhost:3000`. Routes are not versioned: health checks live at `/health` and everything else under `/api`.

## Conventions

- Request and response bodies are JSON (`Content-Type: application/json`).
- Ids are UUID strings. Timestamps are ISO 8601 strings.
- Domain field names are kept as stored and are partly Spanish (`usuarioId`, `objetivo`, `criadaEn`, `etapaActual`).
- Some `error` texts are Spanish (for example `Sesión no encontrado`). Branch on the HTTP status and on `code`
  (where present), not on the text.
- Chat replies are returned as a single JSON response. Streaming is not implemented.
- Responses carry the default security headers of `helmet`.

## CORS

Browser requests are accepted from these origins, plus the value of the `CORS_ORIGIN` environment variable:

- `http://localhost:3000`
- `http://localhost:5173` (frontend dev server)
- `https://growagentai.vercel.app`
- `https://growagentai.solucionesvirtuales.net`

Requests from tools that send no `Origin` header (curl, server-to-server) are accepted. Any other origin is rejected by the CORS
layer. Credentials are allowed.

| Setting | Value |
|---------|-------|
| Methods | `GET, POST, PUT, PATCH, DELETE, OPTIONS` |
| Allowed request headers | `Content-Type`, `Authorization`, `X-Device-Id` |

## Authentication

Protected routes need a session token in the `Authorization` header:

```
Authorization: Bearer <JWT>
```

- The token is returned by `POST /api/auth/register`, `POST /api/auth/login` (when 2FA is off) and
  `POST /api/auth/verify-2fa`. It is a signed JWT with the claims `userId` and `email`, valid for **24 hours**.
- There is no token-refresh endpoint: log in again after expiry. `POST /api/auth/logout` only acknowledges; the
  client discards its token.
- The caller's identity always comes from the token. Routes that accept a `userId` / `usuarioId` in the body or the
  URL (kept for older clients) answer `403` if it is not the caller's own id.
- A session or goal that belongs to someone else, does not exist, or has a malformed id answers the same `404`.

Authentication errors (all `401`, body `{ "error": "...", "code": "..." }`):

| `code` | Cause |
|--------|-------|
| `MISSING_AUTH` | No `Authorization` header |
| `INVALID_AUTH_FORMAT` | Header is not `Bearer <token>` |
| `TOKEN_EXPIRED` | Token expired |
| `INVALID_TOKEN` | Bad signature, malformed token, or a 2FA temporary token used as a session token |

### Two-factor login flow (TOTP)

Enabling 2FA (authenticated):

1. `POST /api/auth/enable-2fa` returns `secret`, `manualEntryKey` and `qrCode` (PNG data URL). 2FA is not active yet.
2. `POST /api/auth/verify-2fa` with the session token and `{ "code": "<TOTP>", "setupMode": true }` turns 2FA on.

Logging in with 2FA enabled:

1. `POST /api/auth/login` answers `200` with `requires2FA: true` and a short-lived `tempToken`. No `token` is returned.
2. `POST /api/auth/verify-2fa` with `{ "tempToken": "...", "code": "<TOTP>" }` returns the session `token`.

The `tempToken` is a JWT valid for **5 minutes**. It is only accepted by `verify-2fa` (in the body, or as
`Authorization: Bearer <tempToken>`); every other protected route rejects it with `401 INVALID_TOKEN`, and a session
token is rejected as a `tempToken`.

## Route overview

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/health` | none | Health check |
| GET | `/api/health` | none | Health check (same body) |
| GET | `/api` | none | Service info |
| POST | `/api/auth/register` | none | Create account |
| POST | `/api/auth/login` | none | Log in |
| POST | `/api/auth/verify-2fa` | temp token, or session token with `setupMode` | Verify a TOTP code |
| POST | `/api/auth/logout` | none | Acknowledge logout |
| POST | `/api/auth/change-password` | session | Change password |
| GET | `/api/auth/export` | session | Download all the caller's data (JSON file) |
| DELETE | `/api/auth/account` | session | Close the account and erase its data |
| PUT | `/api/auth/language` | session | Set language |
| PUT | `/api/auth/theme` | session | Set theme |
| PUT | `/api/auth/profile` | session | Update coaching profile |
| POST | `/api/auth/enable-2fa` | session | Start 2FA setup |
| POST | `/api/auth/disable-2fa` | session | Turn 2FA off |
| GET | `/api/auth/profile/:userId` | session | Read own profile |
| GET | `/api/auth/profile-status/:userId` | session | Is the profile complete |
| POST | `/api/chat` | session | Send a message to the coach |
| GET | `/api/chat/:sessionId` | session | Conversation history |
| POST | `/api/sessions` | session | Open a coaching session |
| GET | `/api/sessions/:sesionId` | session | One session with messages and alerts |
| GET | `/api/sessions/usuario/:usuarioId` | session | List own sessions |
| POST | `/api/sessions/:sesionId/close` | session | Close a session |
| POST | `/api/sessions/:sesionId/end` | session | Mark a session finished |
| DELETE | `/api/sessions/:sesionId` | session | Delete a closed session |
| PATCH | `/api/sessions/:sesionId/status` | session | Set status |
| POST | `/api/sessions/:sesionId/pause` | session | Pause |
| POST | `/api/sessions/:sesionId/resume` | session | Resume |
| GET | `/api/sessions/active-device/:usuarioId` | session | Open session on another device? |
| POST | `/api/sessions/:sesionId/pause-other-device` | session | Pause the session held by another device |
| POST | `/api/goals` | session | Create a goal |
| GET | `/api/goals` | session | List own goals |
| GET | `/api/goals/usuario/:usuarioId` | session | List own goals (alias) |
| GET | `/api/goals/:goalId` | session | One goal |
| PUT | `/api/goals/:goalId` | session | Update a goal |
| DELETE | `/api/goals/:goalId` | session | Delete a goal |
| POST | `/api/feedback` | session | Send feedback |

Anything else answers `404` with `{ "error": "Not found" }`.

## Health and info

`GET /health` and `GET /api/health` return `200`:

```json
{ "status": "ok", "timestamp": "<ISO 8601>", "uptime": 123.4, "version": "2.0.0", "port": 3000 }
```

`GET /api` returns `200` with `message` (`GrowAgentAI Backend v2.0.0`), `status` (`ready`) and
`endpoints: { health, chat, sessions, providers }`, where `providers` lists the ids of the configured AI providers.

## Auth endpoints (`/api/auth`)

The user object returned by register, login and verify-2fa is `{ id, name, email, edad, genero }`.

### POST /api/auth/register

| Field | Type | Rules |
|-------|------|-------|
| `nombre` or `name` | string | required |
| `email` | string | required, non-empty; stored trimmed and lower-case; unique case-insensitively |
| `password` | string | required, non-blank, at most 1024 characters; stored as a salted scrypt hash |
| `edad` | integer | **required**, 16 to 120 (a number or a string of digits). Under 16 the account is not created |
| `parentalConsent` | boolean | required to be exactly `true` when `edad` is 16 or 17: the person states that their parents or guardians authorize the use. Not needed from 18 |
| `genero` | string | optional |

`201`: `{ "token": "...", "user": { ... } }`. Errors: `400` (`Missing required fields: name, email, password`),
`409` (`Email already exists`), `429`.

Age errors are `400` with a `code`, checked before the email lookup and before anything is saved: `AGE_INVALID` (missing, not a whole
number, negative or over 120), `AGE_BELOW_MINIMUM` (under 16) and `PARENTAL_CONSENT_REQUIRED` (16 or 17 without `parentalConsent: true`).
When the statement is given, the moment is stored in `usuarios.consentimientoParentalEn` (never returned by the API). The age is
declared by the person: it is a first measure and a record, not a verification.

### POST /api/auth/login

Body: `email`, `password` (both required, same rules as above).

- `200` without 2FA: `{ "message": "Login successful", "requires2FA": false, "user": { ... }, "token": "..." }`
- `200` with 2FA: `{ "message": "Login requires 2FA verification", "requires2FA": true, "tempToken": "...", "user": { ... } }`
- `400` missing fields, `401` `{ "error": "Invalid credentials" }` (same body for unknown email and wrong password), `429`.

### POST /api/auth/verify-2fa

| Field | Type | Rules |
|-------|------|-------|
| `code` | string | required, TOTP code |
| `tempToken` | string | login step: the token from `/login` (or send it as a Bearer header) |
| `setupMode` | boolean | `true` during setup: needs a session token instead of a `tempToken`, and enables 2FA on success |

`200`: `{ "message": "2FA verification successful", "user": { ... }, "token": "..." }`.
Errors: `400` (missing `code`, no secret stored, or 2FA not enabled for the user), `401` (`TWO_FACTOR_TOKEN_REQUIRED`,
`TOKEN_EXPIRED`, `INVALID_TOKEN`, or `Invalid 2FA code`), `403` (`userId` in the body is not the token's user),
`404`, `429`.

### POST /api/auth/logout

No auth, no body. `200`: `{ "success": true, "message": "Logged out" }`.

### POST /api/auth/change-password

Body: `currentPassword`, `newPassword` (non-blank strings, at most 1024 characters). `200`:
`{ "message": "Password changed successfully" }`. Errors: `400`, `401` (`Current password is incorrect`), `403`, `404`, `429`.

### GET /api/auth/export

Downloads everything the service keeps about the caller as one JSON file (`Content-Disposition: attachment`, `Cache-Control: no-store`): profile (without the password hash or the 2FA secret), sessions, messages, crisis alerts, goals with their milestones, check-ins, commitments and events, progress snapshots, session insights and analytics events. It is read in one transaction, so it is a consistent snapshot. Only the caller's rows are included. `200` with `{ exportedAt, format: "growagentai-export-1", profile, sessions, messages, crisisAlerts, goals, milestones, checkIns, commitments, commitmentEvents, progressSnapshots, sessionInsights, analyticsEvents }`. Errors: `401`, `404`, `429` (one download per minute).

### DELETE /api/auth/account

Closes the account and erases its data, all or nothing: messages and their embeddings, crisis alerts, sessions (with their insights), goals (with milestones, check-ins, snapshots and commitments), analytics events and the user. Body: `currentPassword`, and `code` (current TOTP code) when 2FA is on. `200`: `{ "message": "Account deleted" }`. Errors: `400` (`REAUTH_REQUIRED`), `401` (`INVALID_PASSWORD`, `INVALID_2FA_CODE`), `404`, `429`. The AI cost rows (tokens and dollars, no text and no person) are kept without the link to the session. The token stops working because the user no longer exists. Backups taken outside the application are not touched.

### PUT /api/auth/language and PUT /api/auth/theme

- `language`: two lower-case letters (`^[a-z]{2}$`). `200`: `{ "message": "Language updated", "language": "en" }`.
- `theme`: 1 to 10 lower-case letters (`^[a-z]{1,10}$`). `200`: `{ "message": "Theme updated", "theme": "dark" }`.

Errors: `400`, `403`, `404`. `userId` in the body is optional and must be the caller's own id.

### PUT /api/auth/profile

Optional body fields (only those sent are updated): `edad`, `genero`, `ocupacion`, `estiloCoaching`. `edad` follows the same rules as at
registration, but is only checked when it **differs from the stored age** (accounts created before the rule keep working with theirs):
an invalid or under-16 age is `400` with `AGE_INVALID` / `AGE_BELOW_MINIMUM`, and changing to 16 or 17 needs `parentalConsent: true`
(`PARENTAL_CONSENT_REQUIRED`) unless a statement is already recorded. Column sizes:
`genero` 20, `ocupacion` 100, `estiloCoaching` 50 characters. The coach recognises the styles `supportive`,
`directive`, `socratic` and `collaborative`; any other value behaves like `supportive`. `directive` means clear and firm
about the *process* (steps kept visible, what the coach notices is named with respect); the content and every decision stay
with the person and the coach gives no advice they did not ask for.

`200`: `{ "message": "Profile updated", "user": { id, nombre, email, edad, genero, ocupacion, estiloCoaching, idioma, tema } }`.
Errors: `403`, `404`.

### POST /api/auth/enable-2fa

Empty body. `200`: `{ "message": "...", "qrCode": "data:image/png;base64,...", "secret": "<base32>", "manualEntryKey": "<base32>" }`.
Errors: `404`, `409` (`TWO_FACTOR_ALREADY_ENABLED`: disable it first), `403`.

### POST /api/auth/disable-2fa

Empty body. `200`: `{ "message": "2FA disabled" }`. Errors: `403`, `404`.

### GET /api/auth/profile/:userId

`:userId` must be the caller's own id; any other id answers `404`.
`200`: `{ id, name, email, edad, genero, ocupacion, estiloCoaching, theme, language, twoFactorEnabled }`.

### GET /api/auth/profile-status/:userId

Same ownership rule. `200`: `{ "isComplete": true, "missingFields": [], "user": { id, name, email, edad, genero } }`.
The profile is complete when name, email, `edad` and `genero` are present; `missingFields` can contain `name`,
`age`, `gender`.

## Chat (`/api/chat`)

### POST /api/chat

| Field | Type | Rules |
|-------|------|-------|
| `sessionId` | string (UUID) | required; must be an own session |
| `message` | string | required, at most 5000 characters |
| `userId` | string (UUID) | optional; must equal the token's user |

Optional header `X-Device-Id`: if the session was created with a `deviceId` and the header differs, the request is
refused with `403 DEVICE_MISMATCH`.

`200`:

```json
{
  "id": "<uuid>",
  "content": "<coach reply>",
  "role": "assistant",
  "provider": "<provider id>",
  "model": "<model name>",
  "cost": 0.000123,
  "latency": 1840,
  "sessionId": "<uuid>",
  "etapaActual": "GOAL",
  "coachingPhase": "FOCUS",
  "coachingStep": 1,
  "timestamp": "<ISO 8601>"
}
```

- `latency` is in milliseconds.
- `etapaActual` is the stored stage: `GOAL`, `REALITY`, `OPTIONS`, `WILL`, `WRAP_UP`, `REFLECTION` or `ACTION_PLAN`.
- `coachingPhase` is the five-step phase (`FOCUS`, `EXPLORE`, `OPTIONS`, `ACTION`, `REVIEW`) and `coachingStep` its
  position, 1 to 5. See [COACHING_METHOD_5_STEPS.md](COACHING_METHOD_5_STEPS.md).
- Both the user message and the coach reply are stored. If the session is linked to a goal whose status is
  `not_started`, it becomes `in_progress`.
- Models: OpenAI primary (`gpt-6-luna`), OpenAI fallback (`gpt-6.1-terra`), and Claude when `ANTHROPIC_API_KEY` and
  `ANTHROPIC_MODEL` are set (`backend/src/config/providers.ts`). A failing provider falls through to the next one.

Errors:

| Status | Body | Cause |
|--------|------|-------|
| 400 | `{ "error": "Missing required fields: sessionId, message" }` | Missing field |
| 400 | `{ "error": "...", "code": "VALIDATION_ERROR" }` | `message` is not a string or longer than 5000 characters |
| 403 | `{ "error": "...", "code": "AUTHORIZATION_ERROR" }` | `userId` is not the caller |
| 403 | `{ "code": "DEVICE_MISMATCH", "message": "..." }` | Session belongs to another device |
| 403 | `{ "error": "Crisis detectada: <level>", "code": "CRISIS_DETECTED_ERROR" }` | The crisis detector flagged the message (`bajo`, `medio`, `alto` or `critico`). The message is not stored and is not sent to the model. |
| 404 | `{ "error": "...", "code": "NOT_FOUND_ERROR" }` | Unknown, malformed or foreign session |
| 409 | `{ "code": "SESSION_CLOSED", "message": "..." }` | Session is `CLOSED` or past `expiresAt` |
| 429 | see [Rate limiting](#rate-limiting) | |
| 502 | `{ "error": "...", "code": "PROVIDER_ERROR" }` | The model provider failed |

### GET /api/chat/:sessionId

`200`: array ordered oldest first, each item `{ id, sessionId, role, content, timestamp }` with `role` equal to
`user` or `assistant`. `404` for an unknown, malformed or foreign session.

## Sessions (`/api/sessions`)

A session is a timed coaching conversation: it expires 45 minutes after creation, and a user can have only one
`ACTIVE` or `PAUSED` session at a time. `status` is `ACTIVE`, `PAUSED` or `CLOSED`.

Session object (returned by create, and inside the `sesion` field of several responses):
`id`, `usuarioId`, `goalId`, `etapaActual`, `objetivo`, `realidad`, `opciones`, `voluntad`, `resumen`, `reflexion`,
`planAccion`, `criadaEn`, `actualizadaEn`, `finalizadaEn`, `status`, `expiresAt`, `pausedAt`,
`pausedDuration` (milliseconds), `warningShownAt`, `deviceId`.

Routes that take a `usuarioId` (in the URL or the body) answer `403 AUTHORIZATION_ERROR` when it is not the caller's
id. Routes that take a session id answer `404 NOT_FOUND_ERROR` (text `Sesión no encontrado`) for an unknown,
malformed or foreign id.

### POST /api/sessions

| Field | Type | Rules |
|-------|------|-------|
| `usuarioId` | string (UUID) | optional; must equal the token's user |
| `objetivo` | string | optional, 1 to 500 characters |
| `goalId` | string (UUID) | optional; must be one of the caller's goals (otherwise `404`) |
| `deviceId` | string | optional; identifies the client device (see `X-Device-Id`) |
| `tema` | string | accepted, not used |

Keys not listed here are rejected with `400 VALIDATION_ERROR`. `201`: the session object with `status: "ACTIVE"` and
`etapaActual: "GOAL"`. Other errors: `409 { "code": "SESSION_ALREADY_OPEN", "sessionId": "<uuid>" }` when the user already has
an `ACTIVE` or `PAUSED` session.

### GET /api/sessions/:sesionId

`200`: the session object plus `mensajes` (stored messages: `id`, `sesionId`, `rol`, `contenido`, `etapa`,
`tokensEntrada`, `tokensSalida`, `proveedor`, `costo`, `criadoEn`) and `alertas` (crisis alerts: `id`, `sesionId`,
`usuarioId`, `nivelRiesgo`, `indicador`, `notas`, `detectadoEn`, `resueltoEn`).

### GET /api/sessions/usuario/:usuarioId

`200`: array of the caller's session objects, newest first (without messages).

### Lifecycle routes

| Route | Body | `200` response |
|-------|------|----------------|
| `POST /:sesionId/close` | none | The session object with `status: "CLOSED"` and `finalizadaEn` set. Closing a closed session returns it unchanged. |
| `POST /:sesionId/end` | none | `{ "mensaje": "Sesión finalizada", "sesion": { ... } }`. Sets `finalizadaEn`; `status` is not changed. |
| `PATCH /:sesionId/status` | `{ "status": "ACTIVE" \| "PAUSED" \| "CLOSED" }` | `{ "message": "Session status updated", "sesion": { ... } }`. Other values: `400 { "error": "Invalid status. Must be ACTIVE, PAUSED, or CLOSED" }`. |
| `POST /:sesionId/pause` | none | `{ "message": "Session paused", "sesion": { ... } }` (sets `pausedAt`) |
| `POST /:sesionId/resume` | none | `{ "message": "Session resumed", "sesion": { ... } }` (adds the pause time to `pausedDuration`, clears `pausedAt`) |
| `DELETE /:sesionId` | none | `{ "message": "Sesión deleted successfully" }`. Also removes the session's messages and crisis alerts, all or nothing in one transaction; its cost rows are kept without the link to the session. `409 { "code": "SESSION_STILL_OPEN", "message": "..." }` while the session is `ACTIVE` or `PAUSED`. |

### Multi-device routes

`GET /api/sessions/active-device/:usuarioId?currentDeviceId=<id>` reports whether the caller's most recent open
(`ACTIVE` or `PAUSED`) session is held by a different device (or by no known device):

- Conflict: `{ "hasActiveSession": true, "sessionId": "<uuid>", "deviceId": "<id or null>", "timeRemainingSeconds": 2640, "status": "ACTIVE" }`
- No open session: `{ "hasActiveSession": false, "sessionId": null, "deviceId": null }`
- Open session belongs to `currentDeviceId`: `{ "hasActiveSession": false, "sessionId": null, "deviceId": null, "timeRemainingSeconds": null, "status": null }`

`POST /api/sessions/:sesionId/pause-other-device` with `{ "deviceId": "<current owner>", "newDeviceId": "<optional new owner>" }`
pauses the session and, if `newDeviceId` is given, transfers it to that device. `200`:
`{ "message": "Other device session paused", "sesion": { ... } }`. `400 { "error": "Device ID mismatch - cannot pause session from different device" }`
if `deviceId` is not the session's current device.

## Goals (`/api/goals`)

Goal object: `id`, `usuarioId`, `description`, `goal`, `reality`, `options` (array of strings), `will`, `status`
(`not_started`, `in_progress` or `completed`), `criadoEn`, `actualizadoEn`.

| Route | Description |
|-------|-------------|
| `POST /api/goals` | Create. Body: `description` and `goal` (required); `reality`, `will` (strings), `options` (array of strings), `usuarioId` (must be the caller) optional. `201`: the goal, with `status: "not_started"`. `400` if `description` or `goal` is missing. |
| `GET /api/goals` | Caller's goals, newest first. |
| `GET /api/goals/usuario/:usuarioId` | Same list; `403` if the id is not the caller's. |
| `GET /api/goals/:goalId` | One goal; `404 NOT_FOUND_ERROR` if unknown, malformed or foreign. For compatibility with older web clients, when `:goalId` equals the caller's own user id the response is the list of goals. |
| `PUT /api/goals/:goalId` | Update. Optional body fields: `description`, `goal`, `reality`, `will` (strings), `options` (array of strings or one string), `status` (one of the three values). Other keys are ignored; a wrong type or unknown `status` answers `400 VALIDATION_ERROR` and changes nothing. Empty strings are accepted but do not change the stored value. `200`: the updated goal. |
| `DELETE /api/goals/:goalId` | `200 { "message": "Goal deleted" }`; deleting again answers `404`. |

## Feedback

### POST /api/feedback

Body: `message` (non-blank string, required) and `timestamp` (ISO 8601 string; the web client sends
`new Date().toISOString()`). `200`: `{ "success": true, "message": "Feedback received successfully" }`.
`400 { "error": "Message is required" }` when `message` is blank. The feedback is recorded as an informational event in
the error-monitoring service (Sentry); it is not stored in the database.

## Errors

Errors are JSON. Most have the shape:

```json
{ "error": "Sesión no encontrado", "code": "NOT_FOUND_ERROR" }
```

Variations that exist in the code:

- Some route-level validation errors have only `error` (for example `{ "error": "Invalid credentials" }`).
- Session and device conflicts use `{ "code": "...", "message": "..." }` (`SESSION_CLOSED`, `SESSION_STILL_OPEN`,
  `DEVICE_MISMATCH`) or `{ "code": "SESSION_ALREADY_OPEN", "sessionId": "..." }`.
- Rate limits from the API-wide limiters add `retryAfter` (see below).
- Unmatched routes: `404 { "error": "Not found" }`. Malformed JSON: `400 { "error": "Invalid JSON body", "code": "BAD_REQUEST" }`.
  Other 4xx raised by Express itself use `code: "BAD_REQUEST"` and `error: "Bad request"`.

| Status | `code` values |
|--------|---------------|
| 400 | `VALIDATION_ERROR`, `BAD_REQUEST` (or no code) |
| 401 | `MISSING_AUTH`, `INVALID_AUTH_FORMAT`, `TOKEN_EXPIRED`, `INVALID_TOKEN`, `TWO_FACTOR_TOKEN_REQUIRED` (or no code, for wrong credentials / 2FA code) |
| 403 | `AUTHORIZATION_ERROR`, `FORBIDDEN` (the `/api/auth` routes), `DEVICE_MISMATCH`, `CRISIS_DETECTED_ERROR` |
| 404 | `NOT_FOUND_ERROR` (or `{ "error": "Not found" }` / `User not found` without code) |
| 409 | `SESSION_ALREADY_OPEN`, `SESSION_CLOSED`, `SESSION_STILL_OPEN`, `TWO_FACTOR_ALREADY_ENABLED` (duplicate email: no code) |
| 429 | `RATE_LIMIT_ERROR` |
| 500 | `INTERNAL_ERROR`, `AUTH_ERROR` |
| 502 | `PROVIDER_ERROR` |

## Rate limiting

A rejected request answers `429` with `code: "RATE_LIMIT_ERROR"`, the text `Demasiadas solicitudes, intenta más tarde`
and a `Retry-After` header (seconds). Limits are per client IP address or per authenticated user, as listed.

| Scope | Applies to | Default | Environment variable |
|-------|------------|---------|----------------------|
| Client IP | Everything under `/api` except `/api/health` (authenticated or not). `/health` is outside `/api`. | 300 / minute | `RATE_LIMIT_IP_PER_MINUTE` |
| User | `/api/chat`, `/api/sessions`, `/api/goals`, `/api/feedback` (after the token is verified) | 120 / minute | `RATE_LIMIT_USER_PER_MINUTE` |
| User | `POST /api/chat`, every request | 10 / minute | `CHAT_MAX_PER_MINUTE` |
| User | `POST /api/chat`, successful requests only (status below 400) | 200 / 24 hours | `CHAT_MAX_PER_DAY` |

A missing or invalid environment value (not a positive integer) keeps the default.

Limiters on `/api/auth` (fixed windows):

| Route | Limit | Counts |
|-------|-------|--------|
| `POST /login` | 10 per 15 minutes per IP and email; 60 per 15 minutes per IP | Failed attempts only; a successful login gives its attempt back |
| `POST /register` | 20 per hour per IP | Every request |
| `POST /change-password` | 5 per 15 minutes per IP and user | Failed attempts only |
| `POST /verify-2fa` | 10 per 15 minutes per IP and user | Failed attempts only |
| `GET /export` | 1 per minute per user | Every request |
| `DELETE /account` | 5 per 15 minutes per IP and user | Failed attempts only |

Response differences:

- API-wide limiters (IP, user, chat) send `{ "error": "...", "code": "RATE_LIMIT_ERROR", "retryAfter": <seconds> }`,
  the `Retry-After` header, and `RateLimit-*` headers (draft-6 format of `express-rate-limit`).
- `/api/auth` limiters send `{ "error": "...", "code": "RATE_LIMIT_ERROR" }` and the `Retry-After` header.

## Example

Local backend with `curl` and `jq`. Sending a chat message needs an AI provider key configured on the server.

```bash
BASE=http://localhost:3000

# 1. Register and keep the session token (or POST /api/auth/login with email + password)
TOKEN=$(curl -s -X POST "$BASE/api/auth/register" \
  -H 'Content-Type: application/json' \
  -d '{"nombre":"Ana","email":"ana@example.com","password":"a-long-passphrase"}' | jq -r .token)

# 2. Open a coaching session
SESSION=$(curl -s -X POST "$BASE/api/sessions" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"objetivo":"Improve my work-life balance"}' | jq -r .id)

# 3. Send a message to the coach
curl -s -X POST "$BASE/api/chat" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"sessionId\":\"$SESSION\",\"message\":\"I want to leave work on time.\"}"

# 4. Read the conversation, then close the session
curl -s "$BASE/api/chat/$SESSION" -H "Authorization: Bearer $TOKEN"
curl -s -X POST "$BASE/api/sessions/$SESSION/close" -H "Authorization: Bearer $TOKEN"
```

## See also

- [03_ARCHITECTURE.md](03_ARCHITECTURE.md) for the system structure
- [06_DATABASE.md](06_DATABASE.md) for the data model
- [07_TESTING.md](07_TESTING.md): the integration tests in `backend/tests/integration/` exercise these routes
- [deploy/README.md](../deploy/README.md) for the production deployment
