/**
 * Explicit prompt caching: the stable start of the system message becomes its own block marked as a cache
 * breakpoint, so each turn can reuse it. Off unless OPENAI_PROMPT_CACHE=explicit; never changes the text sent.
 */
const mockCreate = jest.fn();
jest.mock('openai', () => {
  class APIError extends Error {}
  class OpenAI {
    static APIError = APIError;
    chat = { completions: { create: mockCreate } };
    embeddings = { create: jest.fn() };
    constructor(_opts: unknown) {}
  }
  return { __esModule: true, default: OpenAI };
});

import { OpenAIProvider } from '@/services/providers/OpenAIProvider';
import { buildProviderConfigs } from '@/config/providers';

const PREFIX = 'Eres un coach. '.repeat(400); // 6,000 characters
const reply = { model: 'gpt-6-luna', choices: [{ message: { content: 'Hola' } }], usage: { prompt_tokens: 10, completion_tokens: 1 } };
const sentRequest = () => mockCreate.mock.calls[0][0];

describe('OpenAIProvider prompt cache hints', () => {
  beforeEach(() => {
    mockCreate.mockReset();
    mockCreate.mockResolvedValue(reply);
  });

  it('off by default: the system message is the plain context and no cache options are sent', async () => {
    const provider = new OpenAIProvider('k', 'gpt-6-luna', { reasoningEffort: 'none' });
    await provider.complete('hola', `${PREFIX}\nresto`, [], { cacheablePrefix: PREFIX });
    expect(sentRequest().messages[0]).toEqual({ role: 'system', content: `${PREFIX}\nresto` });
    expect(sentRequest().prompt_cache_options).toBeUndefined();
  });

  it('explicit: stable prefix in its own block with a breakpoint, the rest in a second block', async () => {
    const provider = new OpenAIProvider('k', 'gpt-6-luna', { promptCache: 'explicit' });
    await provider.complete('hola', `${PREFIX}\nresto del contexto`, [], { cacheablePrefix: PREFIX });
    const req = sentRequest();
    expect(req.messages[0].role).toBe('system');
    expect(req.messages[0].content).toEqual([
      { type: 'text', text: PREFIX, prompt_cache_breakpoint: { mode: 'explicit' } },
      { type: 'text', text: '\nresto del contexto' }
    ]);
    expect(req.prompt_cache_options).toEqual({ mode: 'explicit', ttl: '30m' });
  });

  it('explicit: the two blocks together are exactly the original context', async () => {
    const provider = new OpenAIProvider('k', 'gpt-6-luna', { promptCache: 'explicit' });
    const context = `${PREFIX}\n--- ESTADO ---\nFase: EXPLORE`;
    await provider.complete('hola', context, [], { cacheablePrefix: PREFIX });
    const joined = sentRequest().messages[0].content.map((b: { text: string }) => b.text).join('');
    expect(joined).toBe(context);
  });

  it('explicit but nothing to cache: no prefix, a context that does not start with it, or a prefix that is too short', async () => {
    const provider = new OpenAIProvider('k', 'gpt-6-luna', { promptCache: 'explicit' });
    const cases: Array<[string, string | undefined]> = [
      [`${PREFIX}resto`, undefined],
      [`otro texto ${PREFIX}`, PREFIX],
      ['corto y estable', 'corto']
    ];
    for (const [context, prefix] of cases) {
      mockCreate.mockClear();
      await provider.complete('hola', context, [], { cacheablePrefix: prefix });
      expect(sentRequest().messages[0]).toEqual({ role: 'system', content: context });
      expect(sentRequest().prompt_cache_options).toBeUndefined();
    }
  });

  it('explicit and the context is only the prefix: a single block', async () => {
    const provider = new OpenAIProvider('k', 'gpt-6-luna', { promptCache: 'explicit' });
    await provider.complete('hola', PREFIX, [], { cacheablePrefix: PREFIX });
    expect(sentRequest().messages[0].content).toHaveLength(1);
  });

  it('the user message and history are untouched', async () => {
    const provider = new OpenAIProvider('k', 'gpt-6-luna', { promptCache: 'explicit' });
    await provider.complete('pregunta', `${PREFIX}x`, [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }], { cacheablePrefix: PREFIX });
    expect(sentRequest().messages.slice(1)).toEqual([
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
      { role: 'user', content: 'pregunta' }
    ]);
  });
});

describe('OPENAI_PROMPT_CACHE', () => {
  it('only the exact value "explicit" turns it on, for both OpenAI entries', () => {
    const on = buildProviderConfigs({ OPENAI_API_KEY: 'k', OPENAI_PROMPT_CACHE: 'explicit' } as NodeJS.ProcessEnv);
    expect(on.filter(p => p.provider === 'openai').map(p => p.promptCache)).toEqual(['explicit', 'explicit']);
    for (const value of [undefined, '', 'true', '1', 'auto']) {
      const off = buildProviderConfigs({ OPENAI_API_KEY: 'k', OPENAI_PROMPT_CACHE: value } as NodeJS.ProcessEnv);
      expect(off.every(p => p.promptCache === undefined)).toBe(true);
    }
  });
});
