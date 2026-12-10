/**
 * Settings of the RAG retrieval that feeds the coach. Everything has a default and can be changed from the
 * environment without a deploy of code (a restart is enough). Invalid values fall back to the default.
 *
 *   RAG_ENABLED           [true]  Set to false/0/off to stop injecting retrieved fragments (the chat keeps working).
 *   RAG_TOP_K             [4]     How many fragments are retrieved per turn (1 to 8).
 *   RAG_MIN_SIMILARITY    [0.30]  Cosine similarity (0 to 1) a fragment needs to be used. Below it nothing is injected,
 *                                 so a "hola" does not drag in unrelated text. A first value: calibrate it with the
 *                                 real corpus (see docs/RAG_ARCHITECTURE_ES.md).
 *   RAG_CHUNK_MAX_CHARS   [800]   Longest piece of one fragment that is shown to the model (200 to 2000).
 */
export interface RagConfig {
  enabled: boolean;
  topK: number;
  minSimilarity: number;
  chunkMaxChars: number;
}

export const RAG_DEFAULTS: RagConfig = { enabled: true, topK: 4, minSimilarity: 0.3, chunkMaxChars: 800 };

function readNumber(raw: string | undefined, fallback: number, min: number, max: number, integer: boolean): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) return fallback;
  return integer ? Math.floor(value) : value;
}

export function getRagConfig(env: NodeJS.ProcessEnv = process.env): RagConfig {
  const enabledRaw = env.RAG_ENABLED?.trim().toLowerCase();
  return {
    enabled: !(enabledRaw === 'false' || enabledRaw === '0' || enabledRaw === 'off' || enabledRaw === 'no'),
    topK: readNumber(env.RAG_TOP_K, RAG_DEFAULTS.topK, 1, 8, true),
    minSimilarity: readNumber(env.RAG_MIN_SIMILARITY, RAG_DEFAULTS.minSimilarity, 0, 1, false),
    chunkMaxChars: readNumber(env.RAG_CHUNK_MAX_CHARS, RAG_DEFAULTS.chunkMaxChars, 200, 2000, true)
  };
}
