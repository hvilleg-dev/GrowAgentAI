import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer } from '../helpers/testApp';

describe('Minimum age and parental authorization', () => {
  let app: Express;

  beforeAll(async () => {
    ({ app } = await buildTestApp());
  });
  afterAll(async () => {
    await closeTestApp();
  });
  beforeEach(async () => {
    await resetDatabase();
  });

  let counter = 0;
  const register = (extra: Record<string, unknown>) => {
    counter += 1;
    return request(app)
      .post('/api/auth/register')
      .send({ nombre: 'Persona Prueba', email: `persona${counter}-${Date.now()}@test.local`, password: 'correct-horse-battery', ...extra });
  };
  const userRows = async () => (await AppDataSource.query('SELECT edad, "consentimientoParentalEn" AS consent FROM usuarios')) as Array<{ edad: number | null; consent: Date | null }>;

  describe('registration', () => {
    it('requires the age', async () => {
      const res = await register({});
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('AGE_INVALID');
      expect(await userRows()).toHaveLength(0);
    });

    it.each([['abc'], [25.5], [-3], [121], ['']])('rejects the age %p as invalid', async edad => {
      const res = await register({ edad });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('AGE_INVALID');
      expect(await userRows()).toHaveLength(0);
    });

    it.each([[15], [13], ['15'], [0]])('does not create the account under 16 (%p), even with the authorization', async edad => {
      const res = await register({ edad, parentalConsent: true });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('AGE_BELOW_MINIMUM');
      expect(res.body.token).toBeUndefined();
      expect(await userRows()).toHaveLength(0);
    });

    it.each([[16], [17], ['17']])('at %p it needs the parents\' authorization', async edad => {
      for (const parentalConsent of [undefined, false, 'true', 1]) {
        const res = await register({ edad, parentalConsent });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('PARENTAL_CONSENT_REQUIRED');
      }
      expect(await userRows()).toHaveLength(0);
    });

    it('at 16 or 17 with the authorization it creates the account and records when it was stated', async () => {
      const before = Date.now();
      const res = await register({ edad: 17, parentalConsent: true });

      expect(res.status).toBe(201);
      expect(res.body.user.edad).toBe(17);
      const [row] = await userRows();
      expect(row.edad).toBe(17);
      expect(new Date(row.consent as Date).getTime()).toBeGreaterThanOrEqual(before - 60_000);
      expect(JSON.stringify(res.body)).not.toContain('consentimientoParental');
    });

    it('at 18 or over it needs no authorization and records none', async () => {
      for (const edad of [18, 30, 65]) {
        const res = await register({ edad });
        expect(res.status).toBe(201);
      }
      expect((await userRows()).every(row => row.consent === null)).toBe(true);
    });

    it('is checked before the email, so an underage attempt cannot be used to probe which emails exist', async () => {
      await registerUser(app, { email: 'exists@test.local' });
      const res = await request(app)
        .post('/api/auth/register')
        .send({ nombre: 'X', email: 'exists@test.local', password: 'correct-horse-battery', edad: 12 });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('AGE_BELOW_MINIMUM');
    });
  });

  describe('profile', () => {
    const put = (token: string, body: Record<string, unknown>) => request(app).put('/api/auth/profile').set(bearer(token)).send(body);
    const stored = async (id: string) => (await AppDataSource.query('SELECT edad, "consentimientoParentalEn" AS consent FROM usuarios WHERE id = $1', [id]))[0];

    it('does not let the age be lowered under 16, and keeps the stored one', async () => {
      const user = await registerUser(app, { edad: 30 });
      const res = await put(user.token, { userId: user.id, edad: 12, parentalConsent: true });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('AGE_BELOW_MINIMUM');
      expect((await stored(user.id)).edad).toBe(30);
    });

    it('rejects a malformed age instead of storing it', async () => {
      const user = await registerUser(app);
      for (const edad of ['abc', 25.5, -4, 500]) {
        const res = await put(user.token, { userId: user.id, edad });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('AGE_INVALID');
      }
      expect((await stored(user.id)).edad).toBe(30);
    });

    it('changing from an adult age to 16 or 17 needs the authorization, and records it', async () => {
      const user = await registerUser(app, { edad: 30 });

      const without = await put(user.token, { userId: user.id, edad: 17 });
      expect(without.status).toBe(400);
      expect(without.body.code).toBe('PARENTAL_CONSENT_REQUIRED');
      expect((await stored(user.id)).edad).toBe(30);

      const withIt = await put(user.token, { userId: user.id, edad: 17, parentalConsent: true });
      expect(withIt.status).toBe(200);
      const row = await stored(user.id);
      expect(row.edad).toBe(17);
      expect(row.consent).not.toBeNull();
    });

    it('does not ask again, nor change the record, when the age is the same', async () => {
      const user = await registerUser(app, { edad: 17 }).catch(() => null);
      expect(user).toBeNull(); // registerUser (an adult by default) cannot create a 17-year-old without the authorization
      const res = await register({ edad: 17, parentalConsent: true });
      const id = res.body.user.id as string;
      const before = (await stored(id)).consent;

      const same = await put(res.body.token, { userId: id, edad: 17, genero: 'otro' });
      expect(same.status).toBe(200);
      expect((await stored(id)).consent).toEqual(before);
    });

    it('lets accounts created before the rule keep working: same age, even under 16, or no age at all', async () => {
      const user = await registerUser(app);
      await AppDataSource.query('UPDATE usuarios SET edad = 13 WHERE id = $1', [user.id]);

      const sameAge = await put(user.token, { userId: user.id, edad: 13, genero: 'otro' });
      expect(sameAge.status).toBe(200);
      const noAge = await put(user.token, { userId: user.id, genero: 'otro' });
      expect(noAge.status).toBe(200);
      expect((await stored(user.id)).edad).toBe(13);
    });
  });
});
