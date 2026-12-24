import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import {
  buildTestApp,
  closeTestApp,
  resetDatabase,
  registerUser,
  bearer,
  FakeProviderRouter,
  RegisteredUser
} from '../helpers/testApp';

describe('Chat', () => {
  let app: Express;
  let provider: FakeProviderRouter;
  let user: RegisteredUser;
  let sessionId: string;

  beforeAll(async () => {
    ({ app, provider } = await buildTestApp());
  });
  beforeEach(async () => {
    await resetDatabase();
    provider.calls = [];
    provider.nextContent = '¿Qué te gustaría conseguir con esta conversación?';
    user = await registerUser(app);
    const session = await request(app).post('/api/sessions').set(bearer(user.token)).send({ usuarioId: user.id });
    sessionId = session.body.id;
  });
  afterAll(async () => {
    await closeTestApp();
  });

  const send = (message: string, extra: { sessionId?: string; userId?: string } = {}, headers: Record<string, string> = {}) =>
    request(app)
      .post('/api/chat')
      .set(bearer(user.token))
      .set(headers)
      .send({ sessionId, userId: user.id, message, ...extra });

  const storedMessages = () =>
    AppDataSource.query('SELECT rol, contenido, proveedor, etapa FROM mensajes WHERE "sesionId" = $1 ORDER BY "criadoEn" ASC', [sessionId]);

  describe('request validation', () => {
    it('requires sessionId and message', async () => {
      const noMessage = await request(app).post('/api/chat').set(bearer(user.token)).send({ sessionId });
      const noSession = await request(app).post('/api/chat').set(bearer(user.token)).send({ message: 'hola' });
      expect(noMessage.status).toBe(400);
      expect(noSession.status).toBe(400);
    });

    it('refuses a userId that is not the caller, and 404s for an unknown session', async () => {
      const otherUser = await send('hola', { userId: '00000000-0000-0000-0000-000000000000' });
      const unknownSession = await send('hola', { sessionId: '00000000-0000-0000-0000-000000000000' });
      expect(otherUser.status).toBe(403);
      expect(unknownSession.status).toBe(404);
      expect(provider.calls).toHaveLength(0);
    });
  });

  describe('a normal turn', () => {
    it('returns the coach reply and stores both messages', async () => {
      const res = await send('Quiero mejorar mi trabajo');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        role: 'assistant',
        content: '¿Qué te gustaría conseguir con esta conversación?',
        provider: 'fake',
        model: 'fake-model',
        sessionId
      });
      expect(await storedMessages()).toEqual([
        expect.objectContaining({ rol: 'usuario', contenido: 'Quiero mejorar mi trabajo' }),
        expect.objectContaining({ rol: 'coach', contenido: '¿Qué te gustaría conseguir con esta conversación?', proveedor: 'fake' })
      ]);
    });

    it('sends the system prompt and the user message to the provider', async () => {
      await send('Quiero mejorar mi trabajo');
      expect(provider.calls).toHaveLength(1);
      expect(provider.calls[0].message).toBe('Quiero mejorar mi trabajo');
      expect(provider.calls[0].context).toEqual(expect.any(String));
    });

    it('passes earlier turns to the provider as history', async () => {
      await send('Primer mensaje');
      provider.nextContent = 'Segunda respuesta';
      await send('Segundo mensaje');

      expect(provider.calls[1].history).toEqual([
        { role: 'user', content: 'Primer mensaje' },
        { role: 'assistant', content: '¿Qué te gustaría conseguir con esta conversación?' }
      ]);
    });
  });

  describe('five-step phase tracking (<GROW_STATE> marker)', () => {
    it('strips the marker from the reply and persists the new phase', async () => {
      provider.nextContent = '¿Qué está ocurriendo hoy?\n<GROW_STATE>{"phase":"EXPLORE","evidence":"cambiar de trabajo"}</GROW_STATE>';
      const res = await send('Quiero cambiar de trabajo');

      expect(res.status).toBe(200);
      expect(res.body.content).toBe('¿Qué está ocurriendo hoy?');
      expect(res.body.content).not.toContain('GROW_STATE');
      expect(res.body.coachingPhase).toBe('EXPLORE');
      expect(res.body.coachingStep).toBe(2);

      const [{ etapaActual }] = await AppDataSource.query('SELECT "etapaActual" FROM sesiones WHERE id = $1', [sessionId]);
      expect(etapaActual).toBe('REALITY');

      const stored = await storedMessages();
      expect(stored[1].contenido).toBe('¿Qué está ocurriendo hoy?');
    });

    it('keeps the current phase when the marker is missing', async () => {
      const res = await send('Hola');
      expect(res.body.coachingPhase).toBe('FOCUS');
      const [{ etapaActual }] = await AppDataSource.query('SELECT "etapaActual" FROM sesiones WHERE id = $1', [sessionId]);
      expect(etapaActual).toBe('GOAL');
    });

    it('strips an invalid marker without changing the phase', async () => {
      provider.nextContent = 'Sigamos.\n<GROW_STATE>{"phase":"FOCUS|EXPLORE|OPTIONS|ACTION|REVIEW"}</GROW_STATE>';
      const res = await send('Hola');
      expect(res.body.content).toBe('Sigamos.');
      expect(res.body.coachingPhase).toBe('FOCUS');
    });

    it('moves through phases across turns', async () => {
      provider.nextContent = 'a\n<GROW_STATE>{"phase":"OPTIONS","evidence":"uno"}</GROW_STATE>';
      const first = await send('uno');
      provider.nextContent = 'b\n<GROW_STATE>{"phase":"ACTION","evidence":"dos"}</GROW_STATE>';
      const second = await send('dos');

      expect(first.body.coachingStep).toBe(3);
      expect(second.body.coachingStep).toBe(4);
    });

    it('does not move forward with a quote the person never wrote', async () => {
      provider.nextContent = 'a\n<GROW_STATE>{"phase":"ACTION","evidence":"mañana hablo con mi jefa"}</GROW_STATE>';
      const res = await send('Hola');

      expect(res.body.content).toBe('a');
      expect(res.body.coachingPhase).toBe('FOCUS');
      const [{ etapaActual }] = await AppDataSource.query('SELECT "etapaActual" FROM sesiones WHERE id = $1', [sessionId]);
      expect(etapaActual).toBe('GOAL');
    });
  });

  describe('goal context', () => {
    it('adds the goal to the prompt and marks it in progress', async () => {
      const goal = await request(app)
        .post('/api/goals')
        .set(bearer(user.token))
        .send({ usuarioId: user.id, description: 'Quiero un mejor equilibrio', goal: 'Trabajar 40 horas semanales', reality: 'r', options: ['o'], will: 'w' });
      await request(app).post(`/api/sessions/${sessionId}/close`).set(bearer(user.token));
      const next = await request(app)
        .post('/api/sessions')
        .set(bearer(user.token))
        .send({ usuarioId: user.id, goalId: goal.body.id });
      sessionId = next.body.id;

      const res = await send('Empecemos');
      expect(res.status).toBe(200);
      expect(provider.calls[0].context).toContain('Trabajar 40 horas semanales');

      const [{ status }] = await AppDataSource.query('SELECT status FROM goals WHERE id = $1', [goal.body.id]);
      expect(status).toBe('in_progress');
    });
  });

  describe('session state', () => {
    it('rejects messages on a closed session', async () => {
      await request(app).post(`/api/sessions/${sessionId}/close`).set(bearer(user.token));
      const res = await send('Hola');
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SESSION_CLOSED');
      expect(provider.calls).toHaveLength(0);
    });

    it('rejects messages on an expired session', async () => {
      // Set the expiry from JS (like the app does): the columns are `timestamp without time zone`,
      // so using the database NOW() would depend on the machine's timezone.
      await AppDataSource.query('UPDATE sesiones SET "expiresAt" = $2 WHERE id = $1', [sessionId, new Date(Date.now() - 60_000)]);
      const res = await send('Hola');
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SESSION_CLOSED');
    });

    it('rejects a request from a different device than the one that opened the session', async () => {
      await request(app).post(`/api/sessions/${sessionId}/close`).set(bearer(user.token));
      const created = await request(app)
        .post('/api/sessions')
        .set(bearer(user.token))
        .send({ usuarioId: user.id, deviceId: 'device-A' });
      sessionId = created.body.id;

      const wrong = await send('Hola', {}, { 'X-Device-Id': 'device-B' });
      const right = await send('Hola', {}, { 'X-Device-Id': 'device-A' });
      expect(wrong.status).toBe(403);
      expect(wrong.body.code).toBe('DEVICE_MISMATCH');
      expect(right.status).toBe(200);
    });
  });

  describe('history endpoint', () => {
    it('returns the conversation in order, in the frontend shape', async () => {
      await send('Hola');
      const res = await request(app).get(`/api/chat/${sessionId}`).set(bearer(user.token));

      expect(res.status).toBe(200);
      expect(res.body.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
      expect(res.body[0]).toMatchObject({ sessionId, content: 'Hola' });
      expect(res.body[0].timestamp).toEqual(expect.any(String));
    });

    it('404s for an unknown session', async () => {
      const res = await request(app).get('/api/chat/00000000-0000-0000-0000-000000000000').set(bearer(user.token));
      expect(res.status).toBe(404);
    });
  });
});
