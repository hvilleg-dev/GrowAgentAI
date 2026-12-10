import request from 'supertest';
import type { Express } from 'express';
import * as Sentry from '@sentry/node';
import { AppDataSource } from '@/database/db';
import logger from '@/utils/logger';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, FakeProviderRouter, RegisteredUser } from '../helpers/testApp';

jest.mock('@sentry/node', () => ({ ...jest.requireActual('@sentry/node'), captureException: jest.fn() }));

const SECRET_MESSAGE = 'MENSAJE-PRIVADO-del-usuario-98765';

describe('RAG search failures are visible, and the chat keeps working', () => {
  let app: Express;
  let provider: FakeProviderRouter;
  let user: RegisteredUser;
  let sessionId: string;
  let errorLog: jest.SpyInstance;

  beforeAll(async () => {
    ({ app, provider } = await buildTestApp());
  });
  beforeEach(async () => {
    await resetDatabase();
    provider.calls = [];
    (Sentry.captureException as jest.Mock).mockClear();
    errorLog = jest.spyOn(logger, 'error').mockImplementation((() => logger) as never);
    user = await registerUser(app);
    sessionId = (await request(app).post('/api/sessions').set(bearer(user.token)).send({ usuarioId: user.id })).body.id;
  });
  afterEach(() => errorLog.mockRestore());
  afterAll(async () => {
    await closeTestApp();
  });

  const send = () =>
    request(app).post('/api/chat').set(bearer(user.token)).send({ sessionId, userId: user.id, message: SECRET_MESSAGE });
  const searchFailures = () => errorLog.mock.calls.filter(call => String(call[0]).startsWith('Knowledge search failed'));

  /** Runs `body` while the table (or a column) is broken, and always restores it. */
  const withBrokenIndex = async (statement: string, undo: string, body: () => Promise<void>) => {
    await AppDataSource.query(statement);
    try {
      await body();
    } finally {
      await AppDataSource.query(undo);
    }
  };

  it('a healthy but empty index is not an error', async () => {
    const res = await send();
    expect(res.status).toBe(200);
    expect(searchFailures()).toHaveLength(0);
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('a missing table logs an error and sends a Sentry event, and the coach still answers without context', async () => {
    await withBrokenIndex('ALTER TABLE knowledge_chunks RENAME TO knowledge_chunks_off', 'ALTER TABLE knowledge_chunks_off RENAME TO knowledge_chunks', async () => {
      const res = await send();

      expect(res.status).toBe(200);
      expect(res.body.role).toBe('assistant');
      expect(provider.calls).toHaveLength(1);

      expect(searchFailures()).toHaveLength(1);
      const [message, meta] = searchFailures()[0];
      expect(message).toMatch(/does not exist/);
      expect(meta).toMatchObject({ reason: 'table_missing', code: '42P01', idioma: 'es' });

      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
      const [event, scope] = (Sentry.captureException as jest.Mock).mock.calls[0];
      expect(event).toBeInstanceOf(Error);
      expect(event.message).toMatch(/table_missing/);
      expect(scope.tags).toEqual({ component: 'rag', reason: 'table_missing' });
    });
  });

  it('any other query failure is reported too, as query_failed', async () => {
    await withBrokenIndex('ALTER TABLE knowledge_chunks RENAME COLUMN vector TO vector_off', 'ALTER TABLE knowledge_chunks RENAME COLUMN vector_off TO vector', async () => {
      const res = await send();

      expect(res.status).toBe(200);
      expect(searchFailures()).toHaveLength(1);
      expect(searchFailures()[0][1]).toMatchObject({ reason: 'query_failed', code: '42703' });
      expect((Sentry.captureException as jest.Mock).mock.calls[0][1].tags).toMatchObject({ reason: 'query_failed' });
    });
  });

  it('never puts the user message, or anything derived from it, in the log or the Sentry event', async () => {
    await withBrokenIndex('ALTER TABLE knowledge_chunks RENAME COLUMN vector TO vector_off', 'ALTER TABLE knowledge_chunks RENAME COLUMN vector_off TO vector', async () => {
      await send();

      const reported = JSON.stringify([searchFailures(), (Sentry.captureException as jest.Mock).mock.calls]);
      expect(reported).not.toContain(SECRET_MESSAGE);
      expect(reported).not.toMatch(/\[\s*-?\d+(\.\d+)?(e-?\d+)?\s*,/); // no embedding vector
    });
  });
});
