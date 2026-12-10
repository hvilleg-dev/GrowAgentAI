/**
 * Real usage accounting: tokens and model come from each SDK's response, the cost from the versioned
 * pricing file, and unknown models are recorded with their tokens and no cost.
 */
const mockOpenAICreate = jest.fn();
const mockAnthropicCreate = jest.fn();

jest.mock('openai', () => {
  class APIError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  class OpenAI {
    static APIError = APIError;
    chat = { completions: { create: mockOpenAICreate } };
    embeddings = { create: jest.fn() };
    constructor(_opts: unknown) {}
  }
  return { __esModule: true, default: OpenAI };
});
jest.mock('@anthropic-ai/sdk', () => {
  class APIError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  class Anthropic {
    static APIError = APIError;
    messages = { create: mockAnthropicCreate };
    constructor(_opts: unknown) {}
  }
  return { __esModule: true, default: Anthropic };
});

import { ProviderRouter, type UsageEvent } from '@/services/ProviderRouter';
import type { ILLMProvider, ProviderConfig } from '@/types/providers';
import logger from '@/utils/logger';

const openai = (model = 'gpt-6-luna', id = 'openai'): ProviderConfig => ({
  provider: 'openai', id, apiKey: 'test-key', model, reasoningEffort: 'none', maxCompletionTokens: 2048
});
const answer = (extra: Record<string, unknown> = {}) => ({
  model: 'gpt-6-luna',
  choices: [{ message: { content: 'Hola' } }],
  usage: { prompt_tokens: 1200, completion_tokens: 300, prompt_tokens_details: { cached_tokens: 1000 } },
  ...extra
});

