# Quick Start

The shortest path to a running local copy. Each step is explained in the [Installation Guide](01_INSTALLATION.md).

## Before you start

- Node.js 18+ and npm
- PostgreSQL with the pgvector extension (a local instance or a free [Neon](https://neon.tech) database), and an
  empty database ready to use
- An OpenAI API key (needed for chat)

## Backend (port 3000)

```bash
git clone https://github.com/hvilleg-dev/GrowAgentAI.git
cd GrowAgentAI/backend

npm install
cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env
# edit backend/.env and set DATABASE_URL, JWT_SECRET and OPENAI_API_KEY

npm run dev                   # applies pending migrations, then listens on http://localhost:3000
```

Check it:

```bash
curl http://localhost:3000/health
```

## Web app (port 5173)

In a second terminal:

```bash
cd GrowAgentAI/frontend/packages/web
```

Create `.env.development.local` containing `VITE_API_URL=http://localhost:3000`, then:

```bash
npm install
npm run dev                   # http://localhost:5173
```

Open http://localhost:5173 and register your own user (there is no demo account).

## Next

- [Installation Guide](01_INSTALLATION.md) - database options, every environment variable, migrations
- [Architecture](03_ARCHITECTURE.md) - how the system fits together
- [Testing Guide](07_TESTING.md) - run the test suites
- [Troubleshooting](12_TROUBLESHOOTING.md) - if something does not start
- [FAQ](11_FAQ.md) - common questions

---

[Back to README](../README.md) | [Full Installation](01_INSTALLATION.md)
