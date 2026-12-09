import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, RegisteredUser } from '../helpers/testApp';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('Session lifecycle', () => {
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

  const createSession = (body: Record<string, unknown> = {}) =>
    request(app)
      .post('/api/sessions')
      .set(bearer(user.token))
      .send({ usuarioId: user.id, objetivo: 'Mi objetivo', ...body });

  const act = (verb: 'post' | 'patch' | 'delete', path: string, body?: object) =>
    (request(app) as any)[verb](path).set(bearer(user.token)).send(body);

  describe('creation', () => {
    it('starts ACTIVE at the first phase with a 45-minute expiry', async () => {
      const before = Date.now();
      const res = await createSession();

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        usuarioId: user.id,
        status: 'ACTIVE',
        etapaActual: 'GOAL',
        objetivo: 'Mi objetivo',
        pausedDuration: 0
      });
      const minutes = (new Date(res.body.expiresAt).getTime() - before) / 60000;
      expect(minutes).toBeGreaterThan(44.9);
      expect(minutes).toBeLessThan(45.1);
    });

    it('refuses a second open session and points at the existing one', async () => {
      const first = await createSession();
      const second = await createSession();

      expect(second.status).toBe(409);
      expect(second.body).toEqual({ code: 'SESSION_ALREADY_OPEN', sessionId: first.body.id });
    });

    it('allows a new session once the previous one is closed', async () => {
      const first = await createSession();
      await act('post', `/api/sessions/${first.body.id}/close`);
      const second = await createSession();
      expect(second.status).toBe(201);
    });

    it('validates the body', async () => {
      const tooLong = await createSession({ objetivo: 'x'.repeat(501) });
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.code).toBe('VALIDATION_ERROR');

      const notAnId = await createSession({ usuarioId: 'not-a-uuid' });
      expect(notAnId.status).toBe(400);
    });

    it('refuses a usuarioId that is not the caller (identity comes from the token)', async () => {
      const res = await createSession({ usuarioId: '00000000-0000-0000-0000-000000000000' });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('AUTHORIZATION_ERROR');
    });
  });

  describe('reading', () => {
    it('returns a session with its (empty) message and alert relations', async () => {
      const created = await createSession();
      const res = await request(app).get(`/api/sessions/${created.body.id}`).set(bearer(user.token));

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(created.body.id);
      expect(res.body.mensajes).toEqual([]);
      expect(res.body.alertas).toEqual([]);
    });

    it('returns 404 for an unknown session', async () => {
      const res = await request(app)
        .get('/api/sessions/00000000-0000-0000-0000-000000000000')
        .set(bearer(user.token));
      expect(res.status).toBe(404);
    });

    it("lists a user's sessions newest first", async () => {
      const first = await createSession();
      await act('post', `/api/sessions/${first.body.id}/close`);
      await sleep(15);
      const second = await createSession();

      const res = await request(app).get(`/api/sessions/usuario/${user.id}`).set(bearer(user.token));
      expect(res.status).toBe(200);
      expect(res.body.map((s: { id: string }) => s.id)).toEqual([second.body.id, first.body.id]);
    });
  });

  describe('pause / resume / close', () => {
    it('pauses, then resumes and accumulates the paused time', async () => {
      const { body: session } = await createSession();

      const paused = await act('post', `/api/sessions/${session.id}/pause`);
      expect(paused.status).toBe(200);
      expect(paused.body.sesion.status).toBe('PAUSED');
      expect(paused.body.sesion.pausedAt).toBeTruthy();

      await sleep(60);
      const resumed = await act('post', `/api/sessions/${session.id}/resume`);
      expect(resumed.status).toBe(200);
      expect(resumed.body.sesion.status).toBe('ACTIVE');
      expect(resumed.body.sesion.pausedAt).toBeNull();
      expect(Number(resumed.body.sesion.pausedDuration)).toBeGreaterThanOrEqual(50);
    });

    it('close sets CLOSED and finalizadaEn, and closing again is idempotent', async () => {
      const { body: session } = await createSession();

      const first = await act('post', `/api/sessions/${session.id}/close`);
      expect(first.status).toBe(200);
      expect(first.body.status).toBe('CLOSED');
      expect(first.body.finalizadaEn).toBeTruthy();

      const second = await act('post', `/api/sessions/${session.id}/close`);
      expect(second.status).toBe(200);
      expect(second.body.status).toBe('CLOSED');
      expect(second.body.finalizadaEn).toBe(first.body.finalizadaEn);
    });

    it('PATCH status accepts only ACTIVE, PAUSED or CLOSED', async () => {
      const { body: session } = await createSession();

      const invalid = await act('patch', `/api/sessions/${session.id}/status`, { status: 'EXPIRED' });
      expect(invalid.status).toBe(400);

      const closed = await act('patch', `/api/sessions/${session.id}/status`, { status: 'CLOSED' });
      expect(closed.status).toBe(200);
      expect(closed.body.sesion.status).toBe('CLOSED');
      expect(closed.body.sesion.finalizadaEn).toBeTruthy();
    });
  });

  describe('deletion', () => {
    it('refuses to delete an open session', async () => {
      const { body: session } = await createSession();
      const res = await act('delete', `/api/sessions/${session.id}`);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SESSION_STILL_OPEN');
    });

    it('deletes a closed session', async () => {
      const { body: session } = await createSession();
      await act('post', `/api/sessions/${session.id}/close`);

      const res = await act('delete', `/api/sessions/${session.id}`);
      expect(res.status).toBe(200);

      const after = await request(app).get(`/api/sessions/${session.id}`).set(bearer(user.token));
      expect(after.status).toBe(404);
    });
  });

  describe('multi-device handling', () => {
    it('reports an open session started on another device', async () => {
      const { body: session } = await createSession({ deviceId: 'device-A' });

      const other = await request(app)
        .get(`/api/sessions/active-device/${user.id}`)
        .query({ currentDeviceId: 'device-B' })
        .set(bearer(user.token));
      expect(other.body).toMatchObject({ hasActiveSession: true, sessionId: session.id, deviceId: 'device-A', status: 'ACTIVE' });
      expect(other.body.timeRemainingSeconds).toBeGreaterThan(44 * 60);

      const same = await request(app)
        .get(`/api/sessions/active-device/${user.id}`)
        .query({ currentDeviceId: 'device-A' })
        .set(bearer(user.token));
      expect(same.body.hasActiveSession).toBe(false);
    });

    it('only the owning device can pause the session from another device', async () => {
      const { body: session } = await createSession({ deviceId: 'device-A' });

      const wrong = await act('post', `/api/sessions/${session.id}/pause-other-device`, {
        deviceId: 'device-Z',
        newDeviceId: 'device-B'
      });
      expect(wrong.status).toBe(400);

      const right = await act('post', `/api/sessions/${session.id}/pause-other-device`, {
        deviceId: 'device-A',
        newDeviceId: 'device-B'
      });
      expect(right.status).toBe(200);
      const row = await AppDataSource.query('SELECT status FROM sesiones WHERE id = $1', [session.id]);
      expect(row[0].status).toBe('PAUSED');
    });
  });
});
