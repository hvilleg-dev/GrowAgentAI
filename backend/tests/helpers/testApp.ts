import type { Express } from 'express';
import request from 'supertest';
import { AppDataSource, initializeDatabase, closeDatabase } from '@/database/db';
import { createApp } from '@/createApp';
import { resetRateLimiters } from '@/middleware/rateLimit';
import { resetApiRateLimiters, type ApiRateLimits } from '@/middleware/apiRateLimit';
import { CrisisDetector } from '@/services/CrisisDetector';
import type { ProviderRouter } from '@/services/ProviderRouter';
import type { KnowledgeRetriever } from '@/utils/knowledgeSearch';
import type { ChatMessage, CompletionOptions, LLMResponse } from '@/types/providers';
import { getTestDatabaseUrl } from '../setup/testDatabase';

export interface RouteCall {
  message: string;
  context: string | undefined;
  history: ChatMessage[] | undefined;
  options: CompletionOptions | undefined;
}

/**
 * Deterministic stand-in for ProviderRouter: no network, records every call so
 * tests can assert on the prompt context and conversation history it received.
 */
export class FakeProviderRouter {
  calls: RouteCall[] = [];
  nextContent = '¿Qué te gustaría conseguir con esta conversación?';
  /** Fields to override in the next answers (e.g. usage, model, cost). */
  nextResponse: Partial<LLMResponse> = {};

  async route(
    message: string,
    context?: string,
    _crisis?: unknown,
    history?: ChatMessage[],
    options?: CompletionOptions
  ): Promise<LLMResponse> {
    this.calls.push({ message, context, history, options });
    return {
      provider: 'fake',
      model: 'fake-model',
      content: this.nextContent,
      tokens: { input: 100, output: 20 },
      cost: 0,
      ...this.nextResponse
    };
  }

  getAvailableProviders(): string[] {
    return ['fake'];
  }
}

export interface TestContext {
  app: Express;
  provider: FakeProviderRouter;
}

/** Initializes the (test) database and builds the real Express app around a fake provider. */
export async function buildTestApp(
  options: { rateLimits?: Partial<ApiRateLimits>; knowledge?: KnowledgeRetriever } = {}
): Promise<TestContext> {
  await initializeDatabase();

  // Belt and braces: the connection must be the safe test database.
  const connectedUrl = (AppDataSource.options as { url?: string }).url;
  if (connectedUrl !== getTestDatabaseUrl()) {
    throw new Error('Integration tests are connected to an unexpected database; aborting.');
  }

  const provider = new FakeProviderRouter();
  const app = createApp({
    providerRouter: provider as unknown as ProviderRouter,
    crisisDetector: new CrisisDetector(),
    rateLimits: options.rateLimits,
    knowledge: options.knowledge
  });
  return { app, provider };
}

export async function closeTestApp(): Promise<void> {
  await closeDatabase();
}

/** Empties every table (keeps the schema) and clears rate-limit counters. Call from beforeEach. */
export async function resetDatabase(): Promise<void> {
  resetRateLimiters();
  resetApiRateLimiters();
  const tables: Array<{ tablename: string }> = await AppDataSource.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'migraciones_typeorm'"
  );
  if (tables.length === 0) return;
  const list = tables.map(t => `"${t.tablename}"`).join(', ');
  await AppDataSource.query(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

let counter = 0;

export interface RegisteredUser {
  id: string;
  email: string;
  password: string;
  token: string;
}

/** Registers a user through the public API and returns its credentials and JWT. */
export async function registerUser(app: Express, overrides: Partial<{ nombre: string; email: string; password: string; edad: number }> = {}): Promise<RegisteredUser> {
  counter += 1;
  const email = overrides.email ?? `user${counter}-${Date.now()}@test.local`;
  const password = overrides.password ?? 'correct-horse-battery';
  const res = await request(app)
    .post('/api/auth/register')
    .send({ nombre: overrides.nombre ?? `User ${counter}`, email, password, edad: overrides.edad ?? 30 });
  if (res.status !== 201) {
    throw new Error(`registerUser failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { id: res.body.user.id, email, password, token: res.body.token };
}

export function bearer(token: string): { Authorization: string } {
  return { Authorization: `Bearer ${token}` };
}
