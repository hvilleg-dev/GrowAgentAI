# Changelog

All notable changes to GrowAgentAI are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- `deploy/`: the systemd user unit (compiled build), the Caddy site block (documentation only), `deploy/deploy.sh`
  (pull, install, build, migrate, restart, health check, with `--dry-run`) and a runbook including rollback and the
  Node 18 to 22 LTS procedure
- A workflow that runs `shellcheck` on the deployment script

### Changed
- Documentation rewritten from the code: README, architecture, API reference, database, frontend, installation,
  testing, deployment, security notes, compliance status, FAQ and troubleshooting. Commands, ports (backend 3000,
  frontend dev server 5173), paths, AI providers (OpenAI primary and fallback, Claude optional) and the
  list of what is not implemented now match the repository
- The example environment files use port 3000, the backend default

### Deprecated
- Nothing yet

### Removed
- `DEPLOY.sh`, `DEPLOY_FREE.sh` and `deploy_oracle_vm.sh` (they described Railway and Docker deployments that are
  not how production runs; see `deploy/README.md`)
- Claims in the documentation that the code did not back (certifications and legal compliance, personal-data
  export and deletion endpoints, streaming, a mobile app)

### Fixed
- Bug fixes in progress

### Security
- Monitoring and updates

## [2.0.0] and earlier

An earlier version of this file listed a "0.1.0" release with features that were never part of the code (Prisma,
message streaming, Redis caching, data export, an Oracle/MySQL option, a mobile app). It was replaced by this summary
of what the repository contains today; see [the README](README.md) and [the documentation](docs/00_START_HERE.md)
for details and for what is not implemented.

### What the code provides
- Conversational coaching on the GROW framework, shown as five steps with phase tracking per session
- AI providers behind one router: OpenAI (primary and fallback), Anthropic Claude optional
- Knowledge retrieval (RAG) from PostgreSQL + pgvector
- Sessions (45-minute window, pause and resume, one active device), chat history and goals
- Accounts with scrypt password hashing, JWT session tokens and optional TOTP two-factor authentication
- Keyword-based crisis detection with escalation messaging
- Rate limits per IP and per user, with a tighter budget for chat messages
- TypeORM migrations (schema changes only through migrations)
- Web app (React + Vite, Spanish and English) and an Electron wrapper
- CI: backend type check, tests against PostgreSQL + pgvector, build and smoke test; dependency audit and secret scan

## Contributors

- See [GitHub Contributors](https://github.com/hvilleg-dev/GrowAgentAI/graphs/contributors)

## Support

- **Questions?** See [FAQ](docs/11_FAQ.md)
- **Issues?** [GitHub Issues](https://github.com/hvilleg-dev/GrowAgentAI/issues)
- **Discord:** [Community Chat](https://discord.gg/growagentai)

---

[Unreleased]: https://github.com/hvilleg-dev/GrowAgentAI/compare/v2.0.0...HEAD
