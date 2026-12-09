import request from 'supertest';
import * as speakeasy from 'speakeasy';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, RegisteredUser } from '../helpers/testApp';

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

  const enable = () => request(app).post('/api/auth/enable-2fa').send({ userId: user.id });
  const verify = (body: Record<string, unknown>) => request(app).post('/api/auth/verify-2fa').send({ userId: user.id, ...body });
  const login = () => request(app).post('/api/auth/login').send({ email: user.email, password: user.password });
  const twoFactorEnabled = async () =>
    (await AppDataSource.query('SELECT "twoFactorEnabled" AS enabled FROM usuarios WHERE id = $1', [user.id]))[0].enabled;

  it('setup generates a secret and QR code but does not enable 2FA yet', async () => {
    const res = await enable();

    expect(res.status).toBe(200);
    expect(res.body.secret).toMatch(/^[A-Z2-7]+$/);
    expect(res.body.qrCode).toMatch(/^data:image\/png;base64,/);
    expect(await twoFactorEnabled()).toBe(false);
  });

  it('validates the setup request', async () => {
    expect((await request(app).post('/api/auth/enable-2fa').send({})).status).toBe(400);
    expect((await request(app).post('/api/auth/enable-2fa').send({ userId: '00000000-0000-0000-0000-000000000000' })).status).toBe(404);
  });

  it('enables 2FA only after a valid code is verified in setup mode', async () => {
    const { body } = await enable();

    const bad = await verify({ code: '000000', setupMode: true });
    expect(bad.status).toBe(401);
    expect(await twoFactorEnabled()).toBe(false);

    const good = await verify({ code: totp(body.secret), setupMode: true });
    expect(good.status).toBe(200);
    expect(good.body.token).toEqual(expect.any(String));
    expect(await twoFactorEnabled()).toBe(true);
  });

  it('login then requires the second factor and withholds the final token', async () => {
    const { body } = await enable();
    await verify({ code: totp(body.secret), setupMode: true });

    const res = await login();
    expect(res.status).toBe(200);
    expect(res.body.requires2FA).toBe(true);
    expect(res.body.tempToken).toEqual(expect.any(String));
    expect(res.body.token).toBeUndefined();

    const done = await verify({ code: totp(body.secret) });
    expect(done.status).toBe(200);
    expect(done.body.token).toEqual(expect.any(String));
    expect(done.body.user.id).toBe(user.id);
  });

  it('rejects a wrong or malformed code at login', async () => {
    const { body } = await enable();
    await verify({ code: totp(body.secret), setupMode: true });

    expect((await verify({ code: '123abc' })).status).toBe(401);
    expect((await verify({})).status).toBe(400);
  });

  it('refuses login-mode verification when 2FA was never enabled', async () => {
    const { body } = await enable();
    const res = await verify({ code: totp(body.secret) });
    expect(res.status).toBe(400);
  });

  it('after disabling, login returns the token directly again', async () => {
    const { body } = await enable();
    await verify({ code: totp(body.secret), setupMode: true });

    const disabled = await request(app).post('/api/auth/disable-2fa').send({ userId: user.id });
    expect(disabled.status).toBe(200);
    expect(await twoFactorEnabled()).toBe(false);

    const res = await login();
    expect(res.body.requires2FA).toBe(false);
    expect(res.body.token).toEqual(expect.any(String));
  });
});
