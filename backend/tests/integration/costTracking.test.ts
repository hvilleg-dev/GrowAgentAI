import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { CostePorProveedor } from '@/database/entities';
import { createApp } from '@/createApp';
import logger from '@/utils/logger';
import { CrisisDetector } from '@/services/CrisisDetector';
import { BudgetService, degradedOptions, getDegradedInstruction } from '@/services/cost/BudgetService';
import type { ProviderRouter } from '@/services/ProviderRouter';
import type { ApiRateLimits } from '@/middleware/apiRateLimit';
import { buildSafetyReply, resolveResources } from '@/services/crisis/safetyConfig';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, FakeProviderRouter, RegisteredUser } from '../helpers/testApp';

const USED = {
  provider: 'openai',
  family: 'openai' as const,
  model: 'gpt-6-luna-2026-11-01',
  tokens: { input: 1200, output: 300, cached: 1000 },
  usageSource: 'provider' as const,
  cost: 0.00018
};

describe('Real cost accounting and the monthly budget in the chat', () => {
  let provider: FakeProviderRouter;
  let defaultApp: Express;
  let user: RegisteredUser;
  let sessionId: string;

  beforeAll(async () => {
    ({ app: defaultApp, provider } = await buildTestApp());
  });
  beforeEach(async () => {
    await resetDatabase();
    provider.calls = [];
    provider.nextResponse = {};
    user = await registerUser(defaultApp);
    sessionId = await openSession(defaultApp);
  });
  afterAll(async () => {
    await closeTestApp();
  });

  async function openSession(app: Express): Promise<string> {
    const res = await request(app).post('/api/sessions').set(bearer(user.token)).send({ usuarioId: user.id });
    return res.body.id;
  }
  const send = (message: string, app: Express = defaultApp) =>
    request(app).post('/api/chat').set(bearer(user.token)).send({ sessionId, userId: user.id, message });
  const appWith = (options: { budget?: BudgetService; rateLimits?: Partial<ApiRateLimits> }): Express =>
    createApp({ providerRouter: provider as unknown as ProviderRouter, crisisDetector: new CrisisDetector(), ...options });
  const budgetAt = (spent: number, budgetUsd = 50) => new BudgetService({ budgetUsd, readMonthSpend: async () => spent });
  const costRows = () => AppDataSource.getRepository(CostePorProveedor).find();
  const coachMessage = async () =>
    (await AppDataSource.query(`SELECT "tokensEntrada", "tokensSalida", costo, proveedor FROM mensajes WHERE "sesionId" = $1 AND rol = 'coach'`, [sessionId]))[0];

  describe('usage of each answer', () => {
    it('stores one costes_por_proveedor row with the real model, tokens (cached included) and cost', async () => {
      provider.nextResponse = USED;
      const res = await send('Quiero ordenar mis finanzas');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ provider: 'openai', model: 'gpt-6-luna-2026-11-01', cost: 0.00018 });

      const rows = await costRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        sesionId: sessionId,
        proveedor: 'openai',
        modelo: 'gpt-6-luna-2026-11-01',
        tokensEntrada: 1200,
        tokensSalida: 300,
        tokensCacheados: 1000
      });
      expect(Number(rows[0].costeTotalUSD)).toBe(0.00018);
    });

    it('also fills the token and cost fields of the stored coach message', async () => {
      provider.nextResponse = USED;
      await send('Quiero ordenar mis finanzas');

      const stored = await coachMessage();
      expect(stored).toMatchObject({ tokensEntrada: 1200, tokensSalida: 300, proveedor: 'openai' });
      expect(Number(stored.costo)).toBe(0.00018);
    });

    it('records the tokens with a null cost when the model has no listed price', async () => {
      provider.nextResponse = { ...USED, model: 'some-unpriced-model', cost: null };
      const res = await send('Quiero ordenar mis finanzas');

      expect(res.status).toBe(200);
      expect(res.body.cost).toBeNull();
      const [row] = await costRows();
      expect(row).toMatchObject({ modelo: 'some-unpriced-model', tokensEntrada: 1200, tokensSalida: 300, costeTotalUSD: null });
      expect((await coachMessage()).costo).toBeNull();
    });

    it('maps the fallback entry and Claude to the provider family stored in the row', async () => {
      provider.nextResponse = { ...USED, provider: 'openai-fallback', family: undefined };
      await send('uno');
      provider.nextResponse = { ...USED, provider: 'claude', family: undefined };
      await send('dos');

      expect((await costRows()).map((row) => row.proveedor).sort()).toEqual(['claude', 'openai']);
    });

    it('keeps one row per answer, in the right session', async () => {
      provider.nextResponse = USED;
      await send('uno');
      await send('dos');
      await request(defaultApp).post(`/api/sessions/${sessionId}/close`).set(bearer(user.token));
      const other = await openSession(defaultApp);
      await request(defaultApp).post('/api/chat').set(bearer(user.token)).send({ sessionId: other, userId: user.id, message: 'tres' });

      const rows = await costRows();
      expect(rows.filter((row) => row.sesionId === sessionId)).toHaveLength(2);
      expect(rows.filter((row) => row.sesionId === other)).toHaveLength(1);
    });

    it('still answers when the row cannot be stored, and logs only the error name', async () => {
      const original = AppDataSource.getRepository.bind(AppDataSource);
      const error = jest.spyOn(logger, 'error').mockImplementation(() => logger);
      const spy = jest.spyOn(AppDataSource, 'getRepository').mockImplementation(((entity: unknown) =>
        entity === CostePorProveedor
          ? { save: async () => { throw Object.assign(new Error('failing row quoted: SECRETO'), { name: 'QueryFailedError' }); } }
          : original(entity as never)) as never);

      const res = await send('Quiero ordenar mis finanzas');

      expect(res.status).toBe(200);
      expect(error).toHaveBeenCalledWith('cost_record_failed', { sessionId, error: 'QueryFailedError' });
      expect(JSON.stringify(error.mock.calls)).not.toContain('SECRETO');
      spy.mockRestore();
      error.mockRestore();
    });

    it('does not store a cost row for a predefined safety reply (no model call)', async () => {
      const res = await send('quiero morir');
      expect(res.body.provider).toBe('safety');
      expect(await costRows()).toHaveLength(0);
      expect(provider.calls).toHaveLength(0);
    });
  });

  describe('monthly budget', () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
    });
    afterEach(() => warn.mockRestore());

    it('under 80 % nothing changes: no options, no extra instruction, no warning', async () => {
      const res = await send('Quiero ordenar mis finanzas', appWith({ budget: budgetAt(10) }));

      expect(res.status).toBe(200);
      // Only the stable prefix is passed: no change to reasoning or length, and the context really starts with it.
      expect(provider.calls[0].options).toEqual({ cacheablePrefix: expect.any(String) });
      expect(provider.calls[0].context.startsWith(provider.calls[0].options.cacheablePrefix)).toBe(true);
      expect(provider.calls[0].context).not.toContain(getDegradedInstruction('es'));
      expect(warn).not.toHaveBeenCalledWith('ai_budget_warning', expect.anything());
    });

    it('at 80 % it warns but does not change the answers', async () => {
      const res = await send('Quiero ordenar mis finanzas', appWith({ budget: budgetAt(40) }));

      expect(res.status).toBe(200);
      expect(warn).toHaveBeenCalledWith('ai_budget_warning', expect.objectContaining({ state: 'warning', percent: 80 }));
      expect(provider.calls[0].options).toEqual({ cacheablePrefix: expect.any(String) });
    });

    it('at 100 % the coach keeps answering, in saving mode: no reasoning, a short cap and a brevity instruction', async () => {
      const res = await send('Quiero ordenar mis finanzas', appWith({ budget: budgetAt(50) }));

      expect(res.status).toBe(200);
      expect(res.body.content).toBe(provider.nextContent);
      expect(provider.calls).toHaveLength(1);
      expect(provider.calls[0].options).toEqual({ ...degradedOptions(), cacheablePrefix: expect.any(String) });
      expect(provider.calls[0].context).toContain(getDegradedInstruction('es'));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('ai_budget_exceeded'), expect.objectContaining({ state: 'exceeded' }));
    });

    it('uses the user\'s language for the brevity instruction', async () => {
      await AppDataSource.query(`UPDATE usuarios SET idioma = 'en' WHERE id = $1`, [user.id]);
      await send('I want to organise my finances', appWith({ budget: budgetAt(75) }));

      expect(provider.calls[0].context).toContain(getDegradedInstruction('en'));
    });

    it('still records the usage of answers given in saving mode', async () => {
      provider.nextResponse = USED;
      await send('Quiero ordenar mis finanzas', appWith({ budget: budgetAt(80) }));
      expect(await costRows()).toHaveLength(1);
    });

    it('never limits safety replies: a risk message in saving mode gets the predefined reply as always', async () => {
      const res = await send('quiero morir', appWith({ budget: budgetAt(500) }));

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ provider: 'safety', crisisLevel: 'alto' });
      expect(res.body.content).toBe(buildSafetyReply('RISK', 'self_harm', 'es', resolveResources(null, 'es')));
      expect(provider.calls).toHaveLength(0);
    });

    it('keeps the supportive tone in saving mode (the instructions add up)', async () => {
      await send('Me siento desesperado y no sé qué hacer', appWith({ budget: budgetAt(60) }));

      expect(provider.calls[0].context).toContain(getDegradedInstruction('es'));
      expect(provider.calls[0].context).toContain('APOYO EMOCIONAL');
    });
  });

  describe('chat budgets and safety messages', () => {
    const tight = { chatPerMinute: 1, chatPerDay: 1 };

    it('limits ordinary messages as before', async () => {
      const app = appWith({ rateLimits: tight });
      expect((await send('Quiero ordenar mis finanzas', app)).status).toBe(200);
      const limited = await send('Otra pregunta distinta', app);
      expect(limited.status).toBe(429);
      expect(limited.body.code).toBe('RATE_LIMIT_ERROR');
    });

    it('never limits an explicit risk message, even after the budgets are used up', async () => {
      const app = appWith({ rateLimits: tight });
      await send('Quiero ordenar mis finanzas', app);
      expect((await send('Otra pregunta distinta', app)).status).toBe(429);

      for (const text of ['quiero morir', 'no quiero vivir más', 'me voy a matar esta noche']) {
        const res = await send(text, app);
        expect(res.status).toBe(200);
        expect(res.body.provider).toBe('safety');
      }
    });

    it('does not let safety messages use up the budget of ordinary ones', async () => {
      const app = appWith({ rateLimits: tight });
      await send('quiero morir', app);
      await send('no quiero vivir más', app);

      expect((await send('Quiero ordenar mis finanzas', app)).status).toBe(200);
      expect((await send('Otra pregunta distinta', app)).status).toBe(429);
    });
  });
});
