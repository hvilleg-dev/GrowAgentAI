import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { ProgressSnapshot } from '@/database/entities';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, RegisteredUser } from '../helpers/testApp';

/**
 * Ownership (IDOR) matrix for the Progress Engine routes: user B against every route that touches user A's
 * commitments, events, milestones, check-ins, insights, snapshots and analytics. B must get the right status, learn
 * nothing about A's content, and leave A's data exactly as it was.
 */
describe('Ownership of the Progress Engine resources', () => {
  let app: Express;
  let A: RegisteredUser;
  let B: RegisteredUser;
  let GA: string; // A's goal
  let SA: string; // A's session
  let GB: string; // B's goal
  let SB: string; // B's session
  let CA: string; // A's commitment
  let EA: string; // an event of A's commitment
  let MA: string; // A's milestone
  let KA: string; // A's check-in
  let IA: string; // A's insight
  let PA: string; // A's progress snapshot

  const SECRETS = [
    'SECRETO-META-A',
    'SECRETO-COMPROMISO-A',
    'SECRETO-CRITERIO-A',
    'SECRETO-NOTA-A',
    'SECRETO-HITO-A',
    'SECRETO-PREGUNTA-A',
    'SECRETO-APRENDIZAJE-A',
    'SECRETO-PROPS-A'
  ];
  const UNKNOWN = '00000000-0000-4000-8000-000000000000';

  beforeAll(async () => {
    ({ app } = await buildTestApp());
  });
  afterAll(async () => {
    await closeTestApp();
  });

  const asUser = (user: RegisteredUser, verb: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, body?: object): request.Test => {
    const test = (request(app) as any)[verb](path).set(bearer(user.token)) as request.Test;
    return body === undefined ? test : test.send(body);
  };
  const asB = (verb: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, body?: object) => asUser(B, verb, path, body);

  async function mustCreate(user: RegisteredUser, path: string, body: object): Promise<any> {
    const res = await asUser(user, 'post', path, body);
    if (res.status !== 201) throw new Error(`setup ${path} failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  }

  beforeEach(async () => {
    await resetDatabase();
    A = await registerUser(app);
    B = await registerUser(app);

    GA = (await mustCreate(A, '/api/goals', { description: 'SECRETO-META-A', goal: 'SECRETO-META-A' })).id;
    SA = (await mustCreate(A, '/api/sessions', { goalId: GA })).id;
    GB = (await mustCreate(B, '/api/goals', { description: 'meta de B', goal: 'meta de B' })).id;
    SB = (await mustCreate(B, '/api/sessions', { goalId: GB })).id;

    const commitment = await mustCreate(A, '/api/commitments', {
      goalId: GA,
      sesionId: SA,
      action: 'SECRETO-COMPROMISO-A',
      successCriteria: 'SECRETO-CRITERIO-A',
      dueAt: '2030-01-01T00:00:00.000Z'
    });
    CA = commitment.id;
    EA = (await mustCreate(A, `/api/commitments/${CA}/events`, { type: 'note', note: 'SECRETO-NOTA-A' })).event.id;
    MA = (await mustCreate(A, '/api/milestones', { goalId: GA, title: 'SECRETO-HITO-A' })).id;
    KA = (await mustCreate(A, '/api/check-ins', { goalId: GA, dimension: 'confidence', score: 7, question: 'SECRETO-PREGUNTA-A' })).id;
    IA = (await mustCreate(A, '/api/insights', { sesionId: SA, text: 'SECRETO-APRENDIZAJE-A' })).id;
    await mustCreate(A, '/api/analytics/events', { name: 'goal_created', props: { nota: 'SECRETO-PROPS-A' } });
    PA = (
      await AppDataSource.getRepository(ProgressSnapshot).save({
        id: randomUUID(),
        goalId: GA,
        completionPct: 50,
        doneMilestones: 1,
        totalMilestones: 2,
        commitmentRate: 0.5,
        calcVersion: 1
      })
    ).id;
  });

  /** Everything that belongs to A, as stored. Used to prove an attack changed nothing. */
  const snapshotOfA = async () => ({
    commitments: await AppDataSource.query('SELECT * FROM commitments WHERE "usuarioId" = $1 ORDER BY id', [A.id]),
    events: await AppDataSource.query(
      'SELECT e.* FROM commitment_events e JOIN commitments c ON c.id = e."commitmentId" WHERE c."usuarioId" = $1 ORDER BY e.id',
      [A.id]
    ),
    milestones: await AppDataSource.query(
      'SELECT m.* FROM goal_milestones m JOIN goals g ON g.id = m."goalId" WHERE g."usuarioId" = $1 ORDER BY m.id',
      [A.id]
    ),
    checkIns: await AppDataSource.query('SELECT * FROM check_ins WHERE "usuarioId" = $1 ORDER BY id', [A.id]),
    insights: await AppDataSource.query(
      'SELECT i.* FROM session_insights i JOIN sesiones s ON s.id = i."sesionId" WHERE s."usuarioId" = $1 ORDER BY i.id',
      [A.id]
    ),
    snapshots: await AppDataSource.query(
      'SELECT p.* FROM progress_snapshots p JOIN goals g ON g.id = p."goalId" WHERE g."usuarioId" = $1 ORDER BY p.id',
      [A.id]
    ),
    analytics: await AppDataSource.query('SELECT * FROM analytics_events WHERE "usuarioId" = $1 ORDER BY id', [A.id]),
    goals: await AppDataSource.query('SELECT * FROM goals WHERE "usuarioId" = $1 ORDER BY id', [A.id]),
    sesiones: await AppDataSource.query('SELECT * FROM sesiones WHERE "usuarioId" = $1 ORDER BY id', [A.id])
  });

  type Attack = [name: string, call: () => request.Test, expectedStatus: number];
  const note = { type: 'note', note: 'ataque' };

  // One entry per route of the Progress Engine (and the ways to reach A's data through them).
  const attacks: Attack[] = [
    ['POST   /api/commitments as A (body usuarioId)', () => asB('post', '/api/commitments', { usuarioId: A.id, action: 'x' }), 403],
    ["POST   /api/commitments on A's goal", () => asB('post', '/api/commitments', { goalId: GA, action: 'x' }), 404],
    ["POST   /api/commitments on A's session", () => asB('post', '/api/commitments', { sesionId: SA, action: 'x' }), 404],
    ["POST   /api/commitments on A's session and B's goal", () => asB('post', '/api/commitments', { sesionId: SA, goalId: GB, action: 'x' }), 404],
    ["GET    /api/commitments?goalId=A's goal", () => asB('get', `/api/commitments?goalId=${GA}`), 404],
    ["GET    /api/commitments?sesionId=A's session", () => asB('get', `/api/commitments?sesionId=${SA}`), 404],
    ['GET    /api/commitments/:id', () => asB('get', `/api/commitments/${CA}`), 404],
    ['PATCH  /api/commitments/:id (fields)', () => asB('patch', `/api/commitments/${CA}`, { action: 'hackeado' }), 404],
    ['PATCH  /api/commitments/:id (status)', () => asB('patch', `/api/commitments/${CA}`, { status: 'done' }), 404],
    ['GET    /api/commitments/:id/events', () => asB('get', `/api/commitments/${CA}/events`), 404],
    ['POST   /api/commitments/:id/events (status)', () => asB('post', `/api/commitments/${CA}/events`, { type: 'done' }), 404],
    ['POST   /api/commitments/:id/events (note)', () => asB('post', `/api/commitments/${CA}/events`, note), 404],
    ["POST   /api/milestones on A's goal", () => asB('post', '/api/milestones', { goalId: GA, title: 'x' }), 404],
    ["GET    /api/milestones?goalId=A's goal", () => asB('get', `/api/milestones?goalId=${GA}`), 404],
    ['GET    /api/milestones/:id', () => asB('get', `/api/milestones/${MA}`), 404],
    ['PATCH  /api/milestones/:id', () => asB('patch', `/api/milestones/${MA}`, { status: 'completed', title: 'hackeado' }), 404],
    ['DELETE /api/milestones/:id', () => asB('delete', `/api/milestones/${MA}`), 404],
    [
      'POST   /api/check-ins as A (body usuarioId)',
      () => asB('post', '/api/check-ins', { usuarioId: A.id, goalId: GB, dimension: 'energy', score: 5, question: 'q' }),
      403
    ],
    ["POST   /api/check-ins on A's goal", () => asB('post', '/api/check-ins', { goalId: GA, dimension: 'energy', score: 5, question: 'q' }), 404],
    ["GET    /api/check-ins?goalId=A's goal", () => asB('get', `/api/check-ins?goalId=${GA}`), 404],
    ['GET    /api/check-ins/:id', () => asB('get', `/api/check-ins/${KA}`), 404],
    ["POST   /api/insights on A's session", () => asB('post', '/api/insights', { sesionId: SA, text: 'x' }), 404],
    ["POST   /api/insights on B's session and A's goal", () => asB('post', '/api/insights', { sesionId: SB, goalId: GA, text: 'x' }), 404],
    ["GET    /api/insights?sesionId=A's session", () => asB('get', `/api/insights?sesionId=${SA}`), 404],
    ["GET    /api/insights?goalId=A's goal", () => asB('get', `/api/insights?goalId=${GA}`), 404],
    ['GET    /api/insights/:id', () => asB('get', `/api/insights/${IA}`), 404],
    ['PATCH  /api/insights/:id (confirm)', () => asB('patch', `/api/insights/${IA}`, { status: 'confirmed' }), 404],
    ['PATCH  /api/insights/:id (reject)', () => asB('patch', `/api/insights/${IA}`, { status: 'rejected' }), 404],
    ["GET    /api/progress-snapshots?goalId=A's goal", () => asB('get', `/api/progress-snapshots?goalId=${GA}`), 404],
    ['GET    /api/progress-snapshots/:id', () => asB('get', `/api/progress-snapshots/${PA}`), 404],
    ['POST   /api/analytics/events as A (body usuarioId)', () => asB('post', '/api/analytics/events', { usuarioId: A.id, name: 'goal_created' }), 403]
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
    });

    it('also holds when every attack is run one after another', async () => {
      const before = await snapshotOfA();
      for (const [, call] of attacks) {
        await call();
      }
      expect(await snapshotOfA()).toEqual(before);
    });

    it('lists show B only his own data, never A\'s', async () => {
      await mustCreate(B, '/api/commitments', { goalId: GB, action: 'compromiso de B' });
      for (const path of ['/api/commitments', '/api/milestones', '/api/check-ins', '/api/insights', '/api/progress-snapshots']) {
        const res = await asB('get', path);
        expect(res.status).toBe(200);
        const text = JSON.stringify(res.body);
        for (const secret of SECRETS) {
          expect(text).not.toContain(secret);
        }
        for (const id of [CA, EA, MA, KA, IA, PA]) {
          expect(text).not.toContain(id);
        }
      }
      expect((await asB('get', '/api/commitments')).body).toHaveLength(1);
    });

    it('B can still use the same routes on his own data (the 404s are about ownership, not the routes)', async () => {
      const commitment = await mustCreate(B, '/api/commitments', { goalId: GB, sesionId: SB, action: 'compromiso de B' });
      expect((await asB('get', `/api/commitments/${commitment.id}`)).status).toBe(200);
      expect((await asB('patch', `/api/commitments/${commitment.id}`, { status: 'done' })).status).toBe(200);
      const milestone = await mustCreate(B, '/api/milestones', { goalId: GB, title: 'hito de B' });
      expect((await asB('get', `/api/milestones?goalId=${GB}`)).body.map((m: any) => m.id)).toEqual([milestone.id]);
    });
  });

  describe("someone else's resource looks exactly like one that does not exist", () => {
    it.each([
      ['commitment', (id: string) => asB('get', `/api/commitments/${id}`), () => CA],
      ['update commitment', (id: string) => asB('patch', `/api/commitments/${id}`, { status: 'done' }), () => CA],
      ['events of a commitment', (id: string) => asB('get', `/api/commitments/${id}/events`), () => CA],
      ['add event', (id: string) => asB('post', `/api/commitments/${id}/events`, note), () => CA],
      ['milestone', (id: string) => asB('get', `/api/milestones/${id}`), () => MA],
      ['update milestone', (id: string) => asB('patch', `/api/milestones/${id}`, { title: 'x' }), () => MA],
      ['delete milestone', (id: string) => asB('delete', `/api/milestones/${id}`), () => MA],
      ['check-in', (id: string) => asB('get', `/api/check-ins/${id}`), () => KA],
      ['insight', (id: string) => asB('get', `/api/insights/${id}`), () => IA],
      ['update insight', (id: string) => asB('patch', `/api/insights/${id}`, { status: 'confirmed' }), () => IA],
      ['snapshot', (id: string) => asB('get', `/api/progress-snapshots/${id}`), () => PA],
      ['goal filter', (id: string) => asB('get', `/api/milestones?goalId=${id}`), () => GA],
      ['session filter', (id: string) => asB('get', `/api/insights?sesionId=${id}`), () => SA]
    ] as Array<[string, (id: string) => request.Test, () => string]>)('%s', async (_name, call, foreignId) => {
      const foreign = await call(foreignId());
      const unknown = await call(UNKNOWN);
      expect(foreign.status).toBe(404);
      expect(foreign.status).toBe(unknown.status);
      expect(foreign.body).toEqual(unknown.body);
    });

    it('a malformed id is a 404 too, not an error that reveals anything', async () => {
      expect((await asB('get', '/api/commitments/not-a-uuid')).status).toBe(404);
      expect((await asB('patch', '/api/milestones/not-a-uuid', { title: 'x' })).status).toBe(404);
    });
  });

  describe('identity comes only from the token', () => {
    it('an owner-only body field cannot be used to create data for someone else', async () => {
      await asB('post', '/api/commitments', { usuarioId: A.id, goalId: GA, action: 'plantado' });
      await asB('post', '/api/check-ins', { usuarioId: A.id, goalId: GA, dimension: 'energy', score: 5, question: 'q' });
      await asB('post', '/api/analytics/events', { usuarioId: A.id, name: 'plantado' });
      expect((await snapshotOfA()).commitments).toHaveLength(1);
      expect((await snapshotOfA()).checkIns).toHaveLength(1);
      expect((await snapshotOfA()).analytics).toHaveLength(1);
    });

    it("rows created with B's token belong to B even if the body repeats B's own id in another case", async () => {
      const res = await asB('post', '/api/commitments', { usuarioId: B.id.toUpperCase(), action: 'mío' });
      expect(res.status).toBe(201);
      expect(res.body.usuarioId.toLowerCase()).toBe(B.id.toLowerCase());
    });
  });

  describe('authentication', () => {
    it.each([
      ['post', '/api/commitments'],
      ['get', '/api/commitments'],
      ['get', `/api/commitments/${UNKNOWN}`],
      ['patch', `/api/commitments/${UNKNOWN}`],
      ['get', `/api/commitments/${UNKNOWN}/events`],
      ['post', `/api/commitments/${UNKNOWN}/events`],
      ['post', '/api/milestones'],
      ['get', '/api/milestones'],
      ['get', `/api/milestones/${UNKNOWN}`],
      ['patch', `/api/milestones/${UNKNOWN}`],
      ['delete', `/api/milestones/${UNKNOWN}`],
      ['post', '/api/check-ins'],
      ['get', '/api/check-ins'],
      ['get', `/api/check-ins/${UNKNOWN}`],
      ['post', '/api/insights'],
      ['get', '/api/insights'],
      ['get', `/api/insights/${UNKNOWN}`],
      ['patch', `/api/insights/${UNKNOWN}`],
      ['get', '/api/progress-snapshots'],
      ['get', `/api/progress-snapshots/${UNKNOWN}`],
      ['post', '/api/analytics/events']
    ] as Array<['get' | 'post' | 'patch' | 'delete', string]>)('%s %s requires a token', async (verb, path) => {
      const res = await (request(app) as any)[verb](path).send({});
      expect(res.status).toBe(401);
    });
  });
});
