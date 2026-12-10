import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, FakeProviderRouter } from '../helpers/testApp';
import { buildSafetyReply, resolveResources } from '@/services/crisis/safetyConfig';

describe('Optional country of a user (used to pick help resources)', () => {
  let app: Express;
  let provider: FakeProviderRouter;

  beforeAll(async () => {
    ({ app, provider } = await buildTestApp());
  });
  beforeEach(async () => {
    await resetDatabase();
    provider.calls = [];
  });
  afterAll(async () => {
    await closeTestApp();
  });

  const register = (extra: Record<string, unknown>) =>
    request(app)
      .post('/api/auth/register')
      .send({ nombre: 'Ana Prueba', email: `ana-${Date.now()}-${Math.random()}@test.local`, password: 'correct-horse-battery', edad: 30, ...extra });

  const storedCountry = async (userId: string) => (await AppDataSource.query('SELECT pais FROM usuarios WHERE id = $1', [userId]))[0].pais;

  describe('registration', () => {
    it('works without it, as before', async () => {
      const res = await register({});
      expect(res.status).toBe(201);
      expect(res.body.user.pais).toBeNull();
      expect(await storedCountry(res.body.user.id)).toBeNull();
    });

    it('stores a valid code in upper case', async () => {
      const res = await register({ pais: 'pe' });
      expect(res.status).toBe(201);
      expect(res.body.user.pais).toBe('PE');
      expect(await storedCountry(res.body.user.id)).toBe('PE');
    });

    it.each([[''], [null]])('treats %p as "not given"', async value => {
      const res = await register({ pais: value });
      expect(res.status).toBe(201);
      expect(await storedCountry(res.body.user.id)).toBeNull();
    });

    it.each([['PER'], ['P'], ['1A'], ['P E'], [12], [{}], [['PE']]])('rejects %p without creating the account', async value => {
      const res = await register({ pais: value });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Invalid field: pais');
      expect(await AppDataSource.query('SELECT count(*)::int AS n FROM usuarios')).toEqual([{ n: 0 }]);
    });

    it('keeps an unlisted but well-formed code (the help resources then use the international directory)', async () => {
      const res = await register({ pais: 'ar' });
      expect(res.status).toBe(201);
      expect(await storedCountry(res.body.user.id)).toBe('AR');
    });
  });

  describe('update through the profile route', () => {
    it('sets, changes and clears the country of the signed-in user, and returns it on the profile', async () => {
      const user = await registerUser(app);

      const set = await request(app).put('/api/auth/profile').set(bearer(user.token)).send({ pais: 'mx' });
      expect(set.status).toBe(200);
      expect(set.body.user.pais).toBe('MX');
      expect((await request(app).get(`/api/auth/profile/${user.id}`).set(bearer(user.token))).body.pais).toBe('MX');

      await request(app).put('/api/auth/profile').set(bearer(user.token)).send({ pais: 'CL' });
      expect(await storedCountry(user.id)).toBe('CL');

      const cleared = await request(app).put('/api/auth/profile').set(bearer(user.token)).send({ pais: '' });
      expect(cleared.status).toBe(200);
      expect(await storedCountry(user.id)).toBeNull();
    });

    it('leaves the country alone when the field is not sent', async () => {
      const user = await registerUser(app);
      await request(app).put('/api/auth/profile').set(bearer(user.token)).send({ pais: 'ES' });
      await request(app).put('/api/auth/profile').set(bearer(user.token)).send({ ocupacion: 'Ingeniera' });
      expect(await storedCountry(user.id)).toBe('ES');
    });

    it('refuses an invalid value and changes nothing else in the same request', async () => {
      const user = await registerUser(app);
      const res = await request(app).put('/api/auth/profile').set(bearer(user.token)).send({ pais: 'Peru', ocupacion: 'Cambiada' });
      expect(res.status).toBe(400);
      const [row] = await AppDataSource.query('SELECT pais, ocupacion FROM usuarios WHERE id = $1', [user.id]);
      expect(row).toEqual({ pais: null, ocupacion: null });
    });

    it('cannot change another user\'s country', async () => {
      const owner = await registerUser(app);
      const other = await registerUser(app);
      const res = await request(app).put('/api/auth/profile').set(bearer(other.token)).send({ userId: owner.id, pais: 'US' });
      expect(res.status).toBe(403);
      expect(await storedCountry(owner.id)).toBeNull();
    });

    it('requires a signed-in user', async () => {
      const res = await request(app).put('/api/auth/profile').send({ pais: 'US' });
      expect(res.status).toBe(401);
    });
  });

  describe('login', () => {
    it('returns the stored country with the user', async () => {
      const email = `login-${Date.now()}@test.local`;
      await request(app).post('/api/auth/register').send({ nombre: 'Luis Prueba', email, password: 'correct-horse-battery', edad: 30, pais: 'CL' });
      const res = await request(app).post('/api/auth/login').send({ email, password: 'correct-horse-battery' });
      expect(res.status).toBe(200);
      expect(res.body.user.pais).toBe('CL');
    });
  });

  describe('help resources in a safety reply', () => {
    it('use the country chosen at registration', async () => {
      const res = await register({ pais: 'cl' });
      const token: string = res.body.token;
      const userId: string = res.body.user.id;
      const session = await request(app).post('/api/sessions').set(bearer(token)).send({ usuarioId: userId });

      const reply = await request(app).post('/api/chat').set(bearer(token)).send({ sessionId: session.body.id, userId, message: 'quiero morir' });

      expect(reply.status).toBe(200);
      expect(reply.body.safety.resources.country).toBe('CL');
      expect(reply.body.content).toBe(buildSafetyReply('RISK', 'self_harm', 'es', resolveResources('CL', 'es')));
      expect(provider.calls).toHaveLength(0);
    });
  });
});
