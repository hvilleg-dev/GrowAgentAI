import OpenAI from 'openai';
import * as Sentry from '@sentry/node';
import { AppDataSource } from '@/database/db';
import { createHash } from 'crypto';
import { getEmbeddingModel } from '@/config/embeddings';
import { getRagConfig, type RagConfig } from '@/config/rag';
import { FAITH_GATED_FILE_PATTERN } from '@/config/faithGate';
import logger from './logger';
import { LruCache } from './lruCache';

let openai: OpenAI | null = null;
/** Query embeddings already computed. Bounded: the server has little memory. */
const EMBEDDING_CACHE_SIZE = 256;
const embeddingCache = new LruCache<number[]>(EMBEDDING_CACHE_SIZE);

function getOpenAIClient(): OpenAI {
  if (!openai && process.env.OPENAI_API_KEY) {
    openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  if (!openai) {
    throw new Error('OpenAI API key not configured');
  }
  return openai;
}

export interface KnowledgeChunk {
  id: string;
  archivo: string;
  seccion: string;
  contenido: string;
  similarity: number;
}

/** Two different texts must never share a key (the old key was the first 100 characters), and the model is part of it. */
export function embeddingCacheKey(text: string, model: string = getEmbeddingModel()): string {
  return createHash('sha256').update(model).update('\0').update(text).digest('hex');
}

async function getEmbedding(text: string): Promise<number[]> {
  const cacheKey = embeddingCacheKey(text);
  const cached = embeddingCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  // If OpenAI API key missing, use dummy embedding for testing
  if (!process.env.OPENAI_API_KEY) {
    const seed = text.charCodeAt(0) || 0;
    const dummy = [0.2 + (seed % 10) / 100, 0.3, 0.4, 0.5, 0.6];
    const embedding = dummy.concat(Array(1531).fill(0.01));
    embeddingCache.set(cacheKey, embedding);
    return embedding;
  }

  const client = getOpenAIClient();
  const response = await client.embeddings.create({
    model: getEmbeddingModel(),
    input: text
  });

  const embedding = response.data[0].embedding;
  embeddingCache.set(cacheKey, embedding);
  return embedding;
}

const UNDEFINED_TABLE = '42P01';

/**
 * A failed search must not go unnoticed: the chat keeps working without RAG context, but an
 * operator has to find out that retrieval is down (error log + Sentry event). Nothing derived
 * from the user's message is reported: not the text, not the query parameters.
 */
function reportSearchFailure(error: unknown, idioma: string, topK: number): void {
  const failure = error as { code?: string; message?: string; driverError?: { code?: string; message?: string } } | null;
  const code = failure?.driverError?.code ?? failure?.code;
  const reason = code === UNDEFINED_TABLE ? 'table_missing' : 'query_failed';
  const detail = (failure?.driverError?.message ?? failure?.message ?? 'unknown error').slice(0, 200);

  logger.error(
    reason === 'table_missing'
      ? 'Knowledge search failed: knowledge_chunks does not exist (run the migrations). Continuing without RAG context.'
      : 'Knowledge search failed. Continuing without RAG context.',
    { reason, code, detail, idioma, topK }
  );

  const event = new Error(`Knowledge search failed (${reason}${code ? `, ${code}` : ''}): ${detail}`);
  event.name = 'KnowledgeSearchError';
  Sentry.captureException(event, { tags: { component: 'rag', reason }, extra: { idioma, topK } });
}

export interface SearchOptions {
  /** How many fragments to retrieve. */
  topK?: number;
  /** Fragments below this cosine similarity are dropped. */
  minSimilarity?: number;
  /**
   * Whether the faith-gated fragments (see config/faithGate.ts) may be returned. Default: no. The chat opens it only
   * when the person has brought faith up.
   */
  allowFaith?: boolean;
  /** Replaces the embeddings call (tests). */
  embed?: (text: string) => Promise<number[]>;
}

/** The nearest fragments of the corpus in the person's language that are similar enough to the query. */
export async function searchKnowledge(
  query: string,
  idioma: string = 'es',
  options: SearchOptions = {}
): Promise<KnowledgeChunk[]> {
  const defaults = getRagConfig();
  const topK = options.topK ?? defaults.topK;
  const minSimilarity = options.minSimilarity ?? defaults.minSimilarity;
  try {
    // Generate query embedding
    const queryEmbedding = await (options.embed ?? getEmbedding)(query);

    // Search using cosine similarity
    const result = await AppDataSource.query(
      `SELECT id, archivo, seccion, contenido,
              1 - (vector <=> $1::vector) as similarity
       FROM knowledge_chunks
       WHERE idioma = $2
         AND ($4::boolean OR archivo !~ $5)
       ORDER BY vector <=> $1::vector
       LIMIT $3`,
      [JSON.stringify(queryEmbedding), idioma, topK, options.allowFaith === true, FAITH_GATED_FILE_PATTERN]
    );

    return result
      .map((row: any) => ({
        id: row.id,
        archivo: row.archivo,
        seccion: row.seccion,
        contenido: row.contenido,
        similarity: Number(row.similarity)
      }))
      .filter((chunk: KnowledgeChunk) => chunk.similarity >= minSimilarity);
  } catch (error) {
    reportSearchFailure(error, idioma, topK);
    return [];
  }
}

export type RagLanguage = 'es' | 'en';
const toRagLanguage = (idioma?: string | null): RagLanguage => (idioma === 'en' ? 'en' : 'es');

const PHASE_WORDS: Record<RagLanguage, Record<string, string>> = {
  es: { FOCUS: 'enfocar', EXPLORE: 'explorar', OPTIONS: 'elegir', ACTION: 'actuar', REVIEW: 'revisar' },
  en: { FOCUS: 'focus', EXPLORE: 'explore', OPTIONS: 'choose', ACTION: 'act', REVIEW: 'review' }
};

const QUERY_MAX_CHARS = 2000;
const GOAL_MAX_CHARS = 200;

/**
 * What is looked up: the person's message, plus the goal they are working on and the step of the process, so
 * "no sé por dónde empezar" lands near the material for that moment and not just near those words.
 */
export function buildRagQuery(input: { message: string; phase?: string | null; goal?: string | null; idioma?: string | null }): string {
  const language = toRagLanguage(input.idioma);
  const parts = [input.message.trim()];
  const goal = input.goal?.trim();
  if (goal) parts.push(`${language === 'en' ? 'Goal' : 'Meta'}: ${goal.slice(0, GOAL_MAX_CHARS)}`);
  const phaseWord = input.phase ? PHASE_WORDS[language][input.phase] : undefined;
  if (phaseWord) parts.push(`${language === 'en' ? 'Coaching step' : 'Paso del coaching'}: ${phaseWord}`);
  return parts.join('\n').slice(0, QUERY_MAX_CHARS);
}

/** Cuts at the last space before the limit (never in the middle of a word) and marks the cut. */
export function truncateAtWord(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/**
 * The block added to the prompt. The model sees the text only: not the file names or section titles (they carry
 * labels of the old seven-stage model), and it is told to use it as inspiration, never to quote it or to ask more
 * than one question, so that the corpus cannot override the coach's rules.
 */
export function formatKnowledgeContext(chunks: KnowledgeChunk[], idioma: string | null | undefined, maxCharsPerChunk: number): string {
  if (chunks.length === 0) return '';
  const language = toRagLanguage(idioma);
  const intro =
    language === 'en'
      ? 'Reference material retrieved for this turn. Use it only if it helps the person; do not quote it or copy it; take at most ONE question from it, in your own words, and keep the coach rules (one main question per turn, no unsolicited advice).'
      : 'Material de referencia recuperado para este turno. Úsalo solo si ayuda a la persona; no lo cites ni lo copies; toma como máximo UNA pregunta de él, con tus palabras, y mantén las reglas del coach (una pregunta principal por turno, sin consejos no solicitados).';
  const title = language === 'en' ? 'KNOWLEDGE BASE SUPPORT (optional)' : 'APOYO DE LA BASE DE CONOCIMIENTO (opcional)';
  const items = chunks.map((chunk, index) => `${index + 1}) ${truncateAtWord(chunk.contenido, maxCharsPerChunk)}`);
  return `\n--- ${title} ---\n${intro}\n${items.join('\n')}\n---`;
}

/** What the chat controller depends on, so tests can give it fixed fragments without the embeddings service. */
export interface KnowledgeRetriever {
  config: RagConfig;
  search(query: string, idioma: string, options?: { allowFaith?: boolean }): Promise<KnowledgeChunk[]>;
}

export function createKnowledgeRetriever(env: NodeJS.ProcessEnv = process.env): KnowledgeRetriever {
  const config = getRagConfig(env);
  return {
    config,
    search: (query, idioma, options) =>
      searchKnowledge(query, idioma, { topK: config.topK, minSimilarity: config.minSimilarity, allowFaith: options?.allowFaith === true })
  };
}
