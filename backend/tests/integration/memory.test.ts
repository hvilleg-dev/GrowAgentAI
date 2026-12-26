import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, FakeProviderRouter, RegisteredUser } from '../helpers/testApp';

describe('Memory between sessions', () => {
  let app: Express;
  let provider: FakeProviderRouter;
  let user: RegisteredUser;
  let sessionId: string;

  const newSession = async () =>
    (await request(app).post('/api/sessions').set(bearer(user.token)).send({ usuarioId: user.id })).body.id as string;
  const setAge = (age: number) => AppDataSource.query('UPDATE usuarios SET edad = $1 WHERE id = $2', [age, user.id]);
  const enable = (enabled: unknown = true) => request(app).put('/api/auth/memory').set(bearer(user.token)).send({ enabled });
  const read = () => request(app).get('/api/auth/memory').set(bearer(user.token));
  const send = (message: string) => request(app).post('/api/chat').set(bearer(user.token)).send({ sessionId, userId: user.id, message });
  const coachProposes = (memory: Record<string, string>) => {
    provider.nextContent = `Entiendo.\n<GROW_STATE>${JSON.stringify({ phase: 'FOCUS', memory })}</GROW_STATE>`;
  };
  const nextSession = async () => {
    await request(app).post(`/api/sessions/${sessionId}/close`).set(bearer(user.token));
    sessionId = await newSession();
    provider.calls = [];
    provider.nextContent = '¿Por dónde quieres empezar?';
    await send('Hola');
    return provider.calls[0].context as string;
  };

  beforeAll(async () => {
    ({ app, provider } = await buildTestApp());
  });
  beforeEach(async () => {
    await resetDatabase();
    provider.calls = [];
    user = await registerUser(app);
    await setAge(30);
    sessionId = await newSession();
  });
  afterAll(async () => {
    await closeTestApp();
  });

  it('is off by default: nothing is asked of the model, kept or recalled', async () => {
    coachProposes({ step: 'ordenar mi escritorio' });
    const res = await send('Voy a ordenar mi escritorio');

    expect(res.body.content).toBe('Entiendo.');
    expect(provider.calls[0].context).not.toContain('"memory"');
    expect((await read()).body).toEqual({ enabled: false, available: true, items: [] });
  });

  it('keeps the quoted words once turned on and gives them to the coach in the next session', async () => {
    expect((await enable()).status).toBe(200);
    coachProposes({ step: 'ordenar mi escritorio', when: 'el sábado', learning: 'algo que no dijo' });
    await send('Voy a ordenar mi escritorio el sábado');

    expect((await read()).body.items).toEqual([expect.objectContaining({ sessionId, step: 'ordenar mi escritorio', when: 'el sábado' })]);
    expect((await read()).body.items[0]).not.toHaveProperty('learning');

    const context = await nextSession();
    expect(context).toContain('DE UNA SESIÓN ANTERIOR');
    expect(context).toContain('ordenar mi escritorio');
  });

  it('does not keep excluded subjects', async () => {
    await enable();
    coachProposes({ step: 'pedir cita con el psicólogo' });
    await send('Voy a pedir cita con el psicólogo');

    expect((await read()).body.items).toEqual([]);
  });

  it('keeps and recalls nothing in a turn of distress', async () => {
    await enable();
    coachProposes({ step: 'salir a caminar' });
    await send('Me siento desesperado y no sé qué hacer, voy a salir a caminar');

    expect(provider.calls[0].context).not.toContain('"memory"');
    expect((await read()).body.items).toEqual([]);
  });

  it('keeps nothing of a session that had a moment of distress, even in its calmer turns', async () => {
    await enable();
    coachProposes({ step: 'salir a caminar' });
    await send('Voy a salir a caminar');
    await send('Me siento desesperado y no sé qué hacer');
    await send('Ya estoy mejor, voy a salir a caminar');

    expect((await read()).body.items).toEqual([]);
  });

  it('does not keep the date of a previous step', async () => {
    await enable();
    coachProposes({ step: 'ordenar mi escritorio', when: 'el sábado' });
    await send('Voy a ordenar mi escritorio el sábado');
    coachProposes({ step: 'pintar la puerta' });
    await send('Mejor voy a pintar la puerta');

    expect((await read()).body.items[0]).toMatchObject({ step: 'pintar la puerta' });
    expect((await read()).body.items[0]).not.toHaveProperty('when');
  });

  it('does not bring back a memory turned off while the coach was answering', async () => {
    await enable();
    coachProposes({ step: 'ordenar mi escritorio' });
    const route = provider.route.bind(provider);
    const spy = jest.spyOn(provider, 'route').mockImplementationOnce(async (...args: Parameters<typeof provider.route>) => {
      await enable(false);
      return route(...args);
    });
    await send('Voy a ordenar mi escritorio');
    spy.mockRestore();

    expect((await read()).body.items).toEqual([]);
  });

  it('stops using it when turned off, and erases it on request', async () => {
    await enable();
    coachProposes({ step: 'ordenar mi escritorio' });
    await send('Voy a ordenar mi escritorio');
    await enable(false);
    expect(await nextSession()).not.toContain('ordenar mi escritorio');
    expect((await read()).body.items).toHaveLength(1);

    expect((await request(app).delete('/api/auth/memory').set(bearer(user.token))).status).toBe(200);
    expect((await read()).body.items).toEqual([]);
  });

  it('is for adults only', async () => {
    await setAge(17);
    const res = await enable();

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('MEMORY_ADULTS_ONLY');
    expect((await read()).body).toMatchObject({ enabled: false, available: false });
  });

  it('requires a session and a boolean', async () => {
    expect((await request(app).get('/api/auth/memory')).status).toBe(401);
    expect((await enable('true')).status).toBe(400);
  });

  it('is part of the account export', async () => {
    await enable();
    coachProposes({ step: 'ordenar mi escritorio' });
    await send('Voy a ordenar mi escritorio');

    const data = (await request(app).get('/api/auth/export').set(bearer(user.token))).body;
    expect(data.profile.memoriaActivadaEn).toEqual(expect.any(String));
    expect(data.sessions[0].memoria).toEqual({ step: 'ordenar mi escritorio' });
  });
});
