import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { initializeDatabase, closeDatabase } from '@/database/db';
import { createApp } from '@/createApp';
import { CrisisDetector } from '@/services/CrisisDetector';
import { SessionCloseAnalysis } from '@/services/coaching/closeAnalysis';
import { SessionCloseAnalyzer } from '@/services/coaching/SessionCloseAnalyzer';
import type { ProviderRouter } from '@/services/ProviderRouter';
import type { BudgetService } from '@/services/cost/BudgetService';
import logger from '@/utils/logger';
import { resetDatabase, registerUser, bearer, RegisteredUser } from '../helpers/testApp';

/**
 * Proposals when a session is closed. The analysis runs after the response is sent, only with
 * TURN_ANALYSIS_MODE=close, and only ever stores PROPOSALS. Real database; only the model is a stand-in.
 */
class FakeClassifierRouter {
  classifyCalls = 0;
  answer: unknown = { commitments: [], insight: null };
  fail = false;
  async route(): Promise<never> { throw new Error('not used'); }
  getAvailableProviders(): string[] { return ['fake']; }
  hasClassifier(): boolean { return true; }
  async classify(): Promise<{ content: string; model: string }> {
    this.classifyCalls += 1;
    if (this.fail) throw Object.assign(new Error('texto secreto de la conversacion'), { name: 'APIError', status: 500 });
    return { content: JSON.stringify(this.answer), model: 'fake' };
  }
}

const NEXT_WEEK = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
const LAST_WEEK = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
const proposal = (extra: Record<string, unknown> = {}) => ({
  action: 'Caminar 20 minutos', due_date: NEXT_WEEK, success_criteria: null, obstacle: 'la lluvia', if_then_plan: null, ...extra
});

