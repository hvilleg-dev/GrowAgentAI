import { buildProviderConfigs } from '@/config/providers';

describe('buildProviderConfigs (hotfix gpt-6-luna, decision D3)', () => {
  const base = { OPENAI_API_KEY: 'sk-test' } as NodeJS.ProcessEnv;

  it('defaults to gpt-6-luna with a gpt-5.6-luna fallback, both without reasoning', () => {
    const [primary, fallback, ...rest] = buildProviderConfigs(base);

    expect(primary).toMatchObject({ provider: 'openai', id: 'openai', model: 'gpt-6-luna', reasoningEffort: 'none', maxCompletionTokens: 2048 });
    expect(fallback).toMatchObject({ provider: 'openai', id: 'openai-fallback', model: 'gpt-5.6-luna', reasoningEffort: 'none' });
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
