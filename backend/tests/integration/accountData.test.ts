import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Express } from 'express';
import * as speakeasy from 'speakeasy';
import { AppDataSource } from '@/database/db';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, RegisteredUser } from '../helpers/testApp';

/**
 * Downloading and erasing one's own data. Everything runs against the real database.
 */
describe('GET /api/auth/export and DELETE /api/auth/account', () => {
  let app: Express;
  let user: RegisteredUser;
  let other: RegisteredUser;

  beforeAll(async () => {
    ({ app } = await buildTestApp());
  });
  afterAll(async () => {
    await closeTestApp();
  });
  beforeEach(async () => {
    await resetDatabase();
    user = await registerUser(app);
    other = await registerUser(app);
  });

  const count = async (table: string, where = 'TRUE', params: unknown[] = []): Promise<number> =>
    (await AppDataSource.query(`SELECT COUNT(*)::int AS n FROM "${table}" WHERE ${where}`, params))[0].n;

  /** A session with messages, a crisis alert, costs, an embedding, a goal with a milestone, a commitment and an event. */
  async function seedAccount(owner: RegisteredUser): Promise<{ sesionId: string; goalId: string }> {
    const sesionId = randomUUID();
    const goalId = randomUUID();
    const mensajeId = randomUUID();
    await AppDataSource.query('INSERT INTO goals (id, "usuarioId", description, goal, reality, options, will) VALUES ($1, $2, $3, $4, $5, $6, $7)', [goalId, owner.id, 'Cambiar de trabajo', 'Un trabajo con sentido', 'Hoy me aburro', 'buscar,estudiar', 'Esta semana']);
    await AppDataSource.query('INSERT INTO sesiones (id, "usuarioId", status, "goalId") VALUES ($1, $2, $3, $4)', [sesionId, owner.id, 'CLOSED', goalId]);
    await AppDataSource.query(`INSERT INTO mensajes (id, "sesionId", rol, contenido) VALUES ($1, $3, 'usuario', 'quiero cambiar de trabajo'), ($2, $3, 'coach', 'cuéntame más')`, [mensajeId, randomUUID(), sesionId]);
    await AppDataSource.query(`INSERT INTO incrustaciones (id, "mensajeId", vector, modelo) VALUES ($1, $2, $3::vector, 'test')`, [randomUUID(), mensajeId, `[${new Array(1536).fill(0.01).join(',')}]`]);
    await AppDataSource.query(`INSERT INTO alertas_crisis (id, "sesionId", "usuarioId", "nivelRiesgo", indicador) VALUES ($1, $2, $3, 'alto', 'classifier:self_harm')`, [randomUUID(), sesionId, owner.id]);
    await AppDataSource.query(
      `INSERT INTO costes_por_proveedor (id, "sesionId", proveedor, "costeTotalUSD", "tokensEntrada", "tokensSalida", modelo) VALUES ($1, $2, 'openai', 0.0004, 4000, 40, 'gpt-6-luna')`,
      [randomUUID(), sesionId]
    );
    return { sesionId, goalId };
  }

  describe('export', () => {
    it('needs a session', async () => {
      expect((await request(app).get('/api/auth/export')).status).toBe(401);
    });

    it('returns the caller\'s own data as a download, without credentials, and nobody else\'s', async () => {
      await seedAccount(user);
      await seedAccount(other);

      const res = await request(app).get('/api/auth/export').set(bearer(user.token));

      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="growagentai-datos-\d{4}-\d{2}-\d{2}\.json"$/);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.format).toBe('growagentai-export-1');
      expect(res.body.profile.email).toBe(user.email);
      expect(res.body.profile).not.toHaveProperty('passwordHash');
      expect(res.body.profile).not.toHaveProperty('twoFactorSecret');
      expect(res.body.sessions).toHaveLength(1);
      expect(res.body.messages.map((m: { contenido: string }) => m.contenido)).toEqual(['quiero cambiar de trabajo', 'cuéntame más']);
      expect(res.body.crisisAlerts).toHaveLength(1);
      expect(res.body.goals).toHaveLength(1);
      // Nothing of the other account is in the file.
      expect(JSON.stringify(res.body)).not.toContain(other.email);
      expect(JSON.stringify(res.body)).not.toContain(other.id);
    });

    it('allows one download per minute', async () => {
      expect((await request(app).get('/api/auth/export').set(bearer(user.token))).status).toBe(200);
      expect((await request(app).get('/api/auth/export').set(bearer(user.token))).status).toBe(429);
    });
  });

  describe('delete account', () => {
    it('needs a session', async () => {
      expect((await request(app).delete('/api/auth/account').send({ currentPassword: user.password })).status).toBe(401);
    });

    it('asks for the password and refuses a wrong one, leaving everything in place', async () => {
      await seedAccount(user);

      const missing = await request(app).delete('/api/auth/account').set(bearer(user.token)).send({});
      expect(missing.status).toBe(400);
      expect(missing.body.code).toBe('REAUTH_REQUIRED');

      const wrong = await request(app).delete('/api/auth/account').set(bearer(user.token)).send({ currentPassword: 'not-the-password' });
      expect(wrong.status).toBe(401);
      expect(wrong.body.code).toBe('INVALID_PASSWORD');

      expect(await count('usuarios', 'id = $1', [user.id])).toBe(1);
      expect(await count('mensajes')).toBe(2);
    });

    it('erases the account and all that hangs from it, keeps other accounts and the cost rows', async () => {
      await seedAccount(user);
      await seedAccount(other);
      await AppDataSource.query(`INSERT INTO analytics_events (id, "usuarioId", name) VALUES ($1, $2, 'session_started')`, [randomUUID(), user.id]);

      const res = await request(app).delete('/api/auth/account').set(bearer(user.token)).send({ currentPassword: user.password });

      expect(res.status).toBe(200);
      expect(await count('usuarios', 'id = $1', [user.id])).toBe(0);
      expect(await count('sesiones', '"usuarioId" = $1', [user.id])).toBe(0);
      expect(await count('goals', '"usuarioId" = $1', [user.id])).toBe(0);
      expect(await count('alertas_crisis', '"usuarioId" = $1', [user.id])).toBe(0);
      expect(await count('analytics_events', '"usuarioId" = $1', [user.id])).toBe(0);
      // Only the other account's rows are left (2 messages, 1 embedding, 1 alert).
      expect(await count('mensajes')).toBe(2);
      expect(await count('incrustaciones')).toBe(1);
      expect(await count('alertas_crisis')).toBe(1);
      expect(await count('usuarios', 'id = $1', [other.id])).toBe(1);
      // The accounting rows stay; the one of the erased session lost its link.
      expect(await count('costes_por_proveedor')).toBe(2);
      expect(await count('costes_por_proveedor', '"sesionId" IS NULL')).toBe(1);
    });

    it('the token stops working after the account is gone', async () => {
      await request(app).delete('/api/auth/account').set(bearer(user.token)).send({ currentPassword: user.password }).expect(200);
      const login = await request(app).post('/api/auth/login').send({ email: user.email, password: user.password });
      expect(login.status).toBe(401);
    });

    it('with 2FA on, also asks for a valid code', async () => {
      const setup = await request(app).post('/api/auth/enable-2fa').set(bearer(user.token)).send({});
      const secret: string = setup.body.secret;
      const code = () => speakeasy.totp({ secret, encoding: 'base32' });
      await request(app).post('/api/auth/verify-2fa').set(bearer(user.token)).send({ code: code(), setupMode: true }).expect(200);

      const noCode = await request(app).delete('/api/auth/account').set(bearer(user.token)).send({ currentPassword: user.password });
      expect(noCode.status).toBe(400);
      const badCode = await request(app).delete('/api/auth/account').set(bearer(user.token)).send({ currentPassword: user.password, code: '000000' });
      expect(badCode.status).toBe(401);
      expect(badCode.body.code).toBe('INVALID_2FA_CODE');
      expect(await count('usuarios', 'id = $1', [user.id])).toBe(1);

      const ok = await request(app).delete('/api/auth/account').set(bearer(user.token)).send({ currentPassword: user.password, code: code() });
      expect(ok.status).toBe(200);
      expect(await count('usuarios', 'id = $1', [user.id])).toBe(0);
    });
  });
});