describe('Closing a session proposes commitments and learnings', () => {
  let router: FakeClassifierRouter;
  let app: Express;
  let appOff: Express;
  let user: RegisteredUser;
  let info: jest.SpyInstance;
  const previousMode = process.env.TURN_ANALYSIS_MODE;
  let budgetState: 'ok' | 'exceeded' = 'ok';

  const build = (mode: string | undefined, budget?: BudgetService): Express => {
    if (mode === undefined) delete process.env.TURN_ANALYSIS_MODE; else process.env.TURN_ANALYSIS_MODE = mode;
    return createApp({ providerRouter: router as unknown as ProviderRouter, crisisDetector: new CrisisDetector(), budget });
  };

  beforeAll(async () => {
    await initializeDatabase();
    router = new FakeClassifierRouter();
    const budget = { status: async () => ({ state: budgetState, spentUsd: 0, budgetUsd: 50, ratio: 0 }), record: () => undefined } as unknown as BudgetService;
    app = build('close', budget);
    appOff = build(undefined);
  });
  afterAll(async () => {
    if (previousMode === undefined) delete process.env.TURN_ANALYSIS_MODE; else process.env.TURN_ANALYSIS_MODE = previousMode;
    await closeDatabase();
  });
  beforeEach(async () => {
    await resetDatabase();
    router.classifyCalls = 0;
    router.fail = false;
    router.answer = { commitments: [proposal()], insight: 'Lo pospongo por miedo' };
    budgetState = 'ok';
    info = jest.spyOn(logger, 'info').mockImplementation(() => logger);
    user = await registerUser(app);
  });
  afterEach(() => info.mockRestore());

  const newSession = async (u: RegisteredUser = user, a: Express = app): Promise<string> =>
    (await request(a).post('/api/sessions').set(bearer(u.token)).send({ usuarioId: u.id })).body.id;

  const say = async (sessionId: string, ...personMessages: string[]): Promise<void> => {
    for (const text of personMessages) {
      await AppDataSource.query(`INSERT INTO mensajes (id, "sesionId", rol, contenido) VALUES ($1, $2, 'usuario', $3), ($4, $2, 'coach', 'ok')`, [randomUUID(), sessionId, text, randomUUID()]);
    }
  };

  const finished = async (sessionId: string): Promise<Record<string, unknown>> => {
    for (let i = 0; i < 100; i++) {
      const call = info.mock.calls.find(c => c[0] === 'session_close_analysis' && (c[1] as { sessionId: string }).sessionId === sessionId);
      if (call) return call[1] as Record<string, unknown>;
      await new Promise(r => setTimeout(r, 50));
    }
    throw new Error('the analysis did not finish');
  };

  const proposed = async (sessionId: string) => ({
    commitments: await AppDataSource.query('SELECT action, status, "dueAt", obstacle, "usuarioId" FROM commitments WHERE "sesionId" = $1', [sessionId]),
    insights: await AppDataSource.query('SELECT text, status FROM session_insights WHERE "sesionId" = $1', [sessionId]),
    events: await AppDataSource.query('SELECT type FROM commitment_events')
  });

  it('two closes at almost the same moment analyse the session once', async () => {
    const id = await newSession();
    await say(id, 'quiero moverme más', 'voy a caminar 20 minutos');
    await AppDataSource.query(`UPDATE sesiones SET status = 'CLOSED' WHERE id = $1`, [id]);
    const analysis = new SessionCloseAnalysis(new SessionCloseAnalyzer(router as unknown as ProviderRouter));

    const outcomes = await Promise.all([analysis.run(id), analysis.run(id)]);

    expect(outcomes.map(o => o.status).sort()).toEqual(['saved', 'skipped']);
    expect(router.classifyCalls).toBe(1);
    expect((await proposed(id)).commitments).toHaveLength(1);
  });

  it('closing stores a proposed commitment (with its first event) and a proposed learning', async () => {
    const id = await newSession();
    await say(id, 'quiero moverme más', 'voy a caminar 20 minutos');

    const res = await request(app).post(`/api/sessions/${id}/close`).set(bearer(user.token)).send({});
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CLOSED');
    expect(await finished(id)).toMatchObject({ status: 'saved', commitments: 1, insight: true });

    const stored = await proposed(id);
    expect(stored.commitments).toHaveLength(1);
    expect(stored.commitments[0]).toMatchObject({ action: 'Caminar 20 minutos', status: 'proposed', obstacle: 'la lluvia', usuarioId: user.id });
    expect(stored.insights).toEqual([{ text: 'Lo pospongo por miedo', status: 'proposed' }]);
    expect(stored.events).toEqual([{ type: 'proposed' }]);
  });

  it('the proposals are the person\'s to see through the existing API, and nothing is accepted for them', async () => {
    const id = await newSession();
    await say(id, 'a', 'b');
    await request(app).post(`/api/sessions/${id}/close`).set(bearer(user.token)).send({});
    await finished(id);
    const list = await request(app).get('/api/commitments').query({ status: 'proposed', sesionId: id }).set(bearer(user.token));
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].status).toBe('proposed');
  });

  it('PATCH status=CLOSED does the same, and closing again does not analyse again', async () => {
    const id = await newSession();
    await say(id, 'a', 'b');
    await request(app).patch(`/api/sessions/${id}/status`).set(bearer(user.token)).send({ status: 'CLOSED' });
    await finished(id);
    await request(app).patch(`/api/sessions/${id}/status`).set(bearer(user.token)).send({ status: 'CLOSED' });
    await request(app).post(`/api/sessions/${id}/close`).set(bearer(user.token)).send({});
    await new Promise(r => setTimeout(r, 300));
    expect(router.classifyCalls).toBe(1);
    expect((await proposed(id)).commitments).toHaveLength(1);
  });

  it('a commitment whose date has already passed is stored without a date', async () => {
    router.answer = { commitments: [proposal({ due_date: LAST_WEEK })], insight: null };
    const id = await newSession();
    await say(id, 'a', 'b');
    await request(app).post(`/api/sessions/${id}/close`).set(bearer(user.token)).send({});
    await finished(id);
    expect((await proposed(id)).commitments[0].dueAt).toBeNull();
  });

  it('is off by default: closing only closes, and the model is never called', async () => {
    const other = await registerUser(appOff);
    const id = await newSession(other, appOff);
    await say(id, 'a', 'b');
    const res = await request(appOff).post(`/api/sessions/${id}/close`).set(bearer(other.token)).send({});
    expect(res.status).toBe(200);
    await new Promise(r => setTimeout(r, 300));
    expect(router.classifyCalls).toBe(0);
    expect((await proposed(id)).commitments).toHaveLength(0);
  });

  it.each([
    ['a session that had a safety reply', async (id: string) => { await AppDataSource.query('UPDATE sesiones SET "safetyHold" = true WHERE id = $1', [id]); await say(id, 'a', 'b'); }, 'safety_hold'],
    ['a session with too little said', async (id: string) => { await say(id, 'solo una cosa'); }, 'too_short'],
    ['a session that already has proposals', async (id: string) => { await say(id, 'a', 'b'); await AppDataSource.query(`INSERT INTO session_insights (id, "sesionId", text, status) VALUES ($1, $2, 'previo', 'confirmed')`, [randomUUID(), id]); }, 'already_analysed']
  ])('skips %s without calling the model', async (_name, prepare, reason) => {
    const id = await newSession();
    await prepare(id);
    await request(app).post(`/api/sessions/${id}/close`).set(bearer(user.token)).send({});
    expect(await finished(id)).toMatchObject({ status: 'skipped', reason });
    expect(router.classifyCalls).toBe(0);
  });

  it('skips when the monthly AI budget is used up', async () => {
    budgetState = 'exceeded';
    const id = await newSession();
    await say(id, 'a', 'b');
    await request(app).post(`/api/sessions/${id}/close`).set(bearer(user.token)).send({});
    expect(await finished(id)).toMatchObject({ status: 'skipped', reason: 'budget_exceeded' });
    expect(router.classifyCalls).toBe(0);
  });

  it('a model failure never breaks the close, and the log does not carry the conversation', async () => {
    router.fail = true;
    const error = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
    const id = await newSession();
    await say(id, 'a', 'b');
    const res = await request(app).post(`/api/sessions/${id}/close`).set(bearer(user.token)).send({});
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CLOSED');
    expect(await finished(id)).toMatchObject({ status: 'error', reason: 'provider_error' });
    expect((await proposed(id)).commitments).toHaveLength(0);
    expect(JSON.stringify([...error.mock.calls, ...warn.mock.calls, ...info.mock.calls])).not.toContain('secreto');
    error.mockRestore();
    warn.mockRestore();
  });

  it('a session of another user is never read: closing someone else\'s session is refused before any analysis', async () => {
    const other = await registerUser(app);
    const id = await newSession(other);
    await say(id, 'a', 'b');
    const res = await request(app).post(`/api/sessions/${id}/close`).set(bearer(user.token)).send({});
    expect(res.status).toBe(404);
    await new Promise(r => setTimeout(r, 200));
    expect(router.classifyCalls).toBe(0);
  });
});
