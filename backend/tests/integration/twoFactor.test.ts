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
  const disable = (body: Record<string, unknown>, token = user.token) =>
    request(app).post('/api/auth/disable-2fa').set(bearer(token)).send(body);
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

      const secret = (await AppDataSource.query('SELECT "twoFactorSecret" AS secret FROM usuarios WHERE id = $1', [user.id]))[0].secret;
      const disabled = await disable({ currentPassword: user.password, code: totp(secret) });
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

  describe('single-use login token', () => {
    const storedTokenIds = async (): Promise<string[]> =>
      (await AppDataSource.query('SELECT jti FROM consumed_two_factor_tokens ORDER BY "consumedAt"')).map((row: { jti: string }) => row.jti);

    it('each login gets a token with its own unique id', async () => {
      await setUpTwoFactor();
      const first = jwt.decode((await login()).body.tempToken) as { jti: string };
      const second = jwt.decode((await login()).body.tempToken) as { jti: string };
      expect(first.jti).toMatch(/^[0-9a-f-]{36}$/);
      expect(second.jti).not.toBe(first.jti);
    });

    it('cannot be replayed after a successful verification, even with a valid code', async () => {
      const secret = await setUpTwoFactor();
      const { body } = await login();

      const first = await verifyLogin({ tempToken: body.tempToken, code: totp(secret) });
      expect(first.status).toBe(200);
      expect(first.body.token).toEqual(expect.any(String));

      const replay = await verifyLogin({ tempToken: body.tempToken, code: totp(secret) });
      expect(replay.status).toBe(401);
      expect(replay.body.code).toBe('TWO_FACTOR_TOKEN_USED');
      expect(replay.body.token).toBeUndefined();
    });

    it('is refused as a bearer header after it has been used, too', async () => {
      const secret = await setUpTwoFactor();
      const { body } = await login();
      await verifyLogin({ tempToken: body.tempToken, code: totp(secret) });

      const replay = await request(app).post('/api/auth/verify-2fa').set(bearer(body.tempToken)).send({ code: totp(secret) });
      expect(replay.status).toBe(401);
      expect(replay.body.code).toBe('TWO_FACTOR_TOKEN_USED');
    });

    it('a wrong code does not use the token up: the user can retry with the right one', async () => {
      const secret = await setUpTwoFactor();
      const { body } = await login();

      expect((await verifyLogin({ tempToken: body.tempToken, code: '000000' })).status).toBe(401);
      expect(await storedTokenIds()).toEqual([]);

      const retry = await verifyLogin({ tempToken: body.tempToken, code: totp(secret) });
      expect(retry.status).toBe(200);
      expect(await storedTokenIds()).toHaveLength(1);
    });

    it('two simultaneous requests with the same token and a valid code: exactly one succeeds', async () => {
      const secret = await setUpTwoFactor();
      const { body } = await login();
      const code = totp(secret);

      const results = await Promise.all([
        verifyLogin({ tempToken: body.tempToken, code }),
        verifyLogin({ tempToken: body.tempToken, code }),
        verifyLogin({ tempToken: body.tempToken, code })
      ]);

      expect(results.filter(res => res.status === 200)).toHaveLength(1);
      expect(results.filter(res => res.status === 401 && res.body.code === 'TWO_FACTOR_TOKEN_USED')).toHaveLength(2);
      expect(await storedTokenIds()).toHaveLength(1);
    });

    it('using one token does not affect the next login', async () => {
      const secret = await setUpTwoFactor();
      const first = await login();
      await verifyLogin({ tempToken: first.body.tempToken, code: totp(secret) });

      const second = await login();
      const done = await verifyLogin({ tempToken: second.body.tempToken, code: totp(secret) });
      expect(done.status).toBe(200);
      expect(await storedTokenIds()).toHaveLength(2);
    });

    it('rejects a signed 2FA token that carries no unique id', async () => {
      const secret = await setUpTwoFactor();
      const noId = jwt.sign({ userId: user.id, email: user.email, purpose: '2fa' }, process.env.JWT_SECRET as string, { expiresIn: '5m' });

      const res = await verifyLogin({ tempToken: noId, code: totp(secret) });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_TOKEN');
      expect(res.body.token).toBeUndefined();
    });

    it('does not record a token during setup (which uses the session token)', async () => {
      await setUpTwoFactor();
      expect(await storedTokenIds()).toEqual([]);
    });

    it('failed attempts stay rate-limited even when a fresh token is requested each time', async () => {
      await setUpTwoFactor();

      for (let i = 0; i < 10; i++) {
        const { body } = await login();
        expect((await verifyLogin({ tempToken: body.tempToken, code: '000000' })).status).toBe(401);
      }
      const { body } = await login();
      const blocked = await verifyLogin({ tempToken: body.tempToken, code: '000000' });
      expect(blocked.status).toBe(429);
    });

    it('removes records of expired tokens when another token is used, and keeps current ones', async () => {
      const secret = await setUpTwoFactor();
      await AppDataSource.query(
        `INSERT INTO consumed_two_factor_tokens (jti, "expiresAt") VALUES
           ('00000000-0000-4000-8000-000000000001', NOW() - INTERVAL '1 hour'),
           ('00000000-0000-4000-8000-000000000002', NOW() + INTERVAL '1 hour')`
      );

      const { body } = await login();
      expect((await verifyLogin({ tempToken: body.tempToken, code: totp(secret) })).status).toBe(200);

      const remaining = await storedTokenIds();
      expect(remaining).not.toContain('00000000-0000-4000-8000-000000000001');
      expect(remaining).toContain('00000000-0000-4000-8000-000000000002');
      expect(remaining).toHaveLength(2);
    });
  });

  describe('disabling 2FA requires re-authentication', () => {
    it('with the current password and a valid code it disables 2FA and clears the secret', async () => {
      const secret = await setUpTwoFactor();

      const res = await disable({ currentPassword: user.password, code: totp(secret) });
      expect(res.status).toBe(200);
      expect(await twoFactorEnabled()).toBe(false);
      const [{ stored }] = await AppDataSource.query('SELECT "twoFactorSecret" AS stored FROM usuarios WHERE id = $1', [user.id]);
      expect(stored).toBeNull();
    });

    it('a session token alone is not enough', async () => {
      await setUpTwoFactor();

      const res = await disable({});
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('REAUTH_REQUIRED');
      expect(await twoFactorEnabled()).toBe(true);
    });

    it('the password without a code, or the code without the password, is not enough', async () => {
      const secret = await setUpTwoFactor();

      const passwordOnly = await disable({ currentPassword: user.password });
      const codeOnly = await disable({ code: totp(secret) });
      expect(passwordOnly.status).toBe(400);
      expect(codeOnly.status).toBe(400);
      expect(await twoFactorEnabled()).toBe(true);
    });

    it('a wrong password is refused even with a valid code', async () => {
      const secret = await setUpTwoFactor();

      const res = await disable({ currentPassword: 'not-the-password', code: totp(secret) });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_PASSWORD');
      expect(await twoFactorEnabled()).toBe(true);
    });

    it('a wrong code is refused even with the right password', async () => {
      await setUpTwoFactor();

      const res = await disable({ currentPassword: user.password, code: '000000' });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_2FA_CODE');
      expect(await twoFactorEnabled()).toBe(true);
    });

    it('rejects values that are not strings', async () => {
      const secret = await setUpTwoFactor();

      expect((await disable({ currentPassword: { $ne: '' }, code: totp(secret) })).status).toBe(400);
      expect((await disable({ currentPassword: user.password, code: { $ne: '' } })).status).toBe(400);
      expect((await disable({ currentPassword: ['x'], code: [totp(secret)] })).status).toBe(400);
      expect(await twoFactorEnabled()).toBe(true);
    });

    it('answers 400 when 2FA is not enabled instead of changing anything', async () => {
      const res = await disable({ currentPassword: user.password, code: '123456' });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('TWO_FACTOR_NOT_ENABLED');
    });

    it("a different user's id in the body is refused and their 2FA is untouched", async () => {
      const victim = await registerUser(app);
      const victimSecret = (await request(app).post('/api/auth/enable-2fa').set(bearer(victim.token)).send({})).body.secret;
      await request(app).post('/api/auth/verify-2fa').set(bearer(victim.token)).send({ code: totp(victimSecret), setupMode: true });

      const res = await disable({ userId: victim.id, currentPassword: victim.password, code: totp(victimSecret) });
      expect(res.status).toBe(403);
      const [{ enabled }] = await AppDataSource.query('SELECT "twoFactorEnabled" AS enabled FROM usuarios WHERE id = $1', [victim.id]);
      expect(enabled).toBe(true);
    });

    it('limits wrong attempts: after 5 failures even the right credentials are refused for a while', async () => {
      const secret = await setUpTwoFactor();

      for (let i = 0; i < 5; i++) {
        expect((await disable({ currentPassword: 'wrong-password', code: '000000' })).status).toBe(401);
      }
      const blocked = await disable({ currentPassword: user.password, code: totp(secret) });
      expect(blocked.status).toBe(429);
      expect(blocked.headers['retry-after']).toBeDefined();
      expect(await twoFactorEnabled()).toBe(true);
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
