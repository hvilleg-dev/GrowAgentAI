import { ProviderConfig } from '@/types/providers';

/**
 * Builds the ordered provider list (order = fallback order) from environment
 * variables. Kept free of side effects so it can be unit-tested.
 *
 * - OpenAI primary (decision D3): `gpt-4o-mini` shuts down on 2027-01-14.
 * - A second OpenAI model is the fallback; an empty OPENAI_FALLBACK_MODEL disables it.
 * - Claude is registered only when both ANTHROPIC_API_KEY and ANTHROPIC_MODEL are set,
 *   so there is never a hard-coded (possibly retired) model.
 */
export function buildProviderConfigs(env: NodeJS.ProcessEnv = process.env): ProviderConfig[] {
  const maxCompletionTokens = Number(env.OPENAI_MAX_COMPLETION_TOKENS) || 2048;

  const providers: ProviderConfig[] = [
    {
      provider: 'openai',
      id: 'openai',
      apiKey: env.OPENAI_API_KEY || '',
      model: env.OPENAI_MODEL || 'gpt-6-luna',
      reasoningEffort: env.OPENAI_REASONING_EFFORT || 'none',
      maxCompletionTokens
    }
  ];

  const openaiFallbackModel = env.OPENAI_FALLBACK_MODEL ?? 'gpt-5.6-luna';
  if (openaiFallbackModel) {
    providers.push({
      provider: 'openai',
      id: 'openai-fallback',
      apiKey: env.OPENAI_API_KEY || '',
      model: openaiFallbackModel,
      reasoningEffort: env.OPENAI_FALLBACK_REASONING_EFFORT || 'none',
      maxCompletionTokens
    });
  }

  if (env.ANTHROPIC_API_KEY && env.ANTHROPIC_MODEL) {
    providers.push({
      provider: 'claude',
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.ANTHROPIC_MODEL
    });
  }

  return providers;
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
