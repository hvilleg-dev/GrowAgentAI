# GrowAgentAI - Architecture

How the system is put together today. Everything here can be checked in the code; see the linked files.

## System Overview

```
 Browser (React app, Vercel)        Desktop app (Electron, same UI)
              \                         /
               \  HTTPS               /
                v                    v
        ┌─────────────────────────────────┐
        │ Caddy (reverse proxy, HTTPS)    │   outside this repo, see deploy/
        └───────────────┬─────────────────┘
                        │ http://localhost:3000
        ┌───────────────v─────────────────┐
        │ Backend: Node.js + Express      │   systemd user unit, compiled build
        │  middleware → routes → controllers → services
        └───┬───────────┬──────────┬──────┘
            │           │          │
   PostgreSQL 18    OpenAI API   Sentry (optional)
   + pgvector       (chat and
   (Neon)           embeddings)
                    Anthropic API (optional)
```

## Components

### Frontend (`frontend/packages/web`)
React 18 + Vite + TailwindCSS. State with Redux Toolkit, server data with React Query, HTTP with Axios, i18n with
i18next (Spanish and English). Deployed by Vercel from `main` (`vite build`). See [05_FRONTEND.md](05_FRONTEND.md).
An Electron wrapper lives in `frontend/packages/desktop`; there is no mobile application.

### Backend (`backend/`)
- **Entrypoint:** `src/app.ts` starts the process (loads `.env`, initializes Sentry and the database, builds the
  provider router) and calls `createApp()` in `src/createApp.ts`, which builds the Express application. Tests use
  `createApp()` directly, without listening on a port.
- **Network:** listens on `localhost:3000` only; Caddy terminates HTTPS and forwards to it.
- **Middleware (in order):** Helmet, CORS allow-list, a per-IP request budget on `/api`, JSON body parsing; then
  authentication and a per-user budget on the authenticated areas, and tighter budgets on chat messages.
  See [04_API_REFERENCE.md](04_API_REFERENCE.md).
- **Routes:** `src/routes/` (`auth`, `chat`, `sessions`, `goals`, `feedback`) plus the health endpoints.
- **Controllers:** `ChatController`, `SessionController`, `GoalController`.
- **Services:**
  - `ProviderRouter` calls the configured providers in order and falls back to the next one when a call fails
    (`services/providers/OpenAIProvider.ts`, `ClaudeProvider.ts`; configuration in `config/providers.ts`).
  - `CrisisDetector` flags crisis language in user messages and the chat answers with escalation messaging.
  - `CoachingStateParser` reads the private `<GROW_STATE>` marker the model adds to its answers and keeps the
    five-step phase of the session (it is removed from the text the user sees).
- **Data access:** TypeORM entities in `src/database/entities`; the schema changes only through migrations in
  `src/database/migrations`. See [06_DATABASE.md](06_DATABASE.md).
- **Errors and logs:** `AppError` hierarchy and a central error handler; Winston logging; Sentry when `SENTRY_DSN` is set.

### Data (PostgreSQL + pgvector)
One PostgreSQL database (Neon in production). Tables for users, sessions, messages, goals, embeddings,
crisis alerts, provider costs, system configuration and the knowledge-base chunks used for retrieval.
There is no cache layer, queue or object storage.

### External services
- **OpenAI:** primary and fallback chat models, and embeddings for knowledge retrieval.
- **Anthropic Claude:** optional; registered only when `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` are set.
- **Sentry:** error reporting, optional (backend `SENTRY_DSN`, frontend `VITE_SENTRY_DSN`).

## Data flow

### One chat turn (`POST /api/chat`)

```
1. The web app sends { sessionId, message } with the session token.
2. The backend authenticates the request, applies the rate limits and loads the user.
3. It loads the session (it must belong to the user), the linked goal and the earlier messages.
4. CrisisDetector checks the message; a crisis answer short-circuits the turn.
5. The user message is saved.
6. Knowledge retrieval: the message is embedded and the closest chunks are read from knowledge_chunks.
7. The prompt is built from the system prompt, the five-step phase, the GROW context of the goal,
   the retrieved chunks and the history.
8. ProviderRouter calls the primary model, and the fallback model if that call fails.
9. The <GROW_STATE> marker is parsed; the session phase is updated and logged (no message content).
10. The answer is saved and returned to the web app.
```

### Goal creation (`POST /api/goals`)
The web app posts the goal; the backend validates it, stores it for the authenticated user and returns it.

## Technology decisions
- **Node.js + Express:** one language across backend and frontend, simple deployment as a single process.
- **TypeORM + PostgreSQL + pgvector:** relational data and embeddings in one database; migrations make schema
  changes explicit and reviewable.
- **Multiple providers behind one router:** a provider outage or a retired model does not stop the service;
  models are configuration, not code.
- **systemd + Caddy on a VM, Vercel for the frontend:** low operating cost and few moving parts; the exact flow is
  in [`deploy/README.md`](../deploy/README.md).

## Security architecture
See [SECURITY.md](../SECURITY.md) for the policy and the current status, and [09_SECURITY.md](09_SECURITY.md) for
practices. In short: HTTPS at the proxy, JWT session tokens (24 h), scrypt password hashing, optional TOTP
two-factor authentication, rate limiting, Helmet, CORS allow-list and parameterized queries through TypeORM.

## Scaling notes
The backend keeps some state in process memory (for example, the rate-limit counters), so it is designed to run as a
single instance. Moving to several instances needs shared storage for that state first.

## References
- [Express](https://expressjs.com/), [TypeORM](https://typeorm.io/), [pgvector](https://github.com/pgvector/pgvector)
- [OpenAI API](https://platform.openai.com/docs), [Anthropic API](https://docs.anthropic.com/)
