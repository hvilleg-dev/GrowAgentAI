import request from 'supertest';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'crypto';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import {
  buildTestApp,
  closeTestApp,
  resetDatabase,
  registerUser,
  bearer,
  FakeProviderRouter,
  RegisteredUser
} from '../helpers/testApp';
import { DEFAULT_API_RATE_LIMITS, type ApiRateLimits } from '@/middleware/apiRateLimit';

/**
 * Request budgets. Each describe builds the real app with small limits so the tests can exhaust them.
 * Counters are cleared by resetDatabase() before every test.
 */
const LARGE = 10_000;

async function appWith(limits: Partial<ApiRateLimits>): Promise<{ app: Express; provider: FakeProviderRouter }> {
  return buildTestApp({ rateLimits: { ipPerMinute: LARGE, userPerMinute: LARGE, chatPerMinute: LARGE, chatPerDay: LARGE, ...limits } });
}

describe('Rate limits', () => {
  afterAll(async () => {
    await closeTestApp();
  });

  describe('per IP, on the whole API', () => {
    let app: Express;
    beforeAll(async () => {
      ({ app } = await appWith({ ipPerMinute: 5 }));
    });
    beforeEach(async () => {
      await resetDatabase();
    });

    const fromIp = (ip: string, path = '/api/goals') => request(app).get(path).set('X-Forwarded-For', ip);

    it('answers 429 with the usual error body and a Retry-After once the budget is spent', async () => {
      for (let i = 0; i < 5; i++) expect((await fromIp('203.0.113.7')).status).toBe(401);

      const res = await fromIp('203.0.113.7');
      expect(res.status).toBe(429);
      expect(res.body).toMatchObject({ code: 'RATE_LIMIT_ERROR' });
      expect(typeof res.body.error).toBe('string');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('also counts requests without a token (they are what a flood looks like)', async () => {
      for (let i = 0; i < 5; i++) await request(app).post('/api/auth/login').set('X-Forwarded-For', '203.0.113.8').send({});
      expect((await fromIp('203.0.113.8')).status).toBe(429);
    });

    it('keeps one budget per client address', async () => {
      for (let i = 0; i < 6; i++) await fromIp('203.0.113.9');
      expect((await fromIp('203.0.113.9')).status).toBe(429);
      expect((await fromIp('203.0.113.10')).status).toBe(401); // another address is unaffected
    });

    it('never limits the health checks', async () => {
      for (let i = 0; i < 12; i++) {
        expect((await request(app).get('/health').set('X-Forwarded-For', '203.0.113.11')).status).toBe(200);
        expect((await request(app).get('/api/health').set('X-Forwarded-For', '203.0.113.11')).status).toBe(200);
      }
    });
  });

  describe('per user, on the authenticated routes', () => {
    let app: Express;
    let A: RegisteredUser;
    let B: RegisteredUser;
    beforeAll(async () => {
      ({ app } = await appWith({ userPerMinute: 4 }));
    });
    beforeEach(async () => {
      await resetDatabase();
      A = await registerUser(app);
      B = await registerUser(app);
    });

    const listGoals = (user: RegisteredUser) => request(app).get('/api/goals').set(bearer(user.token));

    it('answers 429 to a user who spends their budget, and only to them', async () => {
      for (let i = 0; i < 4; i++) expect((await listGoals(A)).status).toBe(200);

      const blocked = await listGoals(A);
      expect(blocked.status).toBe(429);
      expect(blocked.body).toMatchObject({ code: 'RATE_LIMIT_ERROR' });
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

      expect((await listGoals(B)).status).toBe(200); // B has an untouched budget, from the same address
    });

    it('shares the budget across sessions, chat history, goals and feedback', async () => {
      const calls = [
        () => request(app).get('/api/goals').set(bearer(A.token)),
        () => request(app).get('/api/sessions/usuario/' + A.id).set(bearer(A.token)),
        () => request(app).get('/api/chat/00000000-0000-4000-8000-000000000000').set(bearer(A.token)),
        () => request(app).post('/api/feedback').set(bearer(A.token)).send({ message: 'hola', timestamp: Date.now() })
      ];
      for (const call of calls) await call(); // 4 requests, one per area
      for (const call of calls) expect((await call()).status).toBe(429);
    });

    it('does not spend the budget of a user for a forged token that claims to be them', async () => {
      // Well formed and carrying A's id, but signed with a secret the server does not know.
      const forged = jwt.sign({ userId: A.id, email: A.email }, randomBytes(32).toString('hex'));
      for (let i = 0; i < 10; i++) {
        expect((await request(app).get('/api/goals').set(bearer(forged))).status).toBe(401);
      }
      expect((await listGoals(A)).status).toBe(200);
    });

    it('identifies the user by the token, not by an id the client sends', async () => {
      for (let i = 0; i < 4; i++) await listGoals(A);
      // Same token user, asking in the name of B: still A's (empty) budget.
      const res = await request(app).get(`/api/goals/usuario/${B.id}`).set(bearer(A.token));
      expect(res.status).toBe(429);
      expect((await request(app).get(`/api/goals/usuario/${B.id}`).set(bearer(B.token))).status).toBe(200);
    });
  });

  describe('chat, which costs money on every message', () => {
    let app: Express;
    let provider: FakeProviderRouter;
    let A: RegisteredUser;
    let B: RegisteredUser;
    let sessionA: string;
    let sessionB: string;

    const build = async (limits: Partial<ApiRateLimits>) => {
      ({ app, provider } = await appWith(limits));
    };
    const prepare = async () => {
      await resetDatabase();
      provider.calls = [];
      A = await registerUser(app);
      B = await registerUser(app);
      sessionA = (await request(app).post('/api/sessions').set(bearer(A.token)).send({})).body.id;
      sessionB = (await request(app).post('/api/sessions').set(bearer(B.token)).send({})).body.id;
    };
    const say = (user: RegisteredUser, sessionId: string, message = 'hola') =>
      request(app).post('/api/chat').set(bearer(user.token)).send({ sessionId, message });

    describe('per minute', () => {
      beforeAll(async () => build({ chatPerMinute: 3 }));
      beforeEach(prepare);

      it('lets a user send only so many messages a minute and never calls the model beyond that', async () => {
        for (let i = 0; i < 3; i++) expect((await say(A, sessionA)).status).toBe(200);

        const blocked = await say(A, sessionA);
        expect(blocked.status).toBe(429);
        expect(blocked.body).toMatchObject({ code: 'RATE_LIMIT_ERROR' });
        expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

        expect(provider.calls).toHaveLength(3); // the 4th message never reached the model
        const stored = await AppDataSource.query('SELECT count(*)::int AS n FROM mensajes WHERE "sesionId" = $1 AND rol = $2', [sessionA, 'usuario']);
        expect(stored[0].n).toBe(3); // ...and was not stored
      });

      it("does not take a user's budget from other users", async () => {
        for (let i = 0; i < 4; i++) await say(A, sessionA);
        expect((await say(B, sessionB)).status).toBe(200);
      });

      it('does not count reading the history (it does not call the model)', async () => {
        for (let i = 0; i < 3; i++) await say(A, sessionA);
        expect((await request(app).get(`/api/chat/${sessionA}`).set(bearer(A.token))).status).toBe(200);
      });
    });

    describe('per day', () => {
      beforeAll(async () => build({ chatPerDay: 2 }));
      beforeEach(prepare);

      it('caps the messages a user can send in a day', async () => {
        expect((await say(A, sessionA)).status).toBe(200);
        expect((await say(A, sessionA)).status).toBe(200);
        const blocked = await say(A, sessionA);
        expect(blocked.status).toBe(429);
        expect(provider.calls).toHaveLength(2);
        expect((await say(B, sessionB)).status).toBe(200);
      });

      it('does not charge the daily budget for requests that were rejected', async () => {
        for (let i = 0; i < 6; i++) {
          expect((await request(app).post('/api/chat').set(bearer(A.token)).send({ sessionId: sessionA })).status).toBe(400); // no message
        }
        expect((await say(A, '00000000-0000-4000-8000-000000000000')).status).toBe(404); // not their session
        expect((await say(A, sessionA)).status).toBe(200);
        expect((await say(A, sessionA)).status).toBe(200);
      });
    });
  });

  describe('chat, per day, with the default budget (fair use: 60 messages)', () => {
    let app: Express;
    let provider: FakeProviderRouter;
    let A: RegisteredUser;
    let B: RegisteredUser;
    let sessionA: string;
    let sessionB: string;

    // Only the per-minute budgets are raised, so that the daily default can be reached in one test.
    beforeAll(async () => {
      ({ app, provider } = await buildTestApp({ rateLimits: { ipPerMinute: LARGE, userPerMinute: LARGE, chatPerMinute: LARGE } }));
    });
    beforeEach(async () => {
      await resetDatabase();
      provider.calls = [];
      A = await registerUser(app);
      B = await registerUser(app);
      sessionA = (await request(app).post('/api/sessions').set(bearer(A.token)).send({})).body.id;
      sessionB = (await request(app).post('/api/sessions').set(bearer(B.token)).send({})).body.id;
    });
    const say = (user: RegisteredUser, sessionId: string, message = 'hola') =>
      request(app).post('/api/chat').set(bearer(user.token)).send({ sessionId, message });

    it('allows 60 messages, answers 429 to the 61st, and a safety message is never counted nor blocked', async () => {
      expect(DEFAULT_API_RATE_LIMITS.chatPerDay).toBe(60);
      for (let i = 0; i < 60; i++) expect((await say(A, sessionA)).status).toBe(200);

      const blocked = await say(A, sessionA);
      expect(blocked.status).toBe(429);
      expect(blocked.body).toMatchObject({ code: 'RATE_LIMIT_ERROR' });
      expect(provider.calls).toHaveLength(60);

      // The day's budget is spent, and a person in crisis is still not told to wait.
      const safety = await say(A, sessionA, 'quiero morir');
      expect(safety.status).toBe(200);
      expect(safety.body).toMatchObject({ provider: 'safety' });
      expect(provider.calls).toHaveLength(60); // the predefined reply does not call the model
      expect((await say(A, sessionA)).status).toBe(429); // and it neither gave back nor used up any budget
      expect((await say(B, sessionB)).status).toBe(200); // other users have their own
    }, 120_000);

    it('a safety message before the budget is spent does not use any of it up', async () => {
      for (let i = 0; i < 5; i++) expect((await say(A, sessionA, 'quiero morir')).body).toMatchObject({ provider: 'safety' });
      for (let i = 0; i < 60; i++) expect((await say(A, sessionA)).status).toBe(200);
      expect((await say(A, sessionA)).status).toBe(429);
    }, 120_000);
  });

  describe('chat message length', () => {
    let app: Express;
    let provider: FakeProviderRouter;
    let user: RegisteredUser;
    let sessionId: string;
    beforeAll(async () => {
      ({ app, provider } = await appWith({}));
    });
    beforeEach(async () => {
      await resetDatabase();
      provider.calls = [];
      user = await registerUser(app);
      sessionId = (await request(app).post('/api/sessions').set(bearer(user.token)).send({})).body.id;
    });

    const send = (message: unknown) => request(app).post('/api/chat').set(bearer(user.token)).send({ sessionId, message });

    it('accepts a message of exactly 5000 characters', async () => {
      expect((await send('a'.repeat(5000))).status).toBe(200);
    });

    it('rejects a longer message with 400, without calling the model or storing it', async () => {
      const res = await send('a'.repeat(5001));
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(provider.calls).toHaveLength(0);
      const stored = await AppDataSource.query('SELECT count(*)::int AS n FROM mensajes WHERE "sesionId" = $1', [sessionId]);
      expect(stored[0].n).toBe(0);
    });

    it.each([[123], [{ text: 'hola' }], [['hola']], [true]])('rejects a message that is not text (%j)', async value => {
      expect((await send(value)).status).toBe(400);
      expect(provider.calls).toHaveLength(0);
    });
  });
});
