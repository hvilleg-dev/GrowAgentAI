import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, FakeProviderRouter, RegisteredUser } from '../helpers/testApp';

/** The coach is told the age group of the person, to adapt its tone. */
describe('Chat with age bands', () => {
  let app: Express;
  let provider: FakeProviderRouter;
  let user: RegisteredUser;

  beforeAll(async () => {
    ({ app, provider } = await buildTestApp());
  });
  afterAll(async () => {
    await closeTestApp();
  });
  beforeEach(async () => {
    await resetDatabase();
    provider.calls = [];
    user = await registerUser(app);
  });

  const contextFor = async (edad: number | null, idioma = 'es'): Promise<string> => {
    await AppDataSource.query("UPDATE usuarios SET edad = $1, idioma = $2, genero = 'f' WHERE id = $3", [edad, idioma, user.id]);
    provider.calls = [];
    const session = await request(app).post('/api/sessions').set(bearer(user.token)).send({ usuarioId: user.id });
    const res = await request(app).post('/api/chat').set(bearer(user.token)).send({ sessionId: session.body.id, userId: user.id, message: 'Quiero ordenar mi semana' });
    expect(res.status).toBe(200);
    const context = provider.calls[0].context as string;
    await request(app).post(`/api/sessions/${session.body.id}/close`).set(bearer(user.token)); // one open session at a time
    return context;
  };

  it('gives the guidance of the band of the person', async () => {
    expect(await contextFor(17)).toMatch(/Grupo de edad \(solo una referencia para tu registro\): persona joven \(16 a 19/);
    expect(await contextFor(24)).toMatch(/Grupo de edad \(solo una referencia para tu registro\): persona joven adulta \(20 a 30/);
    expect(await contextFor(45)).toMatch(/Grupo de edad \(solo una referencia para tu registro\): persona adulta \(31/);
  });

  it('keeps the age line and says it is a hint about tone', async () => {
    const context = await contextFor(24);
    expect(context).toContain('- Edad: 24');
    expect(context).toContain('La persona trae sus propios temas y lleva la conversación');
  });

  it('gives nothing when the age is under 16 (accounts made before the rule)', async () => {
    expect(await contextFor(13)).not.toContain('Grupo de edad');
  });

  it('speaks English to an English-speaking person', async () => {
    const context = await contextFor(24, 'en');
    expect(context).toContain('- Age group (a reference for your register only): a young adult (20 to 30)');
    expect(context).not.toContain('Grupo de edad');
  });
});
