import { ProviderConfig } from '@/types/providers';
import logger from '@/utils/logger';

/**
 * Builds the ordered provider list (order = fallback order) from environment
 * variables. Kept free of side effects so it can be unit-tested.
 *
 * - OpenAI primary (decision D3): `gpt-4o-mini` shuts down on 2027-01-14.
 * - A second OpenAI model is the fallback; an empty fallback model disables it.
 * - Names: LLM_MODEL_CHAT, LLM_MODEL_FALLBACK and LLM_REASONING_EFFORT_CHAT win over the older
 *   OPENAI_MODEL, OPENAI_FALLBACK_MODEL and OPENAI_REASONING_EFFORT, which keep working on their own.
 * - LLM_PROVIDER_ORDER (comma-separated ids: openai, openai-fallback, claude) fixes which entries are
 *   used and in what order; unknown ids are ignored, and if nothing valid remains the default order stays.
 * - Claude is registered only when both ANTHROPIC_API_KEY and ANTHROPIC_MODEL are set,
 *   so there is never a hard-coded (possibly retired) model.
 */
export function buildProviderConfigs(env: NodeJS.ProcessEnv = process.env): ProviderConfig[] {
  const maxCompletionTokens = Number(env.OPENAI_MAX_COMPLETION_TOKENS) || 2048;
  // OPENAI_PROMPT_CACHE=explicit marks the stable system prompt for caching (see OpenAIProvider). Anything else: off.
  const promptCache = env.OPENAI_PROMPT_CACHE === 'explicit' ? ('explicit' as const) : undefined;

  const providers: ProviderConfig[] = [
    {
      provider: 'openai',
      id: 'openai',
      apiKey: env.OPENAI_API_KEY || '',
      model: env.LLM_MODEL_CHAT || env.OPENAI_MODEL || 'gpt-6-luna',
      reasoningEffort: env.LLM_REASONING_EFFORT_CHAT || env.OPENAI_REASONING_EFFORT || 'none',
      maxCompletionTokens,
      promptCache
    }
  ];

  // An explicitly empty value disables the fallback; the new name wins over the old one.
  const openaiFallbackModel = env.LLM_MODEL_FALLBACK ?? env.OPENAI_FALLBACK_MODEL ?? 'gpt-6.1-terra';
  if (openaiFallbackModel) {
    providers.push({
      provider: 'openai',
      id: 'openai-fallback',
      apiKey: env.OPENAI_API_KEY || '',
      model: openaiFallbackModel,
      reasoningEffort: env.OPENAI_FALLBACK_REASONING_EFFORT || 'none',
      maxCompletionTokens,
      promptCache
    });
  }

  if (env.ANTHROPIC_API_KEY && env.ANTHROPIC_MODEL) {
    providers.push({
      provider: 'claude',
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.ANTHROPIC_MODEL
    });
  }

  return applyProviderOrder(providers, env.LLM_PROVIDER_ORDER);
}

/** Keeps only the listed provider ids, in the listed order. Nothing valid listed: the default order stays. */
export function applyProviderOrder(providers: ProviderConfig[], order: string | undefined): ProviderConfig[] {
  const ids = (order ?? '')
    .split(',')
    .map(id => id.trim())
    .filter(Boolean);
  if (ids.length === 0) return providers;

  const byId = new Map(providers.map(provider => [provider.id || provider.provider, provider]));
  const ordered: ProviderConfig[] = [];
  for (const id of ids) {
    const provider = byId.get(id);
    if (provider && !ordered.includes(provider)) ordered.push(provider);
  }
  if (ordered.length === 0) {
    logger.warn('LLM_PROVIDER_ORDER names no configured provider; keeping the default order', { known: [...byId.keys()] });
    return providers;
  }
  return ordered;
}

/**
 * Model for cheap structured classification (the safety classifier). Same OpenAI key as the chat;
 * model and reasoning effort come from LLM_MODEL_CLASSIFIER / LLM_REASONING_EFFORT_CLASSIFIER.
 * Returns null without a key: the safety layer then runs on its pattern layer alone.
 */
export function buildClassifierConfig(env: NodeJS.ProcessEnv = process.env): ProviderConfig | null {
  if (!env.OPENAI_API_KEY) return null;
  return {
    provider: 'openai',
    id: 'openai-classifier',
    apiKey: env.OPENAI_API_KEY,
    model: env.LLM_MODEL_CLASSIFIER || 'gpt-6-luna',
    reasoningEffort: env.LLM_REASONING_EFFORT_CLASSIFIER || 'low',
    // Covers reasoning tokens too; the JSON answer itself is a few dozen tokens.
    maxCompletionTokens: 1024
  };
}
