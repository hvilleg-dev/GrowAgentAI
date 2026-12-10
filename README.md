# GrowAgentAI 🌱

[![GitHub License](https://img.shields.io/github/license/hvilleg-dev/GrowAgentAI?style=flat-square)](LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/hvilleg-dev/GrowAgentAI?style=social)](https://github.com/hvilleg-dev/GrowAgentAI)
[![GitHub Forks](https://img.shields.io/github/forks/hvilleg-dev/GrowAgentAI?style=social)](https://github.com/hvilleg-dev/GrowAgentAI)
[![Discord Community](https://img.shields.io/badge/chat-discord-7289da?style=flat-square)](https://discord.gg/growagentai)

**A conversational AI coaching platform that turns the GROW framework into a simple five-step personal growth journey.**

**Version:** 2.0.0  
**Status:** running in production; security hardening and new features are in progress (see [CHANGELOG.md](CHANGELOG.md) and [SECURITY.md](SECURITY.md))  
**English** | [Español](./docs/README_es.md)

### What it does
- Conversational coaching sessions guided by the GROW framework, shown as five steps with phase tracking
- Goals with structured GROW context (reality, options, will)
- Session timer with inactivity pause and a 45-minute limit
- Two-factor authentication (TOTP), optional per user
- Bilingual interface: Spanish and English
- Crisis detection (keyword based) with escalation messaging
- Knowledge retrieval (RAG) from PostgreSQL + pgvector

### AI providers
OpenAI is the primary provider (`gpt-6-luna` by default) with a second OpenAI model as automatic fallback
(`gpt-6.1-terra`). Anthropic Claude is optional and is only registered when both `ANTHROPIC_API_KEY` and
`ANTHROPIC_MODEL` are set. Models and reasoning effort are configured through environment variables
(see `backend/.env.example` and `backend/src/config/providers.ts`). Streaming responses are not implemented.

## 🚀 Quick Start (local development)

### Prerequisites
- Node.js 18 or newer (CI runs 18 and 22)
- PostgreSQL with the [pgvector](https://github.com/pgvector/pgvector) extension (production and CI use PostgreSQL 18), or a free [Neon](https://neon.tech) database
- An OpenAI API key (needed for chat)

### Run it

```bash
git clone https://github.com/hvilleg-dev/GrowAgentAI.git
cd GrowAgentAI/backend

cp .env.example .env        # the backend only reads backend/.env
# edit .env: DATABASE_URL, JWT_SECRET, OPENAI_API_KEY (CORS_ORIGIN already allows the Vite dev server)

npm install                 # pnpm also works; the lockfile is pnpm's
npm run dev                 # API on http://localhost:3000 (pending migrations are applied at startup)

# in another terminal
cd ../frontend/packages/web
echo 'VITE_API_URL=http://localhost:3000' > .env.development.local   # overrides .env.development
npm install
npm run dev                 # web app on http://localhost:5173
```

Details, troubleshooting and the other commands: [Installation Guide](docs/01_INSTALLATION.md).
Production is **not** deployed with Docker: it runs as a systemd user unit behind Caddy; see [`deploy/README.md`](deploy/README.md).

For the simplified coaching method, see [Five-step coaching method](docs/COACHING_METHOD_5_STEPS.md).

## 📚 Documentation

| Document | Purpose |
|----------|---------|
| [**Start here**](docs/00_START_HERE.md) | Orientation and reading order |
| [**Quick start**](docs/02_QUICK_START.md) | Shortest path to a running local copy |
| [**Installation**](docs/01_INSTALLATION.md) | Local setup step by step |
| [**Architecture**](docs/03_ARCHITECTURE.md) | System design and components |
| [**API reference**](docs/04_API_REFERENCE.md) | Backend endpoints |
| [**Frontend guide**](docs/05_FRONTEND.md) | Web app structure |
| [**Database**](docs/06_DATABASE.md) | Tables, migrations, seeding |
| [**Testing**](docs/07_TESTING.md) | Unit, integration and frontend tests |
| [**Deployment**](docs/08_DEPLOYMENT.md) and [`deploy/`](deploy/README.md) | How production is deployed |
| [**Security notes**](docs/09_SECURITY.md) | Security practices (the policy is [SECURITY.md](SECURITY.md)) |
| [**Compliance status**](docs/10_COMPLIANCE.md) | What is and is not in place |
| [**FAQ**](docs/11_FAQ.md) | Common questions |
| [**Troubleshooting**](docs/12_TROUBLESHOOTING.md) | Common issues and fixes |
| [**Roadmap**](docs/13_ROADMAP.md) | Direction |
| [**Five-step method**](docs/COACHING_METHOD_5_STEPS.md) | User-facing coaching flow |
| [**Progress engine**](docs/PROGRESS_ENGINE_SPEC.md) | Milestones, commitments and measurable progress (specification) |

## 🏗️ Technology Stack

### Backend
- **Runtime:** Node.js 18+ with TypeScript
- **Framework:** Express
- **ORM:** TypeORM; schema changes only through migrations
- **Database:** PostgreSQL + pgvector (embeddings / RAG)
- **AI providers:** OpenAI (primary and fallback); Anthropic Claude optional
- **Auth:** JWT session tokens (24 h), scrypt password hashing, optional TOTP two-factor authentication
- **Logging / errors:** Winston and Sentry (optional)
- **Validation:** Joi (authentication routes; not yet applied everywhere)
- **Security middleware:** Helmet, CORS allow-list, rate limiting

### Frontend
- **Web:** React 18 + Vite + TailwindCSS (`frontend/packages/web`)
- **Desktop:** Electron package (`frontend/packages/desktop`)
- **UI components:** Headless UI + Radix UI
- **State and data:** Redux Toolkit, React Query, Axios
- **Tests:** Vitest and Testing Library (unit), Playwright (end to end)

### Infrastructure
- **Backend host:** Oracle VM, systemd user unit, Caddy reverse proxy (HTTPS), Neon Postgres
- **Frontend host:** Vercel (builds `main` automatically)
- **CI:** GitHub Actions (backend type check, tests with coverage and build on Node 18 and 22 against PostgreSQL + pgvector, a compiled-server smoke test, dependency audit, secret scan)

## 📂 Project Structure

```
GrowAgentAI/
├── README.md                       # This file
├── LICENSE                         # MIT License
├── CONTRIBUTING.md                 # Contributing guide
├── CLA.md                          # Contributor License Agreement
├── CODE_OF_CONDUCT.md              # Community guidelines
├── SECURITY.md                     # Security policy and current status
├── CHANGELOG.md                    # Version history
│
├── .github/
│  ├── workflows/
│  │  ├── ci.yml                   # Backend: type check, tests, build, smoke test
│  │  ├── security-scan.yml        # Dependency audit and secret scan
│  │  ├── deploy-lint.yml          # shellcheck for deploy/
│  │  └── release.yml              # Desktop installers (manual trigger)
│  ├── ISSUE_TEMPLATE/
│  └── PULL_REQUEST_TEMPLATE.md
│
├── backend/                        # Express + TypeORM API
│  ├── src/
│  │  ├── app.ts                    # Production entrypoint (createApp.ts builds the Express app)
│  │  ├── config/                   # Provider configuration
│  │  ├── constants/                # GROW framework, prompts
│  │  ├── controllers/              # Request handlers
│  │  ├── database/                 # Entities, migrations, data source
│  │  ├── errors/ middleware/ routes/ services/ types/ utils/
│  │  └── scripts/                  # migrate, seedKnowledgeBase, ...
│  ├── tests/                       # unit/ and integration/ (supertest against a real Postgres)
│  ├── base_conocimientos/          # Runtime system-prompt templates
│  ├── start.js                     # Entry for the compiled build (npm start)
│  └── .env.example                 # Environment template (copy to backend/.env)
│
├── frontend/
│  └── packages/
│     ├── web/                      # React app (Vite); deployed on Vercel
│     └── desktop/                  # Electron app
│
├── deploy/                         # systemd unit, Caddy block (docs only), deploy.sh, runbook
├── docs/                           # Documentation (see above)
├── docker-compose*.yml, Dockerfile # Container files for local experiments; not how production runs
└── pnpm-workspace.yaml, pnpm-lock.yaml   # Backend workspace and lockfile
```

## 🎓 Knowledge Base

GrowAgentAI retrieves coaching knowledge from a PostgreSQL/pgvector index (`knowledge_chunks`, queried by
`backend/src/utils/knowledgeSearch.ts`). The source corpus is not distributed in this repository; chunks are
loaded manually with `npm run seed:kb` (run from `backend/`; take a database backup before running it against real data).
`backend/base_conocimientos/` contains only the runtime system-prompt templates.

Frameworks and methodologies the coaching content draws on: the GROW model, ICF competencies, the C.O.A.C.H.
model (Ortiz & Webb), question banks (McPheat), leadership questions (Posner) and critical thinking
(Elder & Paul).

## 🤝 Contributing

We welcome contributions! See [CONTRIBUTING.md](CONTRIBUTING.md) for how to report bugs, suggest features, set up
a development environment, code standards and the PR process.

### Quick Contribution Flow
```bash
# 1. Fork & clone
git clone https://github.com/<your-user>/GrowAgentAI.git
cd GrowAgentAI

# 2. Create a feature branch
git checkout -b feature/your-feature

# 3. Make changes and check them (backend; from backend/)
npm run typecheck
npm test                                   # integration tests need TEST_DATABASE_URL, see docs/07_TESTING.md
# frontend (from frontend/packages/web): npm test -- --run

# 4. Commit, push and open a PR
git add <the files you changed>
git commit -m "feat(scope): description"
git push origin feature/your-feature
```

## 🔐 Security

**Do NOT report security vulnerabilities in public issues.**

See [SECURITY.md](SECURITY.md) for the responsible disclosure process, how to report vulnerabilities and an
honest summary of what is and is not implemented.

## 📄 License

This project is licensed under the **MIT License** - see [LICENSE](LICENSE) file for details.

**You are free to:**
- Use commercially
- Modify the code
- Distribute copies
- Use privately

**You must:**
- Include the license & copyright notice
- Disclose source

## 🙋 Support & Community

- **Questions?** See [FAQ](docs/11_FAQ.md)
- **Issues?** Check [Troubleshooting](docs/12_TROUBLESHOOTING.md)
- **Discussions:** [GitHub Discussions](https://github.com/hvilleg-dev/GrowAgentAI/discussions)
- **Discord:** [Join Community](https://discord.gg/growagentai)
- **Email:** support@growagentai.com (placeholder)

## 🛣️ Roadmap

See [docs/13_ROADMAP.md](docs/13_ROADMAP.md) for the direction of the project.

## 👥 Credits

Built with care by the coaching community for personal and professional growth.

### Frameworks & Methodologies
- ICF (International Coach Federation)
- Ortiz & Webb (C.O.A.C.H. Model)
- Sean McPheat (400 Questions)
- James Posner (Leadership)
- Richard Paul & Linda Elder (Critical Thinking)

## ⭐ Support

If you find GrowAgentAI helpful, please star the repository, share it, report bugs and suggest features.

## 📝 Changelog

See [CHANGELOG.md](CHANGELOG.md) for version history and updates.

---

**Made for coaching and personal growth** | [License](LICENSE) | [Security](SECURITY.md) | [Contributing](CONTRIBUTING.md)
