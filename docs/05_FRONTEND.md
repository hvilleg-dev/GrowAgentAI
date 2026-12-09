# Frontend Development Guide

Structure and workflow of the web application in `frontend/packages/web`.

## Overview

- **Web:** React 18 + Vite + TailwindCSS (this guide). Deployed by Vercel from `main` with `vite build`.
- **Desktop:** an Electron wrapper in `frontend/packages/desktop` (it has its own `package.json` and build scripts).
- There is no mobile application.

State is held in Redux Toolkit, server data is fetched with React Query and Axios, and the interface is translated
with i18next (Spanish and English, `src/locales/{es,en}`).

## Project structure

```
frontend/packages/web/
├── index.html, vite.config.ts, vitest.config.ts, tailwind.config.js, playwright.config.ts
├── e2e/                      # Playwright specs
└── src/
    ├── main.tsx, App.tsx     # entry point and routes
    ├── pages/                # ChatPage, GoalsPage, LoginPage, RegisterPage, SettingsPage,
    │                         # InstructionsPage, NotFoundPage
    ├── components/           # shared UI (MessageBubble, CrisisIndicator, TwoFactorModal, ...)
    │   ├── chat/             # ChatSendError, MessageLengthCounter
    │   ├── goals/            # GoalForm, GoalsList, GrowCard
    │   └── layout/           # Header, MainLayout, Sidebar
    ├── hooks/                # useChat, useGoals, useSessions, useSessionTimer, useActivityDetector, ...
    ├── store/                # Redux store and slices: auth, sessions, chat, ui
    ├── services/             # apiClient (Axios instance), queryClient (React Query)
    ├── utils/                # chat limits, coaching phase helpers, message merging
    ├── config/i18n.ts        # i18next setup
    ├── locales/              # es/ and en/ translation files
    └── test/setup.ts         # Vitest setup (jest-dom, cleanup)
```

## Routes

| Path | Page | Access |
|---|---|---|
| `/login`, `/register` | LoginPage, RegisterPage | public |
| `/` and `/chat` | ChatPage | signed-in users |
| `/goals` | GoalsPage | signed-in users |
| `/settings` | SettingsPage | signed-in users |
| `/instructions` | InstructionsPage | signed-in users |
| anything else | NotFoundPage | public |

## Talking to the API

`src/services/apiClient.ts` creates the Axios instance. The base URL is `VITE_API_URL` (falling back to
`http://localhost:3000`). A request interceptor adds `Authorization: Bearer <token>` (the token is stored in
`localStorage` under `token`) and the `X-Device-Id` header; a response interceptor handles error responses and sends
the user back to `/login` when the session is no longer valid. The endpoints are listed in
[04_API_REFERENCE.md](04_API_REFERENCE.md).

Environment variables (Vite only exposes names that start with `VITE_`):

| Variable | Purpose |
|---|---|
| `VITE_API_URL` | Backend base URL |
| `VITE_SENTRY_DSN` | Optional error reporting |

## Development

```bash
cd frontend/packages/web
npm install

# The committed .env.development defines VITE_API_URL for the deployed backend.
# To use a local backend, override it in a git-ignored file (it takes precedence):
echo 'VITE_API_URL=http://localhost:3000' > .env.development.local

npm run dev            # http://localhost:5173 (needs the backend on http://localhost:3000)
npm test               # Vitest in watch mode; add `-- --run` for a single run
npm run build          # production build into dist/ (what Vercel runs)
npm run e2e            # Playwright (see playwright.config.ts)
```

The backend setup is in [01_INSTALLATION.md](01_INSTALLATION.md). Frontend unit tests live next to the code in
`__tests__` folders and use Vitest, Testing Library and jsdom; see [07_TESTING.md](07_TESTING.md).

## Styling

TailwindCSS utility classes, with dark mode and light mode (the choice is persisted). Components use
Headless UI and Radix UI primitives for dialogs, menus and tabs.

## References

- [Architecture](03_ARCHITECTURE.md)
- [API Reference](04_API_REFERENCE.md)
- [Testing Guide](07_TESTING.md)
- [React Docs](https://react.dev), [Vite](https://vite.dev), [TailwindCSS Docs](https://tailwindcss.com)

---

[Back to Docs](00_START_HERE.md)
