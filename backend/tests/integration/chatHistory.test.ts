import request from 'supertest';
import type { Express } from 'express';
import { v4 as uuidv4 } from 'uuid';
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

/**
 * The model receives the most recent stored messages as conversation context.
 * These tests seed the conversation straight into the database (with controlled
 * timestamps) and check which messages reach the provider.
 */
describe('Chat history sent to the provider', () => {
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
    provider.nextContent = 'Respuesta del coach';
    user = await registerUser(app);
    const session = await request(app).post('/api/sessions').set(bearer(user.token)).send({ usuarioId: user.id });
    sessionId = session.body.id;
  });
  afterAll(async () => {
    await closeTestApp();
  });

  const label = (n: number) => `Mensaje ${n}`;
  // Odd numbers are the user, even numbers the coach: a realistic alternating conversation.
  const roleOf = (n: number): 'usuario' | 'coach' => (n % 2 === 1 ? 'usuario' : 'coach');
  const apiRoleOf = (n: number): 'user' | 'assistant' => (n % 2 === 1 ? 'user' : 'assistant');

  /**
   * Inserts messages 1..count with strictly increasing creation times, in a scrambled
   * insertion order so that physical row order cannot stand in for chronological order.
   */
  async function seedConversation(count: number): Promise<void> {
    const base = Date.now() - 3_600_000;
    const numbers = Array.from({ length: count }, (_, i) => i + 1);
    // Deterministic scramble: stride through the list with a step coprime to `count`.
    const step = [7, 11, 13, 17, 19].find(s => count % s !== 0) ?? 1;
    const scrambled = numbers.map((_, i) => numbers[(i * step) % count]);
    for (const n of scrambled) {
      await AppDataSource.query(
        'INSERT INTO mensajes (id, "sesionId", rol, contenido, "criadoEn") VALUES ($1, $2, $3, $4, $5)',
        [uuidv4(), sessionId, roleOf(n), label(n), new Date(base + n * 1000)]
      );
    }
  }

  const send = (message: string) =>
    request(app).post('/api/chat').set(bearer(user.token)).send({ sessionId, userId: user.id, message });

  const expectedHistory = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i).map(n => ({ role: apiRoleOf(n), content: label(n) }));

  it('sends messages 11-30, in chronological order, when 30 are stored', async () => {
    await seedConversation(30);

    const res = await send('Mensaje nuevo');

    expect(res.status).toBe(200);
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0].message).toBe('Mensaje nuevo');
    expect(provider.calls[0].history).toHaveLength(20);
    expect(provider.calls[0].history).toEqual(expectedHistory(11, 30));
  });

  it('does not include the message of the current turn in the history', async () => {
    await seedConversation(30);

    await send('Mensaje nuevo');

    expect(provider.calls[0].history?.map(m => m.content)).not.toContain('Mensaje nuevo');
  });

  it('keeps the next turn aligned with the latest messages as the conversation grows', async () => {
    await seedConversation(30);

    await send('Primer turno nuevo');
    provider.nextContent = 'Segunda respuesta';
    await send('Segundo turno nuevo');

    // After turn one the stored conversation is 30 + user + coach = 32 messages;
    // the second turn sees the last 20 of them: messages 13-30, the new user message and the coach reply.
    expect(provider.calls[1].history).toEqual([
      ...expectedHistory(13, 30),
      { role: 'user', content: 'Primer turno nuevo' },
      { role: 'assistant', content: 'Respuesta del coach' }
    ]);
  });

  it('sends exactly the stored messages, unchanged, when there are fewer than 20', async () => {
    await seedConversation(7);

    await send('Mensaje nuevo');

    expect(provider.calls[0].history).toEqual(expectedHistory(1, 7));
  });

  it('sends all 20 when exactly 20 are stored', async () => {
    await seedConversation(20);

    await send('Mensaje nuevo');

    expect(provider.calls[0].history).toEqual(expectedHistory(1, 20));
  });

  it('sends an empty history for a new conversation', async () => {
    await send('Hola');

    expect(provider.calls[0].history).toEqual([]);
  });

  it('still returns the full conversation from the history endpoint', async () => {
    await seedConversation(30);
    await send('Mensaje nuevo');

    const res = await request(app).get(`/api/chat/${sessionId}`).set(bearer(user.token));

    expect(res.status).toBe(200);
    // 30 seeded + the new user message + the coach reply.
    expect(res.body).toHaveLength(32);
    expect(res.body.slice(0, 30).map((m: { content: string }) => m.content)).toEqual(
      Array.from({ length: 30 }, (_, i) => label(i + 1))
    );
  });
});
