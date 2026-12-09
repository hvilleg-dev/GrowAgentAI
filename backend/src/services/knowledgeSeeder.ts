import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import type { Pool } from 'pg';
import { EMBEDDING_DIMENSIONS } from '@/config/embeddings';

/**
 * Loads the RAG corpus into `knowledge_chunks`. Used by the manual `seed:kb` script
 * (scripts/seedKnowledgeBase.ts); kept free of any database singleton or API client so it can
 * be tested with a fake embedding provider.
 *
 * Running it again on the same corpus changes nothing: a chunk is identified by
 * (idioma, archivo, seccion, content_hash), already-indexed chunks are not embedded again and
 * the insert is an upsert on that key.
 */

const CHUNK_SIZE_TOKENS = 400;
const EMBED_BATCH_SIZE = 20;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export interface EmbeddingProvider {
  /** One vector of EMBEDDING_DIMENSIONS numbers per text, in the same order. */
  embed(texts: string[]): Promise<number[][]>;
}

export interface CorpusFile {
  idioma: string;
  archivo: string;
  contenido: string;
}

export interface Chunk {
  idioma: string;
  archivo: string;
  seccion: string;
  contenido: string;
  tokens: number;
  contentHash: string;
}

export interface SeedOptions {
  /** Delete indexed chunks that are no longer in the corpus (only for languages present in it). */
  prune: boolean;
  /** Report what would change without embedding or writing anything. */
  dryRun: boolean;
  log?: (line: string) => void;
}

export interface SeedReport {
  dryRun: boolean;
  corpusChunks: number;
  alreadyIndexed: number;
  inserted: number;
  pruned: number;
}

/** md5 of the UTF-8 text; the same value as `md5(contenido)` in PostgreSQL (migration backfill). */
export function contentHash(text: string): string {
  return createHash('md5').update(text, 'utf8').digest('hex');
}

const keyOf = (idioma: string, archivo: string, seccion: string | null, hash: string): string =>
  JSON.stringify([idioma, archivo, seccion, hash]);

// Approximate: ~4 characters per token.
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function chunkText(text: string, archivo: string, seccion: string, idioma: string): Omit<Chunk, 'contentHash'>[] {
  const chunks: Omit<Chunk, 'contentHash'>[] = [];
  const paragraphs = text.split('\n\n').filter(p => p.trim().length > 0);

  let currentChunk = '';
  let currentTokens = 0;

  for (const para of paragraphs) {
    const paraTokens = estimateTokens(para);

    if (currentTokens + paraTokens > CHUNK_SIZE_TOKENS && currentChunk.length > 0) {
      chunks.push({ archivo, seccion: seccion || 'general', contenido: currentChunk.trim(), tokens: currentTokens, idioma });

      // Overlap: reuse the last lines of the previous chunk.
      const lines = currentChunk.split('\n');
      currentChunk = lines.slice(Math.max(0, lines.length - 3)).join('\n');
      currentTokens = estimateTokens(currentChunk);
    }

    currentChunk += (currentChunk ? '\n\n' : '') + para;
    currentTokens = estimateTokens(currentChunk);
  }

  if (currentChunk.trim().length > 0) {
    chunks.push({ archivo, seccion: seccion || 'general', contenido: currentChunk.trim(), tokens: currentTokens, idioma });
  }

  return chunks;
}

