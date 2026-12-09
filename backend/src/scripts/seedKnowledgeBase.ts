import * as fs from 'fs';
import * as path from 'path';
import OpenAI from 'openai';
import { Pool } from 'pg';
import { getEmbeddingModel } from '@/config/embeddings';
import {
  assertSeedTargetAllowed,
  chunkCorpus,
  describeTarget,
  parseSeedArgs,
  readCorpusFiles,
  seedChunks,
  type EmbeddingProvider
} from '@/services/knowledgeSeeder';

const USAGE = `Usage: npm run seed:kb -- [options]

Loads the RAG corpus (GROW_KB_SOURCE_PATH, with es/ and en/ folders) into knowledge_chunks.
Safe to run more than once: chunks already indexed are skipped.

Options:
  --dry-run          Show what would be added/removed. Writes nothing, needs no OPENAI_API_KEY.
  --prune            Also remove indexed chunks that are no longer in the corpus.
  --confirm-remote   Allow a database that is not on this machine (take a backup first).
  --help             Show this help.

Environment: DATABASE_URL, GROW_KB_SOURCE_PATH, OPENAI_API_KEY (not needed with --dry-run).`;

function resolveKnowledgeBasePath(): string {
  // Ingestion is an explicit maintenance task, separate from application runtime.
  // Never infer the source corpus from GROW_PROMPTS_PATH or a Docker volume.
  const configuredPath = process.env.GROW_KB_SOURCE_PATH?.trim();
  if (!configuredPath) {
    throw new Error(
      'Set GROW_KB_SOURCE_PATH to a source corpus directory containing es/ and en/. ' +
      'RAG retrieval at runtime uses PostgreSQL/pgvector and does not require these files.'
    );
  }

  const resolved = path.resolve(configuredPath);
  if (!fs.existsSync(path.join(resolved, 'es')) || !fs.existsSync(path.join(resolved, 'en'))) {
    throw new Error(`Invalid GROW_KB_SOURCE_PATH: ${resolved}. Expected es/ and en/ subdirectories.`);
  }
  return resolved;
}

function openAiEmbeddings(apiKey: string): EmbeddingProvider {
  const client = new OpenAI({ apiKey });
  const model = getEmbeddingModel();
  return {
    async embed(texts: string[]): Promise<number[][]> {
      const response = await client.embeddings.create({ model, input: texts });
      return response.data.map(item => item.embedding);
    }
  };
}

async function main(): Promise<void> {
  const args = parseSeedArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set.');

  // Show where this will write, and stop before touching anything if it is not a local database.
  console.log(`🎯 Target database: ${describeTarget(databaseUrl)}`);
  assertSeedTargetAllowed(databaseUrl, args.confirmRemote);
  console.log(`   mode: ${args.dryRun ? 'dry run (nothing is written)' : 'write'}${args.prune ? ', prune' : ''}`);

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey && !args.dryRun) throw new Error('OPENAI_API_KEY is not set (not needed with --dry-run).');

  const files = readCorpusFiles(resolveKnowledgeBasePath());
  console.log(`\n📚 Found ${files.length} knowledge base files`);
  const chunks = chunkCorpus(files);
  console.log(`✂️  Created ${chunks.length} chunks`);

  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const embedder = apiKey ? openAiEmbeddings(apiKey) : { embed: async () => { throw new Error('unreachable in a dry run'); } };
    const report = await seedChunks(pool, embedder, chunks, { prune: args.prune, dryRun: args.dryRun, log: console.log });

    const verb = report.dryRun ? 'would be' : 'were';
    console.log(`\n✅ ${report.inserted} chunks ${verb} added, ${report.alreadyIndexed} already indexed, ${report.pruned} ${verb} removed.`);
    const { rows } = await pool.query('SELECT COUNT(*)::int AS total FROM knowledge_chunks');
    console.log(`✨ Total chunks in DB: ${rows[0].total}`);
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error('❌ Error:', error instanceof Error ? error.message : error);
  process.exit(1);
});
