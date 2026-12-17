# Frequently Asked Questions (FAQ)

## Getting Started

### What is GrowAgentAI?
GrowAgentAI is an open-source AI coaching platform using a simplified five-step coaching journey based on the GROW framework. It provides conversational coaching powered by a large language model (OpenAI by default; Anthropic Claude is optional), goal management, and a simplified five-step session flow. Milestone-based progress analytics are specified as a future implementation phase (see [Progress engine specification](PROGRESS_ENGINE_SPEC.md)).

### How do I get started?
1. [Install GrowAgentAI](01_INSTALLATION.md)
2. Create an account
3. Set a goal
4. Start a coaching session
5. Review your goal and coaching session

**Fastest way:** [Quick Start](02_QUICK_START.md)

### What are the system requirements?
- **Backend:** Node.js 18 or newer (CI runs Node 18 and 22), and PostgreSQL with the pgvector extension (CI runs PostgreSQL 18)
- **AI provider:** an OpenAI API key (chat and knowledge-base search)
- **Client:** a modern web browser; the repository also contains an Electron desktop package
- **Docker is not required.** Production is not deployed with Docker; see [`deploy/README.md`](../deploy/README.md).

### Is it really free?
Yes! GrowAgentAI is open-source under MIT license. You can:
- Run it locally
- Deploy it yourself
- Modify the code
- Use it commercially

Running it is not free of cost: you pay for your hosting, your database, and the usage of the AI provider you configure (OpenAI by default).

## Features & Functionality

### What is the GROW methodology?
GROW is a coaching framework with 4 stages:
- **G**oal - Define what you want
- **R**eality - Assess current situation
- **O**ptions - Explore possible solutions
- **W**ay Forward - Commit to action

GrowAgentAI presents a simplified five-step journey based on GROW: **Focus, Explore, Choose, Act, Review**. It is a product adaptation, not an official five-step version of GROW. The coach tracks which step the conversation is in; see the [Five-step coaching method](COACHING_METHOD_5_STEPS.md).

### Can I use GrowAgentAI offline?
No. Every coaching message goes through the backend, which calls the AI provider, so a connection is required. There is no offline mode and no mobile app.