describe('ProviderRouter usage accounting', () => {
  beforeEach(() => {
    mockOpenAICreate.mockReset();
    mockAnthropicCreate.mockReset();
    jest.spyOn(logger, 'info').mockImplementation(() => logger);
    jest.spyOn(logger, 'warn').mockImplementation(() => logger);
  });
  afterEach(() => jest.restoreAllMocks());

  it('takes input, output and cached tokens from the OpenAI usage and prices them from the pricing file', async () => {
    mockOpenAICreate.mockResolvedValueOnce(answer());
    const router = new ProviderRouter({ providers: [openai()] });

    const res = await router.route('Hola', 'Eres un coach.');

    expect(res.tokens).toEqual({ input: 1200, output: 300, cached: 1000 });
    expect(res.usageSource).toBe('provider');
    // 200 fresh * $0.10/M + 1000 cached * $0.01/M + 300 output * $0.50/M
    expect(res.cost).toBe(0.00018);
    expect(res.family).toBe('openai');
  });

  it('reports the model the API says it used, not the configured name', async () => {
    mockOpenAICreate.mockResolvedValueOnce(answer({ model: 'gpt-6-luna-2026-11-01' }));
    const router = new ProviderRouter({ providers: [openai()] });

    const res = await router.route('Hola');

    expect(res.model).toBe('gpt-6-luna-2026-11-01');
    expect(res.cost).not.toBeNull(); // a dated snapshot of a priced model is still priced
  });

  it('records tokens and a null cost for a model that has no listed price', async () => {
    mockOpenAICreate.mockResolvedValueOnce(answer({ model: 'unlisted-model' }));
    const router = new ProviderRouter({ providers: [openai('unlisted-model')] });

    const res = await router.route('Hola');

    expect(res.tokens).toEqual({ input: 1200, output: 300, cached: 1000 });
    expect(res.cost).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('llm_cost_unknown_model'), { model: 'unlisted-model' });
  });

  it('estimates from text length, and says so, when the API sends no usage', async () => {
    mockOpenAICreate.mockResolvedValueOnce({ model: 'gpt-6-luna', choices: [{ message: { content: 'x'.repeat(40) } }] });
    const router = new ProviderRouter({ providers: [openai()] });

    const res = await router.route('y'.repeat(40), 'z'.repeat(40));

    expect(res.usageSource).toBe('estimated');
    expect(res.tokens).toEqual({ input: 20, output: 10, cached: 0 });
    expect(res.cost).not.toBeNull();
  });

  it('reads Claude usage (cache reads count as input) and leaves an unlisted model without a cost', async () => {
    mockAnthropicCreate.mockResolvedValueOnce({
      model: 'claude-test-model',
      content: [{ type: 'text', text: 'Hola' }],
      usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 300, cache_creation_input_tokens: 0 }
    });
    const router = new ProviderRouter({ providers: [{ provider: 'claude', apiKey: 'k', model: 'claude-test-model' }] });

    const res = await router.route('Hola');

    expect(res).toMatchObject({ provider: 'claude', family: 'claude', model: 'claude-test-model', cost: null });
    expect(res.tokens).toEqual({ input: 400, output: 40, cached: 300 });
  });

  it('falls back to a provider that does not report usage (estimate, flagged)', async () => {
    const plain: ILLMProvider = {
      name: 'openai',
      model: 'plain-model',
      getCompletion: async () => 'respuesta'
    };
    const router = new ProviderRouter({ providers: [] });
    (router as unknown as { providers: Map<string, ILLMProvider> }).providers.set('plain', plain);

    const res = await router.route('Hola');

    expect(res).toMatchObject({ provider: 'plain', model: 'plain-model', usageSource: 'estimated', cost: null });
  });

  describe('saving mode options', () => {
    it('lowers the answer cap and forces no reasoning for that call only', async () => {
      mockOpenAICreate.mockResolvedValue(answer());
      const router = new ProviderRouter({ providers: [{ ...openai(), reasoningEffort: 'low' }] });

      await router.route('Hola', 'ctx', undefined, undefined, { reasoningEffort: 'none', maxCompletionTokens: 600 });
      await router.route('Hola');

      expect(mockOpenAICreate.mock.calls[0][0]).toMatchObject({ reasoning_effort: 'none', max_completion_tokens: 600 });
      expect(mockOpenAICreate.mock.calls[1][0]).toMatchObject({ reasoning_effort: 'low', max_completion_tokens: 2048 });
    });

    it('never raises the configured limit', async () => {
      mockOpenAICreate.mockResolvedValue(answer());
      const router = new ProviderRouter({ providers: [openai()] });

      await router.route('Hola', 'ctx', undefined, undefined, { maxCompletionTokens: 100_000 });

      expect(mockOpenAICreate.mock.calls[0][0].max_completion_tokens).toBe(2048);
    });

    it('applies to Claude too', async () => {
      mockAnthropicCreate.mockResolvedValue({ model: 'm', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } });
      const router = new ProviderRouter({ providers: [{ provider: 'claude', apiKey: 'k', model: 'm' }] });

      await router.route('Hola', 'ctx', undefined, undefined, { maxCompletionTokens: 300 });

      expect(mockAnthropicCreate.mock.calls[0][0].max_tokens).toBe(300);
    });
  });

  describe('usage events', () => {
    it('reports every chat call and every classifier call, and logs them without any text', async () => {
      mockOpenAICreate
        .mockResolvedValueOnce(answer())
        .mockResolvedValueOnce({
          model: 'gpt-6-luna',
          choices: [{ message: { content: '{"level":"NONE","category":"none"}' } }],
          usage: { prompt_tokens: 500, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 0 } }
        });
      const events: UsageEvent[] = [];
      const router = new ProviderRouter({ providers: [openai()], classifier: { ...openai('gpt-6-luna', 'openai-classifier'), reasoningEffort: 'low' } });
      router.onUsage(event => events.push(event));

      await router.route('SECRETO-del-usuario', 'ctx');
      await router.classify({ system: 's', user: 'SECRETO-del-usuario', schemaName: 'x', schema: {} });

      expect(events.map(e => [e.purpose, e.model, e.usage.input, e.source])).toEqual([
        ['chat', 'gpt-6-luna', 1200, 'provider'],
        ['classifier', 'gpt-6-luna', 500, 'provider']
      ]);
      expect(events[1].cost).toBe(0.00006); // 500 * $0.10/M + 20 * $0.50/M
      expect(JSON.stringify((logger.info as jest.Mock).mock.calls)).not.toContain('SECRETO');
    });

    it('a failing listener never breaks the answer', async () => {
      mockOpenAICreate.mockResolvedValueOnce(answer());
      const router = new ProviderRouter({ providers: [openai()] });
      router.onUsage(() => {
        throw new Error('listener broke');
      });

      await expect(router.route('Hola')).resolves.toMatchObject({ content: 'Hola' });
    });
  });
});
