import request from 'supertest';
import type { Express } from 'express';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, RegisteredUser } from '../helpers/testApp';

describe('Goals API', () => {
  let app: Express;
  let user: RegisteredUser;

  beforeAll(async () => {
    ({ app } = await buildTestApp());
  });
  beforeEach(async () => {
    await resetDatabase();
    user = await registerUser(app);
  });
  afterAll(async () => {
    await closeTestApp();
  });

  // The base API (before the 5-step proposal) requires the legacy GROW fields on create.
  const legacyFields = { reality: 'r', options: ['o'], will: 'w' };
  const createGoal = (body: Record<string, unknown>) =>
    request(app).post('/api/goals').set(bearer(user.token)).send({ ...legacyFields, ...body });

  it('rejects a goal with missing required fields', async () => {
    const res = await createGoal({ usuarioId: user.id, description: 'sin meta' });
    expect(res.status).toBe(400);
  });

  it('rejects a goal for a user that is not the caller', async () => {
    const res = await createGoal({ usuarioId: '00000000-0000-0000-0000-000000000000', description: 'd', goal: 'g' });
    expect(res.status).toBe(403);
  });

  it('lists the goals of a user', async () => {
    await createGoal({ usuarioId: user.id, description: 'd1', goal: 'g1' });
    await createGoal({ usuarioId: user.id, description: 'd2', goal: 'g2' });

    const res = await request(app).get(`/api/goals/${user.id}`).set(bearer(user.token));
    expect(res.status).toBe(200);
    expect(res.body.map((g: { goal: string }) => g.goal).sort()).toEqual(['g1', 'g2']);
  });

  it('updates a goal', async () => {
    const created = await createGoal({ usuarioId: user.id, description: 'd', goal: 'g' });
    const res = await request(app)
      .put(`/api/goals/${created.body.id}`)
      .set(bearer(user.token))
      .send({ reality: 'Estoy en la fase de búsqueda', will: 'Aplicar a 3 ofertas' });

    expect(res.status).toBe(200);
    expect(res.body.reality).toBe('Estoy en la fase de búsqueda');
    expect(res.body.will).toBe('Aplicar a 3 ofertas');
  });

  describe('reading goals (F1.2)', () => {
    const get = (path: string, as: RegisteredUser = user) => request(app).get(path).set(bearer(as.token));

    it('GET /api/goals lists only the goals of the token user, newest first', async () => {
      const other = await registerUser(app);
      await request(app).post('/api/goals').set(bearer(other.token)).send({ ...legacyFields, description: 'd', goal: 'meta ajena' });
      await createGoal({ description: 'd1', goal: 'primera' });
      await createGoal({ description: 'd2', goal: 'segunda' });

      const res = await get('/api/goals');
      expect(res.status).toBe(200);
      expect(res.body.map((x: { goal: string }) => x.goal)).toEqual(['segunda', 'primera']);
      expect(JSON.stringify(res.body)).not.toContain('meta ajena');
    });

    it('GET /api/goals is an empty list for a user without goals', async () => {
      const res = await get('/api/goals');
      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });

    it('GET /api/goals/:goalId returns that goal to its owner (the route is reachable)', async () => {
      const created = await createGoal({ description: 'd', goal: 'mi meta' });
      const res = await get(`/api/goals/${created.body.id}`);
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(created.body.id);
      expect(res.body.goal).toBe('mi meta');
    });

    it('GET /api/goals/:goalId is a 404 for an unknown or malformed id', async () => {
      expect((await get('/api/goals/00000000-0000-0000-0000-000000000000')).status).toBe(404);
      expect((await get('/api/goals/no-es-un-uuid')).status).toBe(404);
    });

    it('GET /api/goals/usuario/:usuarioId (alias) lists the own goals and refuses another user', async () => {
      const other = await registerUser(app);
      await createGoal({ description: 'd', goal: 'mi meta' });

      const own = await get(`/api/goals/usuario/${user.id}`);
      expect(own.status).toBe(200);
      expect(own.body.map((x: { goal: string }) => x.goal)).toEqual(['mi meta']);

      expect((await get(`/api/goals/usuario/${other.id}`)).status).toBe(403);
    });

    it('GET /api/goals/:userId still lists the own goals, for clients released before F1.2', async () => {
      await createGoal({ description: 'd', goal: 'mi meta' });
      const res = await get(`/api/goals/${user.id}`);
      expect(res.status).toBe(200);
      expect(res.body.map((x: { goal: string }) => x.goal)).toEqual(['mi meta']);
    });

    it("GET /api/goals/:otherUserId is a plain 404, not the other user's goals", async () => {
      const other = await registerUser(app);
      await request(app).post('/api/goals').set(bearer(other.token)).send({ ...legacyFields, description: 'd', goal: 'meta ajena' });
      const res = await get(`/api/goals/${other.id}`);
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain('meta ajena');
    });
  });

  describe('updating a goal (F1.2)', () => {
    const put = (id: string, body: Record<string, unknown>) =>
      request(app).put(`/api/goals/${id}`).set(bearer(user.token)).send(body);

    it.each(['not_started', 'in_progress', 'completed'])('accepts the status %s', async status => {
      const created = await createGoal({ description: 'd', goal: 'g' });
      const res = await put(created.body.id, { status });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe(status);
    });

    it.each(['done', 'COMPLETED', '', 'in progress', 'DROP TABLE goals'])('rejects the status %j with 400 and changes nothing', async status => {
      const created = await createGoal({ description: 'd', goal: 'g' });
      const res = await put(created.body.id, { status, goal: 'cambiada' });
      expect(res.status).toBe(400);

      const after = await request(app).get(`/api/goals/${created.body.id}`).set(bearer(user.token));
      expect(after.body.status).toBe('not_started');
      expect(after.body.goal).toBe('g'); // the rest of a rejected request is not applied either
    });

    it.each([
      ['description', 123],
      ['goal', { a: 1 }],
      ['reality', ['x']],
      ['will', 5],
      ['options', 7],
      ['status', 5]
    ])('rejects a %s of the wrong type with 400', async (field, value) => {
      const created = await createGoal({ description: 'd', goal: 'g' });
      expect((await put(created.body.id, { [field]: value })).status).toBe(400);
    });

    it('still accepts options as a list or as a single text', async () => {
      const created = await createGoal({ description: 'd', goal: 'g' });
      expect((await put(created.body.id, { options: ['a', 'b'] })).body.options).toEqual(['a', 'b']);
      expect((await put(created.body.id, { options: 'solo una' })).body.options).toEqual(['solo una']);
    });

    it('ignores fields it does not own (id, usuarioId, timestamps) instead of applying them', async () => {
      const other = await registerUser(app);
      const created = await createGoal({ description: 'd', goal: 'g' });
      const res = await put(created.body.id, {
        id: '11111111-1111-4111-8111-111111111111',
        usuarioId: other.id,
        criadoEn: '2001-01-01T00:00:00.000Z',
        goal: 'g2'
      });
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(created.body.id);
      expect(res.body.usuarioId).toBe(user.id);
      expect(res.body.goal).toBe('g2');
      expect(res.body.criadoEn).not.toContain('2001');
    });
  });

  it('deletes a goal, and deleting it again is a 404', async () => {
    const created = await createGoal({ usuarioId: user.id, description: 'd', goal: 'g' });
    const first = await request(app).delete(`/api/goals/${created.body.id}`).set(bearer(user.token));
    const second = await request(app).delete(`/api/goals/${created.body.id}`).set(bearer(user.token));

    expect(first.status).toBe(200);
    expect(second.status).toBe(404);
  });
});
