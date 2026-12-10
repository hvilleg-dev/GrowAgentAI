/**
 * Hotfix F1.0: gpt-4o-mini shuts down on 2027-01-14. These tests pin the request shape that
 * reasoning models accept (verified against the live API on 2026-12-08: `max_tokens` → HTTP 400)
 * and the router fallback when the primary model fails.
 */
const mockCreate = jest.fn();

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
    chat = { completions: { create: mockCreate } };
    embeddings = { create: jest.fn() };
    constructor(_opts: unknown) {}
  }
  return { __esModule: true, default: OpenAI };
});

import OpenAI from 'openai';
import { ProviderRouter } from '@/services/ProviderRouter';
import { ProviderError } from '@/errors/AppError';
import { ProviderConfig } from '@/types/providers';

const APIError = (OpenAI as unknown as { APIError: new (s: number, m: string) => Error }).APIError;
const ok = (content: string) => ({ choices: [{ message: { content } }] });

const primary: ProviderConfig = {
  provider: 'openai', id: 'openai', apiKey: 'test-key', model: 'gpt-6-luna',
  reasoningEffort: 'none', maxCompletionTokens: 2048
};
const fallback: ProviderConfig = {
  provider: 'openai', id: 'openai-fallback', apiKey: 'test-key', model: 'gpt-6.1-terra',
  reasoningEffort: 'none', maxCompletionTokens: 2048
};

describe('ProviderRouter + OpenAIProvider (hotfix gpt-6-luna)', () => {
  beforeEach(() => mockCreate.mockReset());

  it('sends max_completion_tokens and reasoning_effort, never max_tokens', async () => {
    mockCreate.mockResolvedValueOnce(ok('Hola'));
    const router = new ProviderRouter({ providers: [primary] });

    const res = await router.route('Quiero ordenar mis finanzas', 'Eres un coach.');

    const params = mockCreate.mock.calls[0][0];
    expect(params.model).toBe('gpt-6-luna');
    expect(params.max_completion_tokens).toBe(2048);
    expect(params.reasoning_effort).toBe('none');
    expect(params).not.toHaveProperty('max_tokens');
    expect(res).toMatchObject({ provider: 'openai', model: 'gpt-6-luna', content: 'Hola' });
  });

  it('falls back to the second model when the primary returns a non-retryable 404', async () => {
    mockCreate
      .mockRejectedValueOnce(new APIError(404, 'The model `gpt-6-luna` does not exist'))
      .mockResolvedValueOnce(ok('Respuesta de respaldo'));
    const router = new ProviderRouter({ providers: [primary, fallback] });

    const res = await router.route('Hola', 'Eres un coach.');

    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockCreate.mock.calls[1][0].model).toBe('gpt-6.1-terra');
    expect(res).toMatchObject({ provider: 'openai-fallback', model: 'gpt-6.1-terra', content: 'Respuesta de respaldo' });
  });

  it('throws the provider error when every provider fails', async () => {
    mockCreate.mockRejectedValue(new APIError(400, "Unsupported parameter: 'max_tokens'"));
    const router = new ProviderRouter({ providers: [primary, fallback] });

    await expect(router.route('Hola', 'Eres un coach.')).rejects.toBeInstanceOf(ProviderError);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('does not register providers without apiKey or model (unconfigured Claude)', () => {
    const router = new ProviderRouter({
      providers: [primary, { provider: 'claude', apiKey: '', model: '' }]
    });

    expect(router.getAvailableProviders()).toEqual(['openai']);
  });

  it('omits reasoning_effort when none is configured', async () => {
    mockCreate.mockResolvedValueOnce(ok('Hola'));
    const router = new ProviderRouter({ providers: [{ ...primary, reasoningEffort: undefined }] });

    await router.route('Hola');

    expect(mockCreate.mock.calls[0][0]).not.toHaveProperty('reasoning_effort');
  });
});
