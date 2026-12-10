import OpenAI from 'openai';
import * as Sentry from '@sentry/node';
import { AppDataSource } from '@/database/db';
import { createHash } from 'crypto';
import { getEmbeddingModel } from '@/config/embeddings';
import { getRagConfig, type RagConfig } from '@/config/rag';
import { FAITH_GATED_FILE_PATTERN } from '@/config/faithGate';
import { RAG_KIND_LABELS, ragKindOf, type RagKind } from '@/config/ragKinds';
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
  /** Kind of material, told by the file name (config/ragKinds.ts). When absent it is worked out from `archivo`. */
  kind?: RagKind;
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
  /** Fragments below this cosine similarity are dropped (method and pattern fragments). */
  minSimilarity?: number;
  /** The same for safeguard fragments (lower) and for topic fragments (higher). */
  alertMinSimilarity?: number;
  topicMinSimilarity?: number;
  /** Most fragments of one file in the result. */
  maxPerFile?: number;
  /** Step of the process (FOCUS, EXPLORE, OPTIONS, ACTION, REVIEW): the method fragment shown is the one of this step. */
  phase?: string | null;
  /** Fragments the coach was already shown in the last turns: they are not repeated. */
  excludeIds?: string[];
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
  const selection: SelectionOptions = {
    topK: options.topK ?? defaults.topK,
    minSimilarity: options.minSimilarity ?? defaults.minSimilarity,
    alertMinSimilarity: options.alertMinSimilarity ?? defaults.alertMinSimilarity,
    topicMinSimilarity: options.topicMinSimilarity ?? defaults.topicMinSimilarity,
    maxPerFile: options.maxPerFile ?? defaults.maxPerFile,
    phase: options.phase,
    idioma,
    excludeIds: options.excludeIds
  };
  const topK = selection.topK;
  try {
    // Generate query embedding
    const queryEmbedding = await (options.embed ?? getEmbedding)(query);

    // The nearest fragments by cosine similarity: more than will be shown, because the selection below
    // (kind, step, one file at a time, no repeats) discards some of them.
    const result = await AppDataSource.query(
      `SELECT id, archivo, seccion, contenido,
              1 - (vector <=> $1::vector) as similarity
       FROM knowledge_chunks
       WHERE idioma = $2
         AND ($4::boolean OR archivo !~ $5)
       ORDER BY vector <=> $1::vector
       LIMIT $3`,
      [JSON.stringify(queryEmbedding), idioma, candidateLimit(topK), options.allowFaith === true, FAITH_GATED_FILE_PATTERN]
    );

    const candidates: KnowledgeChunk[] = result.map((row: any) => ({
      id: row.id,
      archivo: row.archivo,
      seccion: row.seccion,
      contenido: row.contenido,
      similarity: Number(row.similarity),
      kind: ragKindOf(row.archivo)
    }));
    return selectChunks(candidates, selection);
  } catch (error) {
    reportSearchFailure(error, idioma, topK);
    return [];
  }
}

export interface SelectionOptions {
  topK: number;
  minSimilarity: number;
  alertMinSimilarity: number;
  topicMinSimilarity: number;
  maxPerFile: number;
  phase?: string | null;
  idioma?: string | null;
  excludeIds?: string[];
}

const CANDIDATE_FACTOR = 4;
const CANDIDATE_MAX = 32;
/** How many nearest fragments are read before choosing the ones shown. */
export const candidateLimit = (topK: number): number => Math.min(CANDIDATE_MAX, Math.max(1, topK) * CANDIDATE_FACTOR);

/**
 * Chooses the fragments of this turn among the nearest ones (ordered by similarity, best first):
 *  - each kind has its own threshold: safeguards a lower one, topics a higher one;
 *  - at most ONE safeguard, and it goes first (it takes precedence over the rest);
 *  - at most ONE method fragment, and only one of the current step (or one that belongs to no particular step), so the
 *    method does not take every slot;
 *  - at most `maxPerFile` from the same file;
 *  - nothing that was shown in the last turns;
 *  - never more than `topK`.
 */
