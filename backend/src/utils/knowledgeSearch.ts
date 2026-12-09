import OpenAI from 'openai';
import * as Sentry from '@sentry/node';
import { AppDataSource } from '@/database/db';
import { getEmbeddingModel } from '@/config/embeddings';
import logger from './logger';

let openai: OpenAI | null = null;
const embeddingCache = new Map<string, number[]>();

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
  archivo: string;
  seccion: string;
  contenido: string;
  similarity: number;
}

async function getEmbedding(text: string): Promise<number[]> {
  const cacheKey = text.substring(0, 100);
  if (embeddingCache.has(cacheKey)) {
    return embeddingCache.get(cacheKey)!;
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

export async function searchKnowledge(
  query: string,
  idioma: string = 'es',
  topK: number = 3
): Promise<KnowledgeChunk[]> {
  try {
    // Generate query embedding
    const queryEmbedding = await getEmbedding(query);

    // Search using cosine similarity
    const result = await AppDataSource.query(
      `SELECT archivo, seccion, contenido,
              1 - (vector <=> $1::vector) as similarity
       FROM knowledge_chunks
       WHERE idioma = $2
       ORDER BY vector <=> $1::vector
       LIMIT $3`,
      [JSON.stringify(queryEmbedding), idioma, topK]
    );

    return result.map((row: any) => ({
      archivo: row.archivo,
      seccion: row.seccion,
      contenido: row.contenido,
      similarity: row.similarity
    }));
  } catch (error) {
    reportSearchFailure(error, idioma, topK);
    return [];
  }
}
