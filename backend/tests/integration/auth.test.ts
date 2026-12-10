import request from 'supertest';
import jwt from 'jsonwebtoken';
import type { Express } from 'express';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer } from '../helpers/testApp';

describe('Authentication', () => {
  let app: Express;

  beforeAll(async () => {
    ({ app } = await buildTestApp());
  });
  beforeEach(resetDatabase);
  afterAll(async () => {
    await closeTestApp();
  });

  describe('POST /api/auth/register', () => {
    it('creates a user and returns a token', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ nombre: 'Ana', email: '  Ana@Test.LOCAL ', password: 'secret-password', edad: 28 });

      expect(res.status).toBe(201);
      expect(res.body.token).toEqual(expect.any(String));
      expect(res.body.user).toMatchObject({ name: 'Ana', email: 'ana@test.local' });
      expect(res.body.user.id).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('rejects missing fields', async () => {
      const res = await request(app).post('/api/auth/register').send({ email: 'x@test.local' });
      expect(res.status).toBe(400);
    });

    it('rejects a duplicate email regardless of case', async () => {
      await registerUser(app, { email: 'dup@test.local' });
      const res = await request(app)
        .post('/api/auth/register')
        .send({ nombre: 'Other', email: 'DUP@test.local', password: 'another-password', edad: 28 });
      expect(res.status).toBe(409);
    });
  });

  describe('POST /api/auth/login', () => {
    it('logs in with valid credentials', async () => {
      const user = await registerUser(app);
      const res = await request(app).post('/api/auth/login').send({ email: user.email, password: user.password });

      expect(res.status).toBe(200);
      expect(res.body.requires2FA).toBe(false);
      expect(res.body.user.id).toBe(user.id);
      expect(res.body.token).toEqual(expect.any(String));
    });

    it('rejects a wrong password and an unknown email with the same 401', async () => {
      const user = await registerUser(app);
      const wrongPassword = await request(app).post('/api/auth/login').send({ email: user.email, password: 'nope' });
      const unknownEmail = await request(app).post('/api/auth/login').send({ email: 'ghost@test.local', password: 'nope' });

      expect(wrongPassword.status).toBe(401);
      expect(unknownEmail.status).toBe(401);
      expect(wrongPassword.body).toEqual(unknownEmail.body);
    });

    it('rejects missing fields', async () => {
      const res = await request(app).post('/api/auth/login').send({ email: 'a@test.local' });
      expect(res.status).toBe(400);
    });

    it('issues a token that the protected routes accept', async () => {
      const user = await registerUser(app);
      const login = await request(app).post('/api/auth/login').send({ email: user.email, password: user.password });
      const res = await request(app).get(`/api/auth/profile/${user.id}`).set(bearer(login.body.token));
      expect(res.status).toBe(200);
    });
  });

  describe('JWT validation', () => {
    it('rejects garbage tokens', async () => {
      const res = await request(app).get('/api/sessions/x').set(bearer('not-a-jwt'));
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_TOKEN');
    });

    it('rejects a token signed with a different secret', async () => {
      const forged = jwt.sign({ userId: 'someone', email: 'a@test.local' }, 'some-other-secret', { expiresIn: '1h' });
      const res = await request(app).get('/api/sessions/x').set(bearer(forged));
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_TOKEN');
    });

    it('rejects an expired token', async () => {
      const expired = jwt.sign({ userId: 'someone', email: 'a@test.local' }, process.env.JWT_SECRET as string, {
        expiresIn: -10
      });
      const res = await request(app).get('/api/sessions/x').set(bearer(expired));
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('TOKEN_EXPIRED');
    });

    it('rejects a non-Bearer authorization scheme', async () => {
      const res = await request(app).get('/api/sessions/x').set('Authorization', 'Basic dXNlcjpwYXNz');
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_AUTH_FORMAT');
    });
  });
});