### Does it support multiple languages?
Yes, Spanish and English:
- The web interface is available in both (Spanish is the fallback)
- Each user has a language setting, and the coach's system prompt exists in both languages
- The crisis keyword check is Spanish-only (see [Compliance status](10_COMPLIANCE.md#safety-limits-to-be-aware-of))

### Can I export my data?
Not yet. There is no personal-data export and no portability request flow. What you can do today:
1. Read your own conversation history in the app (or `GET /api/chat/:sessionId`)
2. Delete your own goals and your own closed sessions (this also deletes the session's messages)

There is no account-deletion endpoint either. See [Compliance status](10_COMPLIANCE.md) for what is and is not implemented.

## Technical Questions

### What database should I use?
PostgreSQL with the pgvector extension. It is the only supported database: the schema uses `vector` columns and the migrations are PostgreSQL SQL, and the ORM is TypeORM. Production uses Neon PostgreSQL. MySQL and Oracle Database are not supported. See [Database](06_DATABASE.md).

### Does it run on Oracle Cloud?
The production backend runs on an Oracle Cloud VM, but the database is Neon PostgreSQL, not an Oracle database. The deployment is described in [`deploy/README.md`](../deploy/README.md).

### How do I backup my data?
The application does not make backups. Use your PostgreSQL provider's snapshots (the deployment runbook asks for a Neon snapshot before applying migrations) or `pg_dump`:

```bash
pg_dump "$DATABASE_URL" > backup.sql
```

Database dumps contain user conversations and personal data: keep them encrypted and outside the repository.

### Can I deploy to [cloud provider]?
The documented path, and the one production uses, is: a Linux VM running the backend as a systemd user unit, Caddy as HTTPS reverse proxy, Neon for PostgreSQL, and the web client on Vercel. See [`deploy/README.md`](../deploy/README.md). Other hosts are not tested or documented here; any of them would need the equivalent pieces (Node.js 18+, PostgreSQL with pgvector, an HTTPS reverse proxy).

### What's the cost to run GrowAgentAI?
The cost depends on your hosting, your database and the AI provider's pricing; none of these figures is measured in this repository, so check your providers' current price lists. The backend stores an estimated cost per reply, but it is a rough, character-based estimate using fixed rates in the code, not an invoice.

To bound spend, chat messages are limited per user (by default 10 per minute and 200 per 24 hours; see `CHAT_MAX_PER_MINUTE` and `CHAT_MAX_PER_DAY`).

## Security & Privacy

### Is my data secure?
The application implements:
- HTTPS (terminated by the reverse proxy in front of the backend)
- Session tokens (JWT, valid 24 hours) and optional two-factor authentication (TOTP)
- Salted scrypt password hashing
- Rate limiting, a CORS allow-list and standard security headers (Helmet)
- Ownership checks: a user can only read or change their own sessions, chats and goals

The project is **not certified or audited**, and some protections are not implemented yet (for example audit logging and application-level encryption of stored data). See [Security notes](09_SECURITY.md) and the [Security policy](../SECURITY.md).

### What data is collected?
GrowAgentAI stores:
- Account information: name, email, a password hash, and optionally age, gender, occupation and coaching style
- Goals and coaching sessions
- The full text of your conversations with the coach
- Two-factor authentication settings

Your messages, name, age, gender and occupation, and your goal text are sent to the AI provider (OpenAI by default) to produce the coach's replies, and your messages are also sent to OpenAI to search the knowledge base. If Sentry error monitoring is enabled by the operator, error reports and feedback text may reach it too.

What happens to your data in a given deployment depends on its operator, not on this repository. See [Compliance status](10_COMPLIANCE.md) for the complete list of stored data, recipients and gaps.

### How do you handle GDPR/CCPA?
GrowAgentAI is **not yet compliant** with GDPR or CCPA. There is no personal-data export or deletion endpoint, no consent flow, and no data-processing documentation. Do not operate it for users in those jurisdictions without them. [Compliance status](10_COMPLIANCE.md) lists what an operator would need to put in place.

## Performance & Scaling

### How many users can it handle?
This has not been measured; there are no load-test results. The backend runs as a single process on a single server. Rate-limit counters are kept in memory per process, so running several instances would need a shared store first. See [Architecture](03_ARCHITECTURE.md).

### What's the AI response time?
It depends on the model, the length of the conversation and the provider's load, and it is not measured here. Responses are **not streamed**: the reply appears when the model has finished generating it.

### Can I use a different AI model?
Models are configured with environment variables (see `backend/.env.example` and `backend/src/config/providers.ts`):
- OpenAI is the primary provider (`OPENAI_MODEL`), with a second OpenAI model as automatic fallback (`OPENAI_FALLBACK_MODEL`)
- Anthropic Claude is optional: it is used only when both `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` are set, and it is tried after the OpenAI models
- Any other provider (for example a local model) would need a new provider class implementing the interface in `backend/src/types/providers.ts`

## Development & Contributing

### How do I contribute?
1. Read the [Contributing Guide](../CONTRIBUTING.md)
2. Check [Issues](https://github.com/hvilleg-dev/GrowAgentAI/issues)
3. Fork the repository
4. Make changes
5. Submit a PR with tests
6. Wait for review

The Contributing Guide describes the code standards, tests and PR process. CI runs type checking, the tests and the build.

### Can I fork and run my own version?
Absolutely! You can:
1. Fork the repo
2. Make changes
3. Deploy your version
4. Modify anything

You must:
- Keep the MIT license
- Give credit to original project
- Share improvements (optional but appreciated)

If you deploy your own copy, review the CORS allow-list in `backend/src/createApp.ts` and the rest of the [operator checklist](09_SECURITY.md#operator-checklist).

### Is there an API?
Yes, a REST API with endpoints for:
- Authentication and two-factor authentication
- Goals (create, read, update, delete)
- Sessions (create, read, pause/resume, close, delete)
- Chat messages and chat history (one request, one complete response; no streaming)
- User feedback

There are no analytics or knowledge-base search endpoints. See [API Reference](04_API_REFERENCE.md).

### Can I build a mobile app?
There is no mobile app today. The repository contains a React web app and an Electron desktop package. Anyone building another client would use the REST API above; see the [Frontend Guide](05_FRONTEND.md) for how the web client is built.

## Troubleshooting

### The backend won't start
1. Check that `backend/.env` exists (the backend only reads that file) and that `DATABASE_URL` is set
2. With `NODE_ENV=production`, `JWT_SECRET` must be a random value of at least 32 characters, otherwise the server refuses to start
3. Check that port 3000 is free (the backend listens on `localhost:3000`; the web dev server uses 5173)
4. On the production server, read the logs with `journalctl --user -u growagent-backend -f` (see [`deploy/README.md`](../deploy/README.md))

See [Troubleshooting Guide](12_TROUBLESHOOTING.md).

### Database connection failed
1. Check the database is running and `DATABASE_URL` in `backend/.env` is correct
2. The database must have the pgvector extension
3. A hosted database that requires TLS needs it in the connection string (for example `?sslmode=verify-full`); `DB_SSL=true` also encrypts but does not verify the server's certificate
4. Pending migrations are applied at startup; to check or apply them by hand, run `npm run migrate:status` and `npm run migrate` from `backend/` (take a database backup first when the database holds real data)

### Chat returns errors
- **429 (`RATE_LIMIT_ERROR`)**: you hit one of the app's own rate limits; wait and retry
- **502 (`PROVIDER_ERROR`)** or **500**: the AI provider failed or none is configured. Check `OPENAI_API_KEY` and `OPENAI_MODEL`, and your provider's status page. The backend tries the fallback model automatically
- **403 (`CRISIS_DETECTED_ERROR`)**: the message matched the built-in crisis keyword list and was not processed
- **409 (`SESSION_CLOSED`)**: the session is closed or its 45-minute window has expired; start a new one

See [Troubleshooting Guide](12_TROUBLESHOOTING.md).

## Roadmap & Future

### What's coming next?
Planned work is tracked in the [Roadmap](13_ROADMAP.md). Items there are plans, not shipped features and not commitments; check the code and the [changelog](../CHANGELOG.md) for what exists. The milestone-based progress engine is a specification only ([PROGRESS_ENGINE_SPEC.md](PROGRESS_ENGINE_SPEC.md)).

### Can I request features?
Yes! Open a [Feature Request](https://github.com/hvilleg-dev/GrowAgentAI/issues/new?template=feature_request.md) on GitHub.

## Support & Community

### Where can I get help?
1. **Documentation:** [Start Here](00_START_HERE.md)
2. **Troubleshooting:** [Common Issues](12_TROUBLESHOOTING.md)
3. **Discord:** [Join Community](https://discord.gg/growagentai)
4. **GitHub Issues:** [Report Bug](https://github.com/hvilleg-dev/GrowAgentAI/issues)
5. **Email:** support@growagentai.com (placeholder)

### How do I report security issues?
**Important:** Do NOT use GitHub Issues for security!

See [Security Policy](../SECURITY.md) for:
- How to report vulnerabilities
- Email address
- Responsible disclosure

### Who is behind this?
GrowAgentAI is an open-source project hosted on GitHub. See the repository and the [Contributing Guide](../CONTRIBUTING.md).

### How can I support the project?
- Star on GitHub
- Report bugs
- Join Discord
- Contribute code
- Spread the word

---

[Back to Docs](00_START_HERE.md) | [Troubleshooting](12_TROUBLESHOOTING.md)
