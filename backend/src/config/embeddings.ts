/**
 * The embedding model behind the RAG index. The seeder (which writes the vectors) and the
 * search (which embeds the query) must use the same model, so both read it from here.
 * The `knowledge_chunks.vector` column holds EMBEDDING_DIMENSIONS values.
 */
export const DEFAULT_EMBEDDING_MODEL = 'text-embedding-3-small';
export const EMBEDDING_DIMENSIONS = 1536;

export function getEmbeddingModel(env: NodeJS.ProcessEnv = process.env): string {
  return env.OPENAI_EMBEDDING_MODEL?.trim() || DEFAULT_EMBEDDING_MODEL;
}
