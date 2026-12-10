import { buildClassifierConfig, buildProviderConfigs } from '@/config/providers';

describe('buildProviderConfigs (hotfix gpt-6-luna, decision D3)', () => {
  const base = { OPENAI_API_KEY: 'sk-test' } as NodeJS.ProcessEnv;

  it('defaults to gpt-6-luna with a gpt-6.1-terra fallback, both without reasoning', () => {
    const [primary, fallback, ...rest] = buildProviderConfigs(base);

    expect(primary).toMatchObject({ provider: 'openai', id: 'openai', model: 'gpt-6-luna', reasoningEffort: 'none', maxCompletionTokens: 2048 });
    expect(fallback).toMatchObject({ provider: 'openai', id: 'openai-fallback', model: 'gpt-6.1-terra', reasoningEffort: 'none' });
    expect(rest).toHaveLength(0);
  });

  it('never defaults to a retired or soon-to-be-retired model', () => {
    const models = buildProviderConfigs(base).map(p => p.model);
    expect(models).not.toContain('gpt-4o-mini');
    expect(models).not.toContain('gpt-5-mini');
    expect(models).not.toContain('gpt-5-nano');
  });

  it('reads model, effort and token limit from the environment', () => {
    const [primary, fallback] = buildProviderConfigs({
      ...base,
      OPENAI_MODEL: 'gpt-x',
      OPENAI_REASONING_EFFORT: 'low',
      OPENAI_MAX_COMPLETION_TOKENS: '4096',
      OPENAI_FALLBACK_MODEL: 'gpt-y',
      OPENAI_FALLBACK_REASONING_EFFORT: 'medium'
    });
    expect(primary).toMatchObject({ model: 'gpt-x', reasoningEffort: 'low', maxCompletionTokens: 4096 });
    expect(fallback).toMatchObject({ model: 'gpt-y', reasoningEffort: 'medium', maxCompletionTokens: 4096 });
  });

  it('an empty OPENAI_FALLBACK_MODEL disables the fallback', () => {
    const providers = buildProviderConfigs({ ...base, OPENAI_FALLBACK_MODEL: '' });
    expect(providers.map(p => p.id)).toEqual(['openai']);
  });

  it('registers Claude only when both the key and the model are configured', () => {
    expect(buildProviderConfigs({ ...base, ANTHROPIC_API_KEY: 'k' }).some(p => p.provider === 'claude')).toBe(false);
    expect(buildProviderConfigs({ ...base, ANTHROPIC_MODEL: 'm' }).some(p => p.provider === 'claude')).toBe(false);

    const withClaude = buildProviderConfigs({ ...base, ANTHROPIC_API_KEY: 'k', ANTHROPIC_MODEL: 'claude-model' });
    expect(withClaude[withClaude.length - 1]).toMatchObject({ provider: 'claude', apiKey: 'k', model: 'claude-model' });
  });

  it('ignores a non-numeric token limit', () => {
    const [primary] = buildProviderConfigs({ ...base, OPENAI_MAX_COMPLETION_TOKENS: 'abc' });
    expect(primary.maxCompletionTokens).toBe(2048);
  });
});

describe('LLM_* names (new) and OPENAI_* names (kept)', () => {
  const base = { OPENAI_API_KEY: 'sk-test' } as NodeJS.ProcessEnv;

  it('the new names take precedence over the old ones', () => {
    const [primary, fallback] = buildProviderConfigs({
      ...base,
      OPENAI_MODEL: 'old-model',
      OPENAI_REASONING_EFFORT: 'low',
      OPENAI_FALLBACK_MODEL: 'old-fallback',
      LLM_MODEL_CHAT: 'new-model',
      LLM_REASONING_EFFORT_CHAT: 'medium',
      LLM_MODEL_FALLBACK: 'new-fallback'
    });
    expect(primary).toMatchObject({ model: 'new-model', reasoningEffort: 'medium' });
    expect(fallback).toMatchObject({ model: 'new-fallback' });
  });

  it('the old names keep working when the new ones are absent', () => {
    const [primary, fallback] = buildProviderConfigs({ ...base, OPENAI_MODEL: 'old-model', OPENAI_REASONING_EFFORT: 'low', OPENAI_FALLBACK_MODEL: 'old-fallback' });
    expect(primary).toMatchObject({ model: 'old-model', reasoningEffort: 'low' });
    expect(fallback).toMatchObject({ model: 'old-fallback' });
  });

  it('an empty LLM_MODEL_FALLBACK disables the fallback, as the old name does', () => {
    expect(buildProviderConfigs({ ...base, LLM_MODEL_FALLBACK: '' }).map(p => p.id)).toEqual(['openai']);
    expect(buildProviderConfigs({ ...base, OPENAI_FALLBACK_MODEL: 'old', LLM_MODEL_FALLBACK: '' }).map(p => p.id)).toEqual(['openai']);
  });

  it('classifier names keep their defaults', () => {
    expect(buildClassifierConfig(base)).toMatchObject({ model: 'gpt-6-luna', reasoningEffort: 'low' });
    expect(buildClassifierConfig({ ...base, LLM_MODEL_CLASSIFIER: 'c', LLM_REASONING_EFFORT_CLASSIFIER: 'none' })).toMatchObject({ model: 'c', reasoningEffort: 'none' });
  });
});

describe('LLM_PROVIDER_ORDER', () => {
  const base = { OPENAI_API_KEY: 'sk-test', ANTHROPIC_API_KEY: 'k', ANTHROPIC_MODEL: 'claude-x' } as NodeJS.ProcessEnv;

  it('keeps the default order when unset', () => {
    expect(buildProviderConfigs(base).map(p => p.id || p.provider)).toEqual(['openai', 'openai-fallback', 'claude']);
  });

  it('uses only the listed providers, in the listed order', () => {
    expect(buildProviderConfigs({ ...base, LLM_PROVIDER_ORDER: 'claude, openai' }).map(p => p.id || p.provider)).toEqual(['claude', 'openai']);
  });

  it('ignores unknown or unavailable ids, and repeated ones', () => {
    expect(buildProviderConfigs({ ...base, LLM_PROVIDER_ORDER: 'gemini,openai,openai' }).map(p => p.id || p.provider)).toEqual(['openai']);
  });

  it('keeps the default order when nothing valid is listed, instead of leaving the chat without a model', () => {
    expect(buildProviderConfigs({ ...base, LLM_PROVIDER_ORDER: 'gemini' }).map(p => p.id || p.provider)).toEqual(['openai', 'openai-fallback', 'claude']);
    expect(buildProviderConfigs({ OPENAI_API_KEY: 'k', LLM_PROVIDER_ORDER: 'claude' } as NodeJS.ProcessEnv).map(p => p.id)).toEqual(['openai', 'openai-fallback']);
  });
});
