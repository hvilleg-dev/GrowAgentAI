import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, RegisteredUser } from '../helpers/testApp';

/**
 * Deleting a session that already has model replies. Every reply stores a `costes_por_proveedor` row that points at
 * its session; the deletion used to fail on that foreign key after it had already removed the messages and the crisis
 * alerts. Everything here talks to the real database; nothing is mocked.
 */
describe('DELETE /api/sessions/:id with cost rows, messages and crisis alerts', () => {
  let app: Express;
  let user: RegisteredUser;

  beforeAll(async () => {
    ({ app } = await buildTestApp());
  });
  afterAll(async () => {
    await closeTestApp();
  });
  beforeEach(async () => {
    await resetDatabase();
    user = await registerUser(app);
  });

  const count = async (table: string, where = 'TRUE', params: unknown[] = []): Promise<number> =>
    (await AppDataSource.query(`SELECT COUNT(*)::int AS n FROM "${table}" WHERE ${where}`, params))[0].n;

  /** A closed session with a user message, a coach reply, a crisis alert and the cost rows of two model replies. */
  async function sessionWithHistory(status = 'CLOSED'): Promise<string> {
    const sesionId = randomUUID();
    await AppDataSource.query('INSERT INTO sesiones (id, "usuarioId", status, "safetyHold") VALUES ($1, $2, $3, true)', [sesionId, user.id, status]);
    await AppDataSource.query(
      `INSERT INTO mensajes (id, "sesionId", rol, contenido) VALUES ($1, $3, 'usuario', 'hola'), ($2, $3, 'coach', 'respuesta')`,
      [randomUUID(), randomUUID(), sesionId]
    );
    await AppDataSource.query(
      `INSERT INTO alertas_crisis (id, "sesionId", "usuarioId", "nivelRiesgo", indicador) VALUES ($1, $2, $3, 'alto', 'classifier:self_harm')`,
      [randomUUID(), sesionId, user.id]
    );
    for (const cost of [0.000417, 0.000398]) {
      await AppDataSource.query(
        `INSERT INTO costes_por_proveedor (id, "sesionId", proveedor, "costeTotalUSD", "tokensEntrada", "tokensSalida", modelo)
         VALUES ($1, $2, 'openai', $3, 4000, 40, 'gpt-6-luna')`,
        [randomUUID(), sesionId, cost]
      );
    }
    return sesionId;
  }

  const totalCost = async (): Promise<number> =>
    Number((await AppDataSource.query('SELECT COALESCE(SUM("costeTotalUSD"), 0) AS total FROM costes_por_proveedor'))[0].total);

  it('deletes the session with its messages and alerts, and keeps the cost rows without the link to it', async () => {
    const sesionId = await sessionWithHistory();
    const otherId = await sessionWithHistory();
    const spentBefore = await totalCost();

    const res = await request(app).delete(`/api/sessions/${sesionId}`).set(bearer(user.token));

    expect(res.status).toBe(200);
    expect(await count('sesiones', 'id = $1', [sesionId])).toBe(0);
    expect(await count('mensajes', '"sesionId" = $1', [sesionId])).toBe(0);
    expect(await count('alertas_crisis', '"sesionId" = $1', [sesionId])).toBe(0);
    // The books are intact: same number of rows, same total, only the deleted session's rows lost their link.
    expect(await count('costes_por_proveedor')).toBe(4);
    expect(await count('costes_por_proveedor', '"sesionId" IS NULL')).toBe(2);
    expect(await totalCost()).toBeCloseTo(spentBefore, 6);
    // Another session is untouched.
    expect(await count('sesiones', 'id = $1', [otherId])).toBe(1);
    expect(await count('mensajes', '"sesionId" = $1', [otherId])).toBe(2);
    expect(await count('alertas_crisis', '"sesionId" = $1', [otherId])).toBe(1);
    expect(await count('costes_por_proveedor', '"sesionId" = $1', [otherId])).toBe(2);
  });

  it('is all or nothing: if the session cannot be removed, its messages and alerts are still there', async () => {
    const sesionId = await sessionWithHistory();
    // Something else that references the session without a delete rule, so removing the session must fail.
    await AppDataSource.query('CREATE TABLE test_blocks_session_delete (sesion uuid NOT NULL REFERENCES sesiones(id))');
    try {
      await AppDataSource.query('INSERT INTO test_blocks_session_delete (sesion) VALUES ($1)', [sesionId]);

      const res = await request(app).delete(`/api/sessions/${sesionId}`).set(bearer(user.token));

      expect(res.status).toBe(500);
      expect(await count('sesiones', 'id = $1', [sesionId])).toBe(1);
      expect(await count('mensajes', '"sesionId" = $1', [sesionId])).toBe(2);
      expect(await count('alertas_crisis', '"sesionId" = $1', [sesionId])).toBe(1);
      expect(await count('costes_por_proveedor', '"sesionId" = $1', [sesionId])).toBe(2);
    } finally {
      await AppDataSource.query('DROP TABLE IF EXISTS test_blocks_session_delete');
    }
  });

  it('refuses to delete a session that is still open, and leaves everything in place', async () => {
    const sesionId = await sessionWithHistory('ACTIVE');

    const res = await request(app).delete(`/api/sessions/${sesionId}`).set(bearer(user.token));

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SESSION_STILL_OPEN');
    expect(await count('mensajes', '"sesionId" = $1', [sesionId])).toBe(2);
    expect(await count('costes_por_proveedor', '"sesionId" = $1', [sesionId])).toBe(2);
  });
});
