import request from 'supertest';
import jwt from 'jsonwebtoken';
import * as speakeasy from 'speakeasy';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, RegisteredUser } from '../helpers/testApp';

const totp = (secret: string) => speakeasy.totp({ secret, encoding: 'base32' });

describe('Two-factor authentication (TOTP)', () => {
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

  const enable = (token = user.token) => request(app).post('/api/auth/enable-2fa').set(bearer(token)).send({});
  const verifySetup = (code: string, token = user.token) =>
    request(app).post('/api/auth/verify-2fa').set(bearer(token)).send({ code, setupMode: true });
  const login = () => request(app).post('/api/auth/login').send({ email: user.email, password: user.password });
  const verifyLogin = (body: Record<string, unknown>) => request(app).post('/api/auth/verify-2fa').send(body);
  const twoFactorEnabled = async () =>
    (await AppDataSource.query('SELECT "twoFactorEnabled" AS enabled FROM usuarios WHERE id = $1', [user.id]))[0].enabled;

  /** Enables 2FA for `user` and returns its TOTP secret. */
  const setUpTwoFactor = async (): Promise<string> => {
    const { body } = await enable();
    await verifySetup(totp(body.secret));
    return body.secret;
  };

  describe('setup', () => {
    it('generates a secret and QR code but does not enable 2FA yet', async () => {
      const res = await enable();

      expect(res.status).toBe(200);
      expect(res.body.secret).toMatch(/^[A-Z2-7]+$/);
      expect(res.body.qrCode).toMatch(/^data:image\/png;base64,/);
      expect(await twoFactorEnabled()).toBe(false);
    });

    it('enables 2FA only after a valid code is verified in setup mode', async () => {
      const { body } = await enable();

      const bad = await verifySetup('000000');
      expect(bad.status).toBe(401);
      expect(await twoFactorEnabled()).toBe(false);

      const good = await verifySetup(totp(body.secret));
      expect(good.status).toBe(200);
      expect(good.body.token).toEqual(expect.any(String));
      expect(await twoFactorEnabled()).toBe(true);
    });

    it('refuses to replace the secret of an account that already uses 2FA', async () => {
      await setUpTwoFactor();
      const res = await enable();
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('TWO_FACTOR_ALREADY_ENABLED');
    });

    it('after disabling, login returns the session token directly again', async () => {
      await setUpTwoFactor();

      const disabled = await request(app).post('/api/auth/disable-2fa').set(bearer(user.token)).send({});
      expect(disabled.status).toBe(200);
      expect(await twoFactorEnabled()).toBe(false);

      const res = await login();
      expect(res.body.requires2FA).toBe(false);
      expect(res.body.token).toEqual(expect.any(String));
    });
  });

  describe('login with 2FA enabled', () => {
    it('withholds the session token until the second factor is verified', async () => {
      const secret = await setUpTwoFactor();

      const res = await login();
      expect(res.status).toBe(200);
      expect(res.body.requires2FA).toBe(true);
      expect(res.body.tempToken).toEqual(expect.any(String));
      expect(res.body.token).toBeUndefined();

      const done = await verifyLogin({ tempToken: res.body.tempToken, code: totp(secret) });
      expect(done.status).toBe(200);
      expect(done.body.token).toEqual(expect.any(String));
      expect(done.body.user.id).toBe(user.id);
    });

    it('the temporary token is NOT a session: protected routes reject it', async () => {
      await setUpTwoFactor();
      const { body } = await login();

      const profile = await request(app).get(`/api/auth/profile/${user.id}`).set(bearer(body.tempToken));
      const sessions = await request(app).get(`/api/sessions/usuario/${user.id}`).set(bearer(body.tempToken));
      expect(profile.status).toBe(401);
      expect(sessions.status).toBe(401);
      expect(profile.body.code).toBe('INVALID_TOKEN');
    });

    it('a session token cannot be used as the two-factor token', async () => {
      const secret = await setUpTwoFactor();
      const res = await verifyLogin({ tempToken: user.token, code: totp(secret) });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_TOKEN');
    });

    it('requires the temporary token: a user id and a valid code are not enough', async () => {
      const secret = await setUpTwoFactor();
      const res = await verifyLogin({ userId: user.id, code: totp(secret) });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('TWO_FACTOR_TOKEN_REQUIRED');
    });

    it('rejects an expired temporary token', async () => {
      const secret = await setUpTwoFactor();
      const expired = jwt.sign({ userId: user.id, email: user.email, purpose: '2fa' }, process.env.JWT_SECRET as string, { expiresIn: -5 });
      const res = await verifyLogin({ tempToken: expired, code: totp(secret) });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('TOKEN_EXPIRED');
    });

    it('rejects a wrong or malformed code', async () => {
      await setUpTwoFactor();
      const { body } = await login();

      expect((await verifyLogin({ tempToken: body.tempToken, code: '000000' })).status).toBe(401);
      expect((await verifyLogin({ tempToken: body.tempToken, code: '123abc' })).status).toBe(401);
      expect((await verifyLogin({ tempToken: body.tempToken })).status).toBe(400);
    });

    it('a userId in the body cannot redirect the verification to another account', async () => {
      const secret = await setUpTwoFactor();
      const other = await registerUser(app);
      const { body } = await login();

      const res = await verifyLogin({ tempToken: body.tempToken, userId: other.id, code: totp(secret) });
      expect(res.status).toBe(403);
    });

    it('locks verification attempts after 10 wrong codes', async () => {
      await setUpTwoFactor();
      const { body } = await login();

      for (let i = 0; i < 10; i++) {
        expect((await verifyLogin({ tempToken: body.tempToken, code: '000000' })).status).toBe(401);
      }
      const blocked = await verifyLogin({ tempToken: body.tempToken, code: '000000' });
      expect(blocked.status).toBe(429);
      expect(blocked.headers['retry-after']).toBeDefined();
    });
  });

  describe('only the account owner can touch 2FA', () => {
    it('setup, verification and disabling all require a session', async () => {
      expect((await request(app).post('/api/auth/enable-2fa').send({ userId: user.id })).status).toBe(401);
      expect((await request(app).post('/api/auth/disable-2fa').send({ userId: user.id })).status).toBe(401);
      expect((await request(app).post('/api/auth/verify-2fa').send({ userId: user.id, code: '123456', setupMode: true })).status).toBe(401);
    });

    it("a different user's id in the body is refused and the real secret is untouched", async () => {
      const victim = await registerUser(app);
      const attacker = user;

      const enableAsVictim = await request(app)
        .post('/api/auth/enable-2fa')
        .set(bearer(attacker.token))
        .send({ userId: victim.id });
      expect(enableAsVictim.status).toBe(403);

      const [{ secret }] = await AppDataSource.query('SELECT "twoFactorSecret" AS secret FROM usuarios WHERE id = $1', [victim.id]);
      expect(secret).toBeNull();
    });

    it('does not let someone with only a user id obtain a token for that account', async () => {
      const victim = await registerUser(app);
      const noToken = await request(app).post('/api/auth/enable-2fa').send({ userId: victim.id });
      expect(noToken.status).toBe(401);
      expect(noToken.body.secret).toBeUndefined();

      const [{ secret }] = await AppDataSource.query('SELECT "twoFactorSecret" AS secret FROM usuarios WHERE id = $1', [victim.id]);
      expect(secret).toBeNull();
    });
  });
});