function splitSections(contenido: string): { seccion: string; contenido: string }[] {
  const sections: { seccion: string; contenido: string }[] = [];
  let currentSection = 'general';
  let sectionContent = '';

  for (const line of contenido.split('\n')) {
    if (/^#{1,3}\s/.test(line)) {
      if (sectionContent.trim()) sections.push({ seccion: currentSection, contenido: sectionContent.trim() });
      currentSection = line.replace(/^#+\s/, '').trim();
      sectionContent = '';
    } else {
      sectionContent += (sectionContent ? '\n' : '') + line;
    }
  }
  if (sectionContent.trim()) sections.push({ seccion: currentSection, contenido: sectionContent.trim() });
  return sections;
}

/**
 * Splits the corpus into chunks (same strategy as before: sections by heading, ~400 tokens).
 * A chunk that repeats an identical one in the same file and section is kept once.
 */
export function chunkCorpus(files: CorpusFile[]): Chunk[] {
  const unique = new Map<string, Chunk>();
  for (const file of files) {
    for (const section of splitSections(file.contenido)) {
      for (const chunk of chunkText(section.contenido, file.archivo, section.seccion, file.idioma)) {
        const hash = contentHash(chunk.contenido);
        const key = keyOf(chunk.idioma, chunk.archivo, chunk.seccion, hash);
        if (!unique.has(key)) unique.set(key, { ...chunk, contentHash: hash });
      }
    }
  }
  return [...unique.values()];
}

/** Reads `<dir>/es/*.md` and `<dir>/en/*.md`. */
export function readCorpusFiles(dir: string): CorpusFile[] {
  const files: CorpusFile[] = [];
  for (const idioma of ['es', 'en']) {
    const languageDir = path.join(dir, idioma);
    if (!fs.existsSync(languageDir)) continue;
    for (const archivo of fs.readdirSync(languageDir).filter(name => name.endsWith('.md')).sort()) {
      files.push({ idioma, archivo, contenido: fs.readFileSync(path.join(languageDir, archivo), 'utf-8') });
    }
  }
  return files;
}

async function embedAll(embedder: EmbeddingProvider, chunks: Chunk[], log: (line: string) => void): Promise<number[][]> {
  const vectors: number[][] = [];
  for (let i = 0; i < chunks.length; i += EMBED_BATCH_SIZE) {
    const batch = chunks.slice(i, i + EMBED_BATCH_SIZE);
    log(`  Embedding batch ${Math.floor(i / EMBED_BATCH_SIZE) + 1}/${Math.ceil(chunks.length / EMBED_BATCH_SIZE)}...`);
    const result = await embedder.embed(batch.map(chunk => chunk.contenido));
    if (result.length !== batch.length || result.some(vector => vector.length !== EMBEDDING_DIMENSIONS)) {
      throw new Error(`The embedding provider must return ${batch.length} vectors of ${EMBEDDING_DIMENSIONS} numbers.`);
    }
    vectors.push(...result);
  }
  return vectors;
}

/**
 * Indexes `chunks`. New chunks are embedded and upserted in one transaction together with the
 * optional prune, so a failure leaves the table as it was.
 */
export async function seedChunks(
  pool: Pick<Pool, 'query' | 'connect'>,
  embedder: EmbeddingProvider,
  chunks: Chunk[],
  options: SeedOptions
): Promise<SeedReport> {
  const log = options.log ?? (() => undefined);

  const { rows: [{ present }] } = await pool.query("SELECT to_regclass('knowledge_chunks') IS NOT NULL AS present");
  if (!present) throw new Error('Table knowledge_chunks does not exist. Run `npm run migrate` first.');

  if (options.prune && chunks.length === 0) {
    throw new Error('Refusing to prune: the corpus produced no chunks, so every indexed chunk would be removed.');
  }

  const languages = [...new Set(chunks.map(chunk => chunk.idioma))];
  const { rows: indexed } = await pool.query(
    'SELECT idioma, archivo, seccion, content_hash FROM knowledge_chunks WHERE idioma = ANY($1::text[])',
    [languages]
  );
  const indexedKeys = new Set<string>(
    indexed.map((row: { idioma: string; archivo: string; seccion: string | null; content_hash: string }) =>
      keyOf(row.idioma, row.archivo, row.seccion, row.content_hash)
    )
  );

  const corpusKeys = new Set(chunks.map(chunk => keyOf(chunk.idioma, chunk.archivo, chunk.seccion, chunk.contentHash)));
  const toInsert = chunks.filter(chunk => !indexedKeys.has(keyOf(chunk.idioma, chunk.archivo, chunk.seccion, chunk.contentHash)));
  const stale = options.prune
    ? indexed.filter(
        (row: { idioma: string; archivo: string; seccion: string | null; content_hash: string }) =>
          !corpusKeys.has(keyOf(row.idioma, row.archivo, row.seccion, row.content_hash))
      )
    : [];

  const report: SeedReport = {
    dryRun: options.dryRun,
    corpusChunks: chunks.length,
    alreadyIndexed: chunks.length - toInsert.length,
    inserted: toInsert.length,
    pruned: stale.length
  };
  if (options.dryRun) return report;

  const vectors = toInsert.length > 0 ? await embedAll(embedder, toInsert, log) : [];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const [index, chunk] of toInsert.entries()) {
      await client.query(
        `INSERT INTO knowledge_chunks (archivo, seccion, contenido, tokens, vector, idioma, content_hash)
         VALUES ($1, $2, $3, $4, $5::vector, $6, $7)
         ON CONFLICT (idioma, archivo, seccion, content_hash)
         DO UPDATE SET tokens = EXCLUDED.tokens, vector = EXCLUDED.vector`,
        [chunk.archivo, chunk.seccion, chunk.contenido, chunk.tokens, `[${vectors[index].join(',')}]`, chunk.idioma, chunk.contentHash]
      );
    }
    for (const row of stale) {
      await client.query(
        `DELETE FROM knowledge_chunks
         WHERE idioma = $1 AND archivo = $2 AND seccion IS NOT DISTINCT FROM $3 AND content_hash = $4`,
        [row.idioma, row.archivo, row.seccion, row.content_hash]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return report;
}

/** `host:port/database` of a connection URL, never the credentials. */
export function describeTarget(databaseUrl: string): string {
  const { host, database } = parseTarget(databaseUrl);
  return `${host}/${database}`;
}

function parseTarget(databaseUrl: string): { hostname: string; host: string; database: string } {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid connection URL.');
  }
  // A `host` query parameter overrides the host part for the pg driver.
  const hostname = parsed.searchParams.get('host') || parsed.searchParams.get('hostaddr') || parsed.hostname;
  const port = parsed.port || '5432';
  return { hostname, host: `${hostname}:${port}`, database: parsed.pathname.replace(/^\//, '') };
}

/**
 * The seeder writes to a database, so it refuses anything that is not on this machine unless
 * the caller passes --confirm-remote on purpose.
 */
export function assertSeedTargetAllowed(databaseUrl: string, confirmRemote: boolean): void {
  const { hostname, host, database } = parseTarget(databaseUrl);
  if (LOCAL_HOSTS.has(hostname) || confirmRemote) return;
  throw new Error(
    `Refusing to seed ${host}/${database}: it is not a local database. ` +
      'If you are sure, take a backup and run again with --confirm-remote.'
  );
}

export interface SeedArgs {
  prune: boolean;
  dryRun: boolean;
  confirmRemote: boolean;
  help: boolean;
}

export function parseSeedArgs(argv: string[]): SeedArgs {
  const args: SeedArgs = { prune: false, dryRun: false, confirmRemote: false, help: false };
  for (const arg of argv) {
    if (arg === '--prune') args.prune = true;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--confirm-remote') args.confirmRemote = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`Unknown option: ${arg}. Use --help.`);
  }
  return args;
}