export function selectChunks(candidates: KnowledgeChunk[], options: SelectionOptions): KnowledgeChunk[] {
  const language = toRagLanguage(options.idioma);
  const stepWords = Object.values(PHASE_WORDS[language]);
  const currentStep = options.phase ? PHASE_WORDS[language][options.phase] : undefined;
  const stepOf = (seccion: string): string | undefined => {
    const title = (seccion ?? '').trim().toLowerCase();
    return stepWords.find(word => title.startsWith(`${word}:`));
  };
  const methodFits = (chunk: KnowledgeChunk): boolean => {
    const step = stepOf(chunk.seccion);
    return !step || !currentStep || step === currentStep;
  };
  const threshold = (kind: RagKind): number =>
    kind === 'alerta' ? options.alertMinSimilarity : kind === 'tema' ? options.topicMinSimilarity : options.minSimilarity;
  const excluded = new Set(options.excludeIds ?? []);
  const kindOf = (chunk: KnowledgeChunk): RagKind => chunk.kind ?? ragKindOf(chunk.archivo);

  const eligible = candidates
    .filter(chunk => !excluded.has(chunk.id))
    .map(chunk => ({ ...chunk, kind: kindOf(chunk) }))
    .filter(chunk => chunk.similarity >= threshold(chunk.kind));

  const chosen: KnowledgeChunk[] = [];
  const perFile = new Map<string, number>();
  const take = (chunk: KnowledgeChunk): void => {
    chosen.push(chunk);
    perFile.set(chunk.archivo, (perFile.get(chunk.archivo) ?? 0) + 1);
  };

  const alert = eligible.find(chunk => chunk.kind === 'alerta');
  if (alert && chosen.length < options.topK) take(alert);
  const method = eligible.find(chunk => chunk.kind === 'metodo' && methodFits(chunk));
  if (method && chosen.length < options.topK) take(method);
  for (const chunk of eligible) {
    if (chosen.length >= options.topK) break;
    if (chosen.includes(chunk) || chunk.kind === 'alerta' || chunk.kind === 'metodo') continue;
    if ((perFile.get(chunk.archivo) ?? 0) >= options.maxPerFile) continue;
    take(chunk);
  }

  // The safeguard first; the others by similarity.
  return [...chosen].sort((a, b) => (a.kind === 'alerta' ? -1 : 0) - (b.kind === 'alerta' ? -1 : 0) || b.similarity - a.similarity);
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
      ? 'Reference material retrieved for this turn. Use it only if it helps the person; do not quote it or copy it; take at most ONE question from it, in your own words, and keep the coach rules (one main question per turn, no unsolicited advice). The label of each item says what kind of material it is; an ALERT takes precedence over the rest.'
      : 'Material de referencia recuperado para este turno. Úsalo solo si ayuda a la persona; no lo cites ni lo copies; toma como máximo UNA pregunta de él, con tus palabras, y mantén las reglas del coach (una pregunta principal por turno, sin consejos no solicitados). La etiqueta de cada elemento indica de qué tipo de material se trata; una ALERTA manda sobre lo demás.';
  const title = language === 'en' ? 'KNOWLEDGE BASE SUPPORT (optional)' : 'APOYO DE LA BASE DE CONOCIMIENTO (opcional)';
  const labels = RAG_KIND_LABELS[language];
  const items = chunks.map(
    (chunk, index) => `${index + 1}) [${labels[chunk.kind ?? ragKindOf(chunk.archivo)]}] ${truncateAtWord(chunk.contenido, maxCharsPerChunk)}`
  );
  return `\n--- ${title} ---\n${intro}\n${items.join('\n')}\n---`;
}

/** What the chat turn tells the retriever about the conversation. */
export interface RetrievalContext {
  /** The person has spoken about faith (config/faithGate.ts). */
  allowFaith?: boolean;
  /** Step of the process now. */
  phase?: string | null;
  /** Fragments shown in the last turns. */
  excludeIds?: string[];
}

/** What the chat controller depends on, so tests can give it fixed fragments without the embeddings service. */
export interface KnowledgeRetriever {
  config: RagConfig;
  search(query: string, idioma: string, options?: RetrievalContext): Promise<KnowledgeChunk[]>;
}

export function createKnowledgeRetriever(env: NodeJS.ProcessEnv = process.env): KnowledgeRetriever {
  const config = getRagConfig(env);
  return {
    config,
    search: (query, idioma, context) =>
      searchKnowledge(query, idioma, {
        topK: config.topK,
        minSimilarity: config.minSimilarity,
        alertMinSimilarity: config.alertMinSimilarity,
        topicMinSimilarity: config.topicMinSimilarity,
        maxPerFile: config.maxPerFile,
        allowFaith: context?.allowFaith === true,
        phase: context?.phase,
        excludeIds: context?.excludeIds
      })
  };
}
