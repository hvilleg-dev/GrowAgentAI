import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { hashLegacyPasswords } from '@/services/legacyPasswordMigration';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, RegisteredUser } from '../helpers/testApp';

const storedPassword = async (userId: string): Promise<string> =>
  (await AppDataSource.query('SELECT "passwordHash" AS value FROM usuarios WHERE id = $1', [userId]))[0].value;

/** Simulates an account created before hashing existed: the password stored as plain text. */
const makeLegacy = (userId: string, plain: string) =>
  AppDataSource.query('UPDATE usuarios SET "passwordHash" = $1 WHERE id = $2', [plain, userId]);

describe('Account security', () => {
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

  const login = (email: string, password: string, ip?: string) => {
    const req = request(app).post('/api/auth/login');
    if (ip) req.set('X-Forwarded-For', ip);
    return req.send({ email, password });
  };

  describe('password storage', () => {
    it('stores a salted hash, never the password', async () => {
      const stored = await storedPassword(user.id);
      expect(stored).toMatch(/^scrypt\$\d+\$\d+\$\d+\$/);
      expect(stored).not.toContain(user.password);
    });

    it('gives two users with the same password different hashes', async () => {
      const other = await registerUser(app, { password: user.password });
      expect(await storedPassword(other.id)).not.toBe(await storedPassword(user.id));
    });

    it('rejects absurdly long passwords instead of hashing them', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ nombre: 'Long', email: 'long@test.local', password: 'x'.repeat(5000), edad: 30 });
      expect(res.status).toBe(400);
    });
  });

  describe('accounts created before hashing (plain text)', () => {
    it('can still log in, and the row is upgraded to a hash', async () => {
      await makeLegacy(user.id, 'legacy-plain-pass');
      expect(await storedPassword(user.id)).toBe('legacy-plain-pass');

      const res = await login(user.email, 'legacy-plain-pass');
      expect(res.status).toBe(200);

      const stored = await storedPassword(user.id);
      expect(stored).toMatch(/^scrypt\$/);
      expect(stored).not.toContain('legacy-plain-pass');
      expect((await login(user.email, 'legacy-plain-pass')).status).toBe(200);
    });

    it('a wrong password is refused and leaves the row untouched', async () => {
      await makeLegacy(user.id, 'legacy-plain-pass');
      expect((await login(user.email, 'wrong')).status).toBe(401);
      expect(await storedPassword(user.id)).toBe('legacy-plain-pass');
    });
  });

  describe('legacy password migration script', () => {
    const query = (sql: string, params?: unknown[]) => AppDataSource.query(sql, params);

    it('dry run reports counts and writes nothing', async () => {
      await makeLegacy(user.id, 'legacy-plain-pass');
      const result = await hashLegacyPasswords(query, { apply: false });

      expect(result).toEqual({ totalUsers: 1, legacyUsers: 1, migrated: 0 });
      expect(await storedPassword(user.id)).toBe('legacy-plain-pass');
    });

    it('apply hashes only legacy rows, keeps every password working, and is idempotent', async () => {
      const legacyUser = user;
      const modernUser = await registerUser(app);
      await makeLegacy(legacyUser.id, 'legacy-plain-pass');
      const modernBefore = await storedPassword(modernUser.id);

      const first = await hashLegacyPasswords(query, { apply: true });
      expect(first).toEqual({ totalUsers: 2, legacyUsers: 1, migrated: 1 });

      expect(await storedPassword(legacyUser.id)).toMatch(/^scrypt\$/);
      expect(await storedPassword(modernUser.id)).toBe(modernBefore);
      expect((await login(legacyUser.email, 'legacy-plain-pass')).status).toBe(200);
      expect((await login(modernUser.email, modernUser.password)).status).toBe(200);

      const second = await hashLegacyPasswords(query, { apply: true });
      expect(second).toEqual({ totalUsers: 2, legacyUsers: 0, migrated: 0 });
    });
  });

  describe('change password', () => {
    const change = (token: string, body: Record<string, unknown>) =>
      request(app).post('/api/auth/change-password').set(bearer(token)).send(body);

    it('changes the password; the old one stops working', async () => {
      const res = await change(user.token, { currentPassword: user.password, newPassword: 'brand-new-secret' });
      expect(res.status).toBe(200);

      expect((await login(user.email, user.password)).status).toBe(401);
      expect((await login(user.email, 'brand-new-secret')).status).toBe(200);
      expect(await storedPassword(user.id)).toMatch(/^scrypt\$/);
    });

    it('requires the current password', async () => {
      const res = await change(user.token, { currentPassword: 'not-it', newPassword: 'brand-new-secret' });
      expect(res.status).toBe(401);
      expect((await login(user.email, user.password)).status).toBe(200);
    });

    it('requires a session', async () => {
      const res = await request(app)
        .post('/api/auth/change-password')
        .send({ userId: user.id, currentPassword: user.password, newPassword: 'brand-new-secret' });
      expect(res.status).toBe(401);
    });

    it("cannot be pointed at another user's account", async () => {
      const victim = await registerUser(app);
      const res = await change(user.token, { userId: victim.id, currentPassword: victim.password, newPassword: 'taken-over' });
      expect(res.status).toBe(403);
      expect((await login(victim.email, victim.password)).status).toBe(200);
    });

    it('allows only 5 wrong current passwords per window', async () => {
      for (let i = 0; i < 5; i++) {
        expect((await change(user.token, { currentPassword: 'nope', newPassword: 'brand-new-secret' })).status).toBe(401);
      }
      const blocked = await change(user.token, { currentPassword: user.password, newPassword: 'brand-new-secret' });
      expect(blocked.status).toBe(429);
    });
  });

  describe('profile and preferences belong to their owner', () => {
    it('require a session', async () => {
      const calls = [
        request(app).put('/api/auth/language').send({ userId: user.id, language: 'en' }),
        request(app).put('/api/auth/theme').send({ userId: user.id, theme: 'dark' }),
        request(app).put('/api/auth/profile').send({ userId: user.id, edad: 30 }),
        request(app).get(`/api/auth/profile/${user.id}`),
        request(app).get(`/api/auth/profile-status/${user.id}`)
      ];
      for (const res of await Promise.all(calls)) {
        expect(res.status).toBe(401);
      }
    });

    it('update the authenticated user, with or without the legacy userId in the body', async () => {
      expect((await request(app).put('/api/auth/language').set(bearer(user.token)).send({ language: 'en' })).status).toBe(200);
      expect((await request(app).put('/api/auth/theme').set(bearer(user.token)).send({ userId: user.id, theme: 'dark' })).status).toBe(200);

      const profile = await request(app).get(`/api/auth/profile/${user.id}`).set(bearer(user.token));
      expect(profile.body).toMatchObject({ language: 'en', theme: 'dark' });
    });

    it("refuse to modify another user's data", async () => {
      const victim = await registerUser(app);
      const asAttacker = (verb: 'put', path: string, body: object) => (request(app) as any)[verb](path).set(bearer(user.token)).send(body);

      expect((await asAttacker('put', '/api/auth/language', { userId: victim.id, language: 'en' })).status).toBe(403);
      expect((await asAttacker('put', '/api/auth/theme', { userId: victim.id, theme: 'dark' })).status).toBe(403);
      expect((await asAttacker('put', '/api/auth/profile', { userId: victim.id, edad: 99 })).status).toBe(403);

      const [row] = await AppDataSource.query('SELECT idioma, tema, edad FROM usuarios WHERE id = $1', [victim.id]);
      expect(row.idioma).toBe('es');
      expect(row.edad).toBe(30); // the age it registered with, not the 99 the attacker sent
    });

    it("answer 404 for someone else's profile, as if it did not exist", async () => {
      const victim = await registerUser(app);
      const profile = await request(app).get(`/api/auth/profile/${victim.id}`).set(bearer(user.token));
      const status = await request(app).get(`/api/auth/profile-status/${victim.id}`).set(bearer(user.token));
      expect(profile.status).toBe(404);
      expect(status.status).toBe(404);
      expect(JSON.stringify(profile.body)).not.toContain(victim.email);
    });

    it('validate the values they store', async () => {
      expect((await request(app).put('/api/auth/language').set(bearer(user.token)).send({ language: 'english' })).status).toBe(400);
      expect((await request(app).put('/api/auth/theme').set(bearer(user.token)).send({ theme: 'x'.repeat(50) })).status).toBe(400);
    });
  });

  describe('login attempt limits', () => {
    it('blocks the 11th failed attempt for the same IP and account, with Retry-After', async () => {
      for (let i = 0; i < 10; i++) {
        expect((await login(user.email, 'wrong', '203.0.113.10')).status).toBe(401);
      }
      const blocked = await login(user.email, user.password, '203.0.113.10');
      expect(blocked.status).toBe(429);
      expect(blocked.body.code).toBe('RATE_LIMIT_ERROR');
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('does not let an attacker lock the real owner out from a different address', async () => {
      for (let i = 0; i < 12; i++) {
        await login(user.email, 'wrong', '203.0.113.66');
      }
      const owner = await login(user.email, user.password, '198.51.100.7');
      expect(owner.status).toBe(200);
    });

    it('successful logins do not consume the budget', async () => {
      for (let i = 0; i < 15; i++) {
        expect((await login(user.email, user.password, '203.0.113.20')).status).toBe(200);
      }
    });

    it('limits registrations per IP', async () => {
      const register = (i: number) =>
        request(app)
          .post('/api/auth/register')
          .set('X-Forwarded-For', '203.0.113.30')
          .send({ nombre: `Bulk ${i}`, email: `bulk${i}@test.local`, password: 'bulk-password', edad: 30 });

      for (let i = 0; i < 20; i++) {
        expect((await register(i)).status).toBe(201);
      }
      expect((await register(20)).status).toBe(429);
    }, 60000);
  });
});
