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

  it('deletes a goal, and deleting it again is a 404', async () => {
    const created = await createGoal({ usuarioId: user.id, description: 'd', goal: 'g' });
    const first = await request(app).delete(`/api/goals/${created.body.id}`).set(bearer(user.token));
    const second = await request(app).delete(`/api/goals/${created.body.id}`).set(bearer(user.token));

    expect(first.status).toBe(200);
    expect(second.status).toBe(404);
  });
});
