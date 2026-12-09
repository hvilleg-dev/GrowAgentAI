# GrowAgentAI Documentation - Start Here

GrowAgentAI is a coaching web application. A React web app talks to an Express API (TypeScript, TypeORM)
that stores users, coaching sessions, goals and messages in PostgreSQL, retrieves coaching knowledge from
pgvector, and gets the coach's replies from an AI provider (OpenAI; Anthropic is optional).

Start with the guide that matches your goal.

## I want to...

| Goal | Guide |
|------|-------|
| **Run it locally** | [Quick Start](02_QUICK_START.md), then [Installation](01_INSTALLATION.md) for the details |
| **Understand how it works** | [Architecture](03_ARCHITECTURE.md) |
| **Build against the API** | [API Reference](04_API_REFERENCE.md) |
| **Work on the web app** | [Frontend Guide](05_FRONTEND.md) |
| **Understand the database and migrations** | [Database](06_DATABASE.md) |
| **Run or write tests** | [Testing Guide](07_TESTING.md) |
| **See how production is deployed** | [Deployment](08_DEPLOYMENT.md) and [`deploy/README.md`](../deploy/README.md) |
| **Read the security notes** | [Security](09_SECURITY.md) (the policy is [SECURITY.md](../SECURITY.md)) |
| **See the compliance status** | [Compliance](10_COMPLIANCE.md) |
| **Solve a problem** | [Troubleshooting](12_TROUBLESHOOTING.md) |
| **Find quick answers** | [FAQ](11_FAQ.md) |
| **See the direction of the project** | [Roadmap](13_ROADMAP.md) |

## Local development at a glance

| Part | Folder | Command (from that folder) | Address |
|------|--------|----------------------------|---------|
| Backend API | `backend/` | `npm run dev` | http://localhost:3000 (`/health` answers when it is up) |
| Web app | `frontend/packages/web/` | `npm run dev` | http://localhost:5173 |

You need PostgreSQL with the pgvector extension (a local instance or a free Neon database) and an OpenAI API
key. There is no demo account: create your own user with the registration form.

## Full documentation index

### Setup
1. **[Installation](01_INSTALLATION.md)** - local setup step by step
   - Database (local PostgreSQL with pgvector, or Neon)
   - Environment variables (`backend/.env`)
   - Running the backend and the web app
   - Migrations
2. **[Quick Start](02_QUICK_START.md)** - the shortest path to a running local copy

### Architecture and design
3. **[Architecture](03_ARCHITECTURE.md)** - components and data flow

### Development guides
4. **[API Reference](04_API_REFERENCE.md)** - backend endpoints
5. **[Frontend Guide](05_FRONTEND.md)** - structure of the web app
6. **[Database](06_DATABASE.md)** - TypeORM entities and migrations
7. **[Testing Guide](07_TESTING.md)** - backend unit and integration tests (Jest), frontend tests (Vitest), end-to-end tests (Playwright), CI

### Operations
8. **[Deployment](08_DEPLOYMENT.md)** - configuration for production and a pointer to the real deployment runbook in [`deploy/`](../deploy/README.md)

### Security and compliance
9. **[Security](09_SECURITY.md)** - security notes
10. **[Compliance](10_COMPLIANCE.md)** - what is and is not in place

### Support and reference
11. **[FAQ](11_FAQ.md)** - frequently asked questions
12. **[Troubleshooting](12_TROUBLESHOOTING.md)** - common problems and the commands that fix them
13. **[Roadmap](13_ROADMAP.md)** - direction of the project

### Method and specifications
- [Five-step coaching method](COACHING_METHOD_5_STEPS.md) - the user-facing coaching flow
- [Progress engine specification](PROGRESS_ENGINE_SPEC.md) - milestones, commitments and measurable progress
- [README en espanol](README_es.md) - Spanish overview of the project

## Quick links

### For contributors
- [Contributing Guide](../CONTRIBUTING.md)
- [Code of Conduct](../CODE_OF_CONDUCT.md)
- [GitHub Issues](https://github.com/hvilleg-dev/GrowAgentAI/issues)

### For security
- [Security Policy](../SECURITY.md) (do not report vulnerabilities in public issues)
- [Security notes](09_SECURITY.md)

### Configuration and code
- [Backend environment template](../backend/.env.example)
- [Web app environment template](../frontend/packages/web/.env.example)
- [Runtime system prompts](../backend/base_conocimientos/) - the prompt templates the backend loads at runtime
- [Deployment files](../deploy/README.md) - systemd unit, Caddy block, deploy script

## Getting help

1. **Search** [Troubleshooting](12_TROUBLESHOOTING.md) and the [FAQ](11_FAQ.md).
2. **Report a bug or ask a question** in [GitHub Issues](https://github.com/hvilleg-dev/GrowAgentAI/issues).
3. **Security problems:** follow [SECURITY.md](../SECURITY.md) instead of opening a public issue.

## Reading tips

- **New to GrowAgentAI?** Start with [Architecture](03_ARCHITECTURE.md).
- **Want to run it?** Go to [Installation](01_INSTALLATION.md).
- **Want to know how production runs?** Read [`deploy/README.md`](../deploy/README.md).
- **Stuck?** Check [Troubleshooting](12_TROUBLESHOOTING.md).
- **Contributing?** Read [CONTRIBUTING.md](../CONTRIBUTING.md).

---

**Ready?** [Install GrowAgentAI](01_INSTALLATION.md) or follow the [Quick Start](02_QUICK_START.md).
