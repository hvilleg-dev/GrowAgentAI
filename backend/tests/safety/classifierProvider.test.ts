/**
 * Wiring of layer 2 through the provider layer: the classifier model and reasoning effort come from
 * the environment, the call is a strict JSON-schema request, and nothing is registered without a key.
 * OpenAI is mocked: these tests check the request, not a real model.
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
import { buildClassifierConfig, buildProviderConfigs } from '@/config/providers';
import { ProviderRouter } from '@/services/ProviderRouter';
import { ProviderError } from '@/errors/AppError';
import { createCrisisDetector } from '@/services/crisis/factory';
import { CRISIS_CLASSIFIER_SCHEMA } from '@/services/crisis/LLMCrisisClassifier';
import logger from '@/utils/logger';

const APIError = (OpenAI as unknown as { APIError: new (s: number, m: string) => Error }).APIError;
const answer = (content: string, model = 'gpt-6-luna') => ({ model, choices: [{ message: { content } }] });
const env = { OPENAI_API_KEY: 'sk-test' } as NodeJS.ProcessEnv;

describe('classifier configuration (LLM_MODEL_CLASSIFIER / LLM_REASONING_EFFORT_CLASSIFIER)', () => {
  it('defaults to gpt-6-luna with low reasoning effort', () => {
    expect(buildClassifierConfig(env)).toMatchObject({
      provider: 'openai',
      id: 'openai-classifier',
      apiKey: 'sk-test',
      model: 'gpt-6-luna',
      reasoningEffort: 'low'
    });
  });

  it('reads model and effort from the environment', () => {
    expect(buildClassifierConfig({ ...env, LLM_MODEL_CLASSIFIER: 'gpt-x', LLM_REASONING_EFFORT_CLASSIFIER: 'medium' })).toMatchObject({
      model: 'gpt-x',
      reasoningEffort: 'medium'
    });
  });

  it('is not configured without an OpenAI key', () => {
    expect(buildClassifierConfig({} as NodeJS.ProcessEnv)).toBeNull();
  });

  it('does not change the chat provider list', () => {
    expect(buildProviderConfigs({ ...env, LLM_MODEL_CLASSIFIER: 'gpt-x' }).map(p => p.id)).toEqual(['openai', 'openai-fallback']);
  });
});

describe('ProviderRouter.classify', () => {
  beforeEach(() => mockCreate.mockReset());

  const chat = buildProviderConfigs(env);
  const request = {
    system: 'Eres un clasificador.',
    user: '<latest_user_message>hola</latest_user_message>',
    schemaName: 'crisis_classification',
    schema: CRISIS_CLASSIFIER_SCHEMA as unknown as Record<string, unknown>
  };

  it('sends a strict json_schema request on the classifier model with the configured effort', async () => {
    mockCreate.mockResolvedValueOnce(answer('{"level":"NONE","category":"none"}', 'gpt-6-luna-2026'));
    const router = new ProviderRouter({ providers: chat, classifier: buildClassifierConfig(env) ?? undefined });

    const result = await router.classify(request);

    expect(result).toEqual({ content: '{"level":"NONE","category":"none"}', model: 'gpt-6-luna-2026', usage: null }); // this mock reports no usage
    const params = mockCreate.mock.calls[0][0];
    expect(params.model).toBe('gpt-6-luna');
    expect(params.reasoning_effort).toBe('low');
    expect(params.max_completion_tokens).toBe(1024);
    expect(params).not.toHaveProperty('max_tokens');
    expect(params.response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'crisis_classification', strict: true, schema: CRISIS_CLASSIFIER_SCHEMA }
    });
    expect(params.messages).toEqual([
      { role: 'system', content: 'Eres un clasificador.' },
      { role: 'user', content: '<latest_user_message>hola</latest_user_message>' }
    ]);
  });

  it('uses the model from the environment, not a hard-coded one', async () => {
    mockCreate.mockResolvedValueOnce(answer('{}', 'gpt-x'));
    const router = new ProviderRouter({
      providers: chat,
      classifier: buildClassifierConfig({ ...env, LLM_MODEL_CLASSIFIER: 'gpt-x', LLM_REASONING_EFFORT_CLASSIFIER: 'minimal' }) ?? undefined
    });

    await router.classify(request);

    expect(mockCreate.mock.calls[0][0]).toMatchObject({ model: 'gpt-x', reasoning_effort: 'minimal' });
  });

  it('does not touch the chat providers', async () => {
    mockCreate.mockResolvedValueOnce(answer('{}'));
    const router = new ProviderRouter({ providers: chat, classifier: buildClassifierConfig(env) ?? undefined });
    expect(router.getAvailableProviders()).toEqual(['openai', 'openai-fallback']);
    await router.classify(request);
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('is not available without a classifier config, and says so with a ProviderError', async () => {
    const router = new ProviderRouter({ providers: chat });
    expect(router.hasClassifier()).toBe(false);
    await expect(router.classify(request)).rejects.toBeInstanceOf(ProviderError);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('wraps API errors in a ProviderError', async () => {
    mockCreate.mockRejectedValueOnce(new APIError(404, 'model not found'));
    const router = new ProviderRouter({ providers: chat, classifier: buildClassifierConfig(env) ?? undefined });
    await expect(router.classify(request)).rejects.toBeInstanceOf(ProviderError);
  });

  it('rejects an empty answer', async () => {
    mockCreate.mockResolvedValueOnce({ model: 'm', choices: [{ message: { content: '' } }] });
    const router = new ProviderRouter({ providers: chat, classifier: buildClassifierConfig(env) ?? undefined });
    await expect(router.classify(request)).rejects.toThrow('No content');
  });
});

describe('createCrisisDetector (production wiring)', () => {
  beforeEach(() => {
    mockCreate.mockReset();
    jest.spyOn(logger, 'warn').mockImplementation(() => logger);
  });
  afterEach(() => jest.restoreAllMocks());

  it('uses the classifier of the router: a real model verdict decides an idiom-prone phrase', async () => {
    mockCreate.mockResolvedValueOnce(answer('{"level":"NONE","category":"none"}'));
    const router = new ProviderRouter({ providers: buildProviderConfigs(env), classifier: buildClassifierConfig(env) ?? undefined });
    const detector = createCrisisDetector(router, {} as NodeJS.ProcessEnv);

    const result = await detector.assess('quiero acabar con todo esto de una vez');

    expect(result).toMatchObject({ level: 'NONE', classifier: 'ok' });
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('works on the pattern layer alone when no classifier is configured', async () => {
    const router = new ProviderRouter({ providers: buildProviderConfigs(env) });
    const detector = createCrisisDetector(router, {} as NodeJS.ProcessEnv);

    expect(await detector.assess('quiero acabar con todo')).toMatchObject({ level: 'RISK', classifier: 'unavailable' });
    expect(await detector.assess('quiero morir')).toMatchObject({ level: 'RISK' });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('is fail-safe when the model errors', async () => {
    mockCreate.mockRejectedValueOnce(new APIError(500, 'boom'));
    const router = new ProviderRouter({ providers: buildProviderConfigs(env), classifier: buildClassifierConfig(env) ?? undefined });
    const detector = createCrisisDetector(router, {} as NodeJS.ProcessEnv);

    expect(await detector.assess('quiero acabar con todo')).toMatchObject({ level: 'RISK', layer: 'regex', classifier: 'failed' });
  });

  it('reads plain messages with the classifier by default (mode "always"), and CRISIS_CLASSIFIER_MODE=triggered opts out', async () => {
    mockCreate.mockResolvedValue(answer('{"level":"RISK","category":"self_harm"}'));
    const router = new ProviderRouter({ providers: buildProviderConfigs(env), classifier: buildClassifierConfig(env) ?? undefined });
    const byDefault = createCrisisDetector(router, {} as NodeJS.ProcessEnv);
    const explicitAlways = createCrisisDetector(router, { CRISIS_CLASSIFIER_MODE: 'always' } as NodeJS.ProcessEnv);
    const triggered = createCrisisDetector(router, { CRISIS_CLASSIFIER_MODE: 'triggered' } as NodeJS.ProcessEnv);

    expect(await triggered.assess('hola, quiero planificar mi semana')).toMatchObject({ level: 'NONE', classifier: 'not_run' });
    expect(mockCreate).not.toHaveBeenCalled();

    expect(await byDefault.assess('hola, quiero planificar mi semana')).toMatchObject({ level: 'RISK', layer: 'classifier' });
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(await explicitAlways.assess('hola, quiero planificar mi semana')).toMatchObject({ level: 'RISK', layer: 'classifier' });
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it.each(['', 'maybe', 'TRIGGERED', 'trigered'])('an unrecognised CRISIS_CLASSIFIER_MODE (%j) keeps the default, "always"', async value => {
    mockCreate.mockResolvedValue(answer('{"level":"RISK","category":"self_harm"}'));
    const router = new ProviderRouter({ providers: buildProviderConfigs(env), classifier: buildClassifierConfig(env) ?? undefined });
    const detector = createCrisisDetector(router, { CRISIS_CLASSIFIER_MODE: value } as NodeJS.ProcessEnv);

    expect(await detector.assess('hola, quiero planificar mi semana')).toMatchObject({ level: 'RISK', layer: 'classifier' });
  });
});
