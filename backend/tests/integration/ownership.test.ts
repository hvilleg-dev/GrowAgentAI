import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { GoalController } from '@/controllers/GoalController';
import {
  buildTestApp,
  closeTestApp,
  resetDatabase,
  registerUser,
  bearer,
  FakeProviderRouter,
  RegisteredUser
} from '../helpers/testApp';

/**
 * Ownership (IDOR) tests: user B must never read or change anything that belongs to user A,
 * and the caller's identity comes from the token, not from ids sent by the client.
 */
describe('Ownership of sessions, chat and goals', () => {
  let app: Express;
  let provider: FakeProviderRouter;
  let A: RegisteredUser;
  let B: RegisteredUser;
  let SA: string; // A's open session (has a goal, a device and a conversation)
  let SC: string; // A's closed session
  let GA: string; // A's goal

  const SECRETS = ['SECRETO-META-A', 'SECRETO-OBJETIVO-A', 'SECRETO-MENSAJE-A'];
  const UNKNOWN = '00000000-0000-4000-8000-000000000000';
  const NOT_A_UUID = 'not-a-uuid';

  beforeAll(async () => {
    ({ app, provider } = await buildTestApp());
  });
  afterAll(async () => {
    await closeTestApp();
  });

  beforeEach(async () => {
    await resetDatabase();
    provider.calls = [];
    A = await registerUser(app);
    B = await registerUser(app);

    // A: a closed session, then a goal and an open session on that goal, with a conversation.
    const closed = await request(app).post('/api/sessions').set(bearer(A.token)).send({ usuarioId: A.id });
    SC = closed.body.id;
    await request(app).post(`/api/sessions/${SC}/close`).set(bearer(A.token));

    const goal = await request(app)
      .post('/api/goals')
      .set(bearer(A.token))
      .send({ usuarioId: A.id, description: 'SECRETO-META-A', goal: 'SECRETO-META-A', reality: 'r', options: ['o'], will: 'w' });
    GA = goal.body.id;

    const open = await request(app)
      .post('/api/sessions')
      .set(bearer(A.token))
      .send({ usuarioId: A.id, goalId: GA, deviceId: 'device-A', objetivo: 'SECRETO-OBJETIVO-A' });
    SA = open.body.id;

    const turn = await request(app)
      .post('/api/chat')
      .set(bearer(A.token))
      .send({ sessionId: SA, userId: A.id, message: 'SECRETO-MENSAJE-A' });
    expect(turn.status).toBe(200);
    provider.calls = [];
  });

  /** Everything that belongs to A, as stored. Used to prove an attack changed nothing. */
  const snapshotOfA = async () => ({
    sesiones: await AppDataSource.query('SELECT * FROM sesiones WHERE "usuarioId" = $1 ORDER BY id', [A.id]),
    mensajes: await AppDataSource.query(
      'SELECT m.* FROM mensajes m JOIN sesiones s ON s.id = m."sesionId" WHERE s."usuarioId" = $1 ORDER BY m.id',
      [A.id]
    ),
    goals: await AppDataSource.query('SELECT * FROM goals WHERE "usuarioId" = $1 ORDER BY id', [A.id])
  });

  type Attack = [name: string, call: () => request.Test, expectedStatus: number];
  const asB = (verb: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, body?: object): request.Test => {
    const test = (request(app) as any)[verb](path).set(bearer(B.token)) as request.Test;
    return body === undefined ? test : test.send(body);
  };

  // One entry per route: 11 session routes, 2 chat routes, 5 goal routes (+ the ways to reach A through them).
  const attacks: Attack[] = [
    ['POST   /api/sessions as A (body usuarioId)', () => asB('post', '/api/sessions', { usuarioId: A.id, objetivo: 'x' }), 403],
    ['POST   /api/sessions linking A\'s goal', () => asB('post', '/api/sessions', { usuarioId: B.id, goalId: GA }), 404],
    ['GET    /api/sessions/:id', () => asB('get', `/api/sessions/${SA}`), 404],
    ['GET    /api/sessions/usuario/:id', () => asB('get', `/api/sessions/usuario/${A.id}`), 403],
    ['POST   /api/sessions/:id/close', () => asB('post', `/api/sessions/${SA}/close`, {}), 404],
    ['POST   /api/sessions/:id/end', () => asB('post', `/api/sessions/${SA}/end`, {}), 404],
    ['DELETE /api/sessions/:id', () => asB('delete', `/api/sessions/${SC}`), 404],
    ['PATCH  /api/sessions/:id/status', () => asB('patch', `/api/sessions/${SA}/status`, { status: 'CLOSED' }), 404],
    ['POST   /api/sessions/:id/pause', () => asB('post', `/api/sessions/${SA}/pause`, {}), 404],
    ['POST   /api/sessions/:id/resume', () => asB('post', `/api/sessions/${SA}/resume`, {}), 404],
    ['GET    /api/sessions/active-device/:id', () => asB('get', `/api/sessions/active-device/${A.id}`), 403],
    [
      'POST   /api/sessions/:id/pause-other-device',
      () => asB('post', `/api/sessions/${SA}/pause-other-device`, { deviceId: 'device-A', newDeviceId: 'attacker-device' }),
      404
    ],
    ['POST   /api/chat (claims to be A)', () => asB('post', '/api/chat', { sessionId: SA, userId: A.id, message: 'hola' }), 403],
    ['POST   /api/chat (own id, A\'s session)', () => asB('post', '/api/chat', { sessionId: SA, userId: B.id, message: 'hola' }), 404],
    ['POST   /api/chat (no userId, A\'s session)', () => asB('post', '/api/chat', { sessionId: SA, message: 'hola' }), 404],
    ['GET    /api/chat/:sessionId', () => asB('get', `/api/chat/${SA}`), 404],
    ['POST   /api/goals as A (body usuarioId)', () => asB('post', '/api/goals', { usuarioId: A.id, description: 'd', goal: 'g', reality: 'r' }), 403],
    ['GET    /api/goals/:usuarioId', () => asB('get', `/api/goals/${A.id}`), 403],
    ['GET    /api/goals/:goalId (served as :usuarioId)', () => asB('get', `/api/goals/${GA}`), 403],
    ['PUT    /api/goals/:goalId', () => asB('put', `/api/goals/${GA}`, { goal: 'hackeada', status: 'completed' }), 404],
    ['DELETE /api/goals/:goalId', () => asB('delete', `/api/goals/${GA}`), 404]
  ];

  describe("user B cannot reach user A's data", () => {
    it.each(attacks)('%s', async (_name, call, expectedStatus) => {
      const before = await snapshotOfA();

      const res = await call();

      expect(res.status).toBe(expectedStatus);
      const text = JSON.stringify(res.body);
      for (const secret of SECRETS) {
        expect(text).not.toContain(secret);
      }
      expect(await snapshotOfA()).toEqual(before);
      expect(provider.calls).toHaveLength(0); // nothing was sent to the model
    });

    it('also holds when every attack is run one after another', async () => {
      const before = await snapshotOfA();
      for (const [, call] of attacks) {
        await call();
      }
      expect(await snapshotOfA()).toEqual(before);
    });
  });

  describe("someone else's resource looks exactly like one that does not exist", () => {
    it.each([
      ['session', (id: string) => asB('get', `/api/sessions/${id}`), () => SA],
      ['close', (id: string) => asB('post', `/api/sessions/${id}/close`, {}), () => SA],
      ['delete session', (id: string) => asB('delete', `/api/sessions/${id}`), () => SC],
      ['chat history', (id: string) => asB('get', `/api/chat/${id}`), () => SA],
      ['update goal', (id: string) => asB('put', `/api/goals/${id}`, { goal: 'x' }), () => GA],
      ['delete goal', (id: string) => asB('delete', `/api/goals/${id}`), () => GA]
    ] as Array<[string, (id: string) => request.Test, () => string]>)('%s', async (_name, call, foreignId) => {
      const foreign = await call(foreignId());
      const unknown = await call(UNKNOWN);
      expect(foreign.status).toBe(404);
      expect(foreign.status).toBe(unknown.status);
      expect(foreign.body).toEqual(unknown.body);
    });

    it('malformed ids are a 404, not a server error', async () => {
      const calls = [
        asB('get', `/api/sessions/${NOT_A_UUID}`),
        asB('post', `/api/sessions/${NOT_A_UUID}/pause`, {}),
        asB('delete', `/api/sessions/${NOT_A_UUID}`),
        asB('get', `/api/chat/${NOT_A_UUID}`),
        asB('put', `/api/goals/${NOT_A_UUID}`, { goal: 'x' }),
        asB('delete', `/api/goals/${NOT_A_UUID}`)
      ];
      for (const res of await Promise.all(calls)) {
        expect(res.status).toBe(404);
      }
    });
  });

  describe('the owner is not affected', () => {
    it("A can still read, chat in, and manage A's own data", async () => {
      const get = await request(app).get(`/api/sessions/${SA}`).set(bearer(A.token));
      expect(get.status).toBe(200);
      expect(get.body.mensajes).toHaveLength(2);

      const history = await request(app).get(`/api/chat/${SA}`).set(bearer(A.token));
      expect(history.status).toBe(200);
      expect(history.body.map((m: { content: string }) => m.content)).toContain('SECRETO-MENSAJE-A');

      const next = await request(app).post('/api/chat').set(bearer(A.token)).send({ sessionId: SA, userId: A.id, message: 'otra vez' });
      expect(next.status).toBe(200);

      const goals = await request(app).get(`/api/goals/${A.id}`).set(bearer(A.token));
      expect(goals.status).toBe(200);
      expect(goals.body.map((g: { id: string }) => g.id)).toEqual([GA]);

      const paused = await request(app).post(`/api/sessions/${SA}/pause`).set(bearer(A.token)).send({});
      expect(paused.status).toBe(200);
    });

    it('each user only ever sees their own sessions and goals', async () => {
      const mine = await request(app).post('/api/sessions').set(bearer(B.token)).send({ usuarioId: B.id });
      expect(mine.status).toBe(201);
      await request(app).post('/api/goals').set(bearer(B.token)).send({ usuarioId: B.id, description: 'd', goal: 'meta de B', reality: 'r' });

      const sessionsB = await request(app).get(`/api/sessions/usuario/${B.id}`).set(bearer(B.token));
      expect(sessionsB.body.map((s: { id: string }) => s.id)).toEqual([mine.body.id]);

      const sessionsA = await request(app).get(`/api/sessions/usuario/${A.id}`).set(bearer(A.token));
      expect(sessionsA.body.map((s: { id: string }) => s.id).sort()).toEqual([SA, SC].sort());

      const goalsB = await request(app).get(`/api/goals/${B.id}`).set(bearer(B.token));
      expect(goalsB.body.map((g: { goal: string }) => g.goal)).toEqual(['meta de B']);
    });
  });

  describe('identity comes from the token', () => {
    it('a session or goal created without a usuarioId belongs to the caller', async () => {
      const session = await request(app).post('/api/sessions').set(bearer(B.token)).send({ objetivo: 'sin id' });
      expect(session.status).toBe(201);
      expect(session.body.usuarioId).toBe(B.id);

      const goal = await request(app).post('/api/goals').set(bearer(B.token)).send({ description: 'd', goal: 'g', reality: 'r' });
      expect(goal.status).toBe(201);
      expect(goal.body.usuarioId).toBe(B.id);
    });

    it('chat works without a userId in the body', async () => {
      const res = await request(app).post('/api/chat').set(bearer(A.token)).send({ sessionId: SA, message: 'sin userId' });
      expect(res.status).toBe(200);
    });

    it('the caller\'s own id is accepted in any letter case', async () => {
      const res = await request(app).post('/api/sessions').set(bearer(B.token)).send({ usuarioId: B.id.toUpperCase() });
      expect(res.status).toBe(201);
      expect(res.body.usuarioId).toBe(B.id);
    });

    it('a goal can only be linked to a session by its owner', async () => {
      const own = await request(app).post('/api/goals').set(bearer(B.token)).send({ description: 'd', goal: 'g', reality: 'r' });
      const linked = await request(app).post('/api/sessions').set(bearer(B.token)).send({ usuarioId: B.id, goalId: own.body.id });
      expect(linked.status).toBe(201);
      expect(linked.body.goalId).toBe(own.body.id);
    });

    it("the model never receives another user's goal in the prompt", async () => {
      // B's session is linked to B's goal only; A's goal text must not appear in any prompt B triggers.
      const own = await request(app).post('/api/goals').set(bearer(B.token)).send({ description: 'd', goal: 'meta propia de B', reality: 'r' });
      await request(app).post('/api/sessions').set(bearer(B.token)).send({ goalId: own.body.id });
      const sessionB = (await request(app).get(`/api/sessions/usuario/${B.id}`).set(bearer(B.token))).body[0].id;

      await request(app).post('/api/chat').set(bearer(B.token)).send({ sessionId: sessionB, message: 'hola' });
      expect(provider.calls).toHaveLength(1);
      expect(provider.calls[0].context).toContain('meta propia de B');
      expect(provider.calls[0].context).not.toContain('SECRETO');
    });
  });

  describe('defense in depth in chat', () => {
    it("never loads or advances another user's goal, even if a session row already points at it", async () => {
      // Simulates data that predates the ownership checks: B's session linked to A's goal.
      const sessionB = await request(app).post('/api/sessions').set(bearer(B.token)).send({ usuarioId: B.id });
      await AppDataSource.query('UPDATE sesiones SET "goalId" = $1 WHERE id = $2', [GA, sessionB.body.id]);
      const goalBefore = await AppDataSource.query('SELECT status, "actualizadoEn" FROM goals WHERE id = $1', [GA]);

      const res = await request(app).post('/api/chat').set(bearer(B.token)).send({ sessionId: sessionB.body.id, message: 'hola' });

      expect(res.status).toBe(200);
      expect(provider.calls[0].context).not.toContain('SECRETO');
      expect(await AppDataSource.query('SELECT status, "actualizadoEn" FROM goals WHERE id = $1', [GA])).toEqual(goalBefore);
    });
  });

  describe('GoalController.getById (not reachable over HTTP until F1.2, because GET /:usuarioId shadows it)', () => {
    const call = (userId: string, goalId: string) =>
      new Promise<{ body?: any; error?: any }>(resolve => {
        const res: any = { json: (body: unknown) => resolve({ body }), status: () => res };
        new GoalController().getById({ params: { goalId }, userId } as any, res, (error?: any) => resolve({ error }));
      });

    it('returns the goal to its owner', async () => {
      const result = await call(A.id, GA);
      expect(result.body?.id).toBe(GA);
    });

    it('answers 404 to anyone else, without the goal', async () => {
      const result = await call(B.id, GA);
      expect(result.body).toBeUndefined();
      expect(result.error?.statusCode).toBe(404);
    });
  });

  describe('every route requires a session token', () => {
    const routes: Array<[string, string]> = [
      ['post', '/api/sessions'],
      ['get', `/api/sessions/${UNKNOWN}`],
      ['get', `/api/sessions/usuario/${UNKNOWN}`],
      ['post', `/api/sessions/${UNKNOWN}/close`],
      ['post', `/api/sessions/${UNKNOWN}/end`],
      ['delete', `/api/sessions/${UNKNOWN}`],
      ['patch', `/api/sessions/${UNKNOWN}/status`],
      ['post', `/api/sessions/${UNKNOWN}/pause`],
      ['post', `/api/sessions/${UNKNOWN}/resume`],
      ['get', `/api/sessions/active-device/${UNKNOWN}`],
      ['post', `/api/sessions/${UNKNOWN}/pause-other-device`],
      ['post', '/api/chat'],
      ['get', `/api/chat/${UNKNOWN}`],
      ['post', '/api/goals'],
      ['get', `/api/goals/${UNKNOWN}`],
      ['put', `/api/goals/${UNKNOWN}`],
      ['delete', `/api/goals/${UNKNOWN}`]
    ];

    it.each(routes)('%s %s without a token is 401', async (verb, path) => {
      const res = await (request(app) as any)[verb](path).send({});
      expect(res.status).toBe(401);
    });
  });
});
