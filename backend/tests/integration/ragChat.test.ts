import request from 'supertest';
import type { Express } from 'express';
import { AppDataSource } from '@/database/db';
import { getRagConfig, type RagConfig } from '@/config/rag';
import type { KnowledgeChunk, KnowledgeRetriever, RetrievalContext } from '@/utils/knowledgeSearch';
import { getSupportiveInstruction } from '@/services/crisis/safetyConfig';
import { buildTestApp, closeTestApp, resetDatabase, registerUser, bearer, FakeProviderRouter, RegisteredUser } from '../helpers/testApp';

const LONG = `${'Una pregunta abierta que ayuda a la persona a mirar su situación desde otro ángulo. '.repeat(15)}FINAL-DEL-FRAGMENTO`;

class FakeRetriever implements KnowledgeRetriever {
  config: RagConfig = getRagConfig({});
  calls: Array<{ query: string; idioma: string; allowFaith: boolean; phase?: string | null; excludeIds: string[] }> = [];
  chunks: KnowledgeChunk[] = [];

  async search(query: string, idioma: string, options?: RetrievalContext): Promise<KnowledgeChunk[]> {
    this.calls.push({ query, idioma, allowFaith: options?.allowFaith === true, phase: options?.phase, excludeIds: options?.excludeIds ?? [] });
    return this.chunks;
  }
}

/** The block the RAG adds to the prompt ('' when there is none). The system prompt itself also talks about the knowledge base. */
const ragBlock = (context: string | undefined): string => {
  const start = (context ?? '').search(/--- (APOYO DE LA BASE DE CONOCIMIENTO|KNOWLEDGE BASE SUPPORT)/);
  return start < 0 ? '' : (context as string).slice(start);
};

/** What the coach is shown from the corpus in a chat turn, and what is recorded about it. */
describe('Chat with the knowledge base', () => {
  let app: Express;
  let provider: FakeProviderRouter;
  let knowledge: FakeRetriever;
  let user: RegisteredUser;
  let sessionId: string;

  beforeAll(async () => {
    knowledge = new FakeRetriever();
    ({ app, provider } = await buildTestApp({ knowledge }));
  });
  afterAll(async () => {
    await closeTestApp();
  });
  beforeEach(async () => {
    await resetDatabase();
    provider.calls = [];
    knowledge.calls = [];
    knowledge.config = getRagConfig({});
    knowledge.chunks = [
      { id: '11111111-1111-4111-8111-111111111111', archivo: '01_marco_agente_coach_es.md', seccion: 'Etapa 6 — CONCRETAR', contenido: LONG, similarity: 0.62345 },
      { id: '22222222-2222-4222-8222-222222222222', archivo: '09_guias_por_tema_de_vida_es.md', seccion: 'B. Trabajo', contenido: 'Segundo fragmento corto.', similarity: 0.41 }
    ];
    user = await registerUser(app);
    const session = await request(app).post('/api/sessions').set(bearer(user.token)).send({ usuarioId: user.id });
    sessionId = session.body.id;
  });

  const send = (message: string) => request(app).post('/api/chat').set(bearer(user.token)).send({ sessionId, userId: user.id, message });
  const coachRow = async () => (await AppDataSource.query(`SELECT "ragChunks" FROM mensajes WHERE "sesionId" = $1 AND rol = 'coach'`, [sessionId]))[0];

  it('puts the retrieved text in the prompt: up to 800 characters of each fragment, without file names or section titles', async () => {
    const res = await send('Quiero cambiar de trabajo pero no sé cómo empezar');

    expect(res.status).toBe(200);
    const context = ragBlock(provider.calls[0].context);
    expect(context).toContain('APOYO DE LA BASE DE CONOCIMIENTO');
    expect(context).toContain('1) [TEMA] Una pregunta abierta');
    expect(context).toContain('2) [TEMA] Segundo fragmento corto.');
    expect(context).not.toContain('FINAL-DEL-FRAGMENTO'); // cut at 800, not the whole fragment
    const first = context.split('\n').find(line => line.startsWith('1) ')) as string;
    expect(first.length).toBeGreaterThan(700);
    expect(first.length).toBeLessThanOrEqual(812);
    expect(context).not.toContain('01_marco_agente_coach_es.md');
    expect(context).not.toContain('CONCRETAR');
    expect(context).not.toContain('RELEVANT KNOWLEDGE BASE');
  });

  it('looks up the message together with the step of the process', async () => {
    await send('Quiero cambiar de trabajo pero no sé cómo empezar');

    expect(knowledge.calls).toHaveLength(1);
    expect(knowledge.calls[0].query).toContain('Quiero cambiar de trabajo pero no sé cómo empezar');
    expect(knowledge.calls[0].query).toContain('Paso del coaching: enfocar');
    expect(knowledge.calls[0].idioma).toBe('es');
  });

  it('also looks up the goal of the session', async () => {
    const goal = await request(app)
      .post('/api/goals')
      .set(bearer(user.token))
      .send({ usuarioId: user.id, description: 'Quiero un mejor equilibrio', goal: 'Trabajar 40 horas semanales', reality: 'r', options: ['o'], will: 'w' });
    await request(app).post(`/api/sessions/${sessionId}/close`).set(bearer(user.token));
    const next = await request(app).post('/api/sessions').set(bearer(user.token)).send({ usuarioId: user.id, goalId: goal.body.id });
    sessionId = next.body.id;

    await send('Empecemos');

    expect(knowledge.calls[0].query).toContain('Meta: Trabajar 40 horas semanales');
  });

  it('records which fragments the coach was shown (id, source, similarity), and nothing of what the person wrote', async () => {
    await send('Texto privado de la persona');

    const row = await coachRow();
    expect(row.ragChunks).toEqual([
      { id: '11111111-1111-4111-8111-111111111111', archivo: '01_marco_agente_coach_es.md', seccion: 'Etapa 6 — CONCRETAR', similarity: 0.623, kind: 'tema' },
      { id: '22222222-2222-4222-8222-222222222222', archivo: '09_guias_por_tema_de_vida_es.md', seccion: 'B. Trabajo', similarity: 0.41, kind: 'tema' }
    ]);
    expect(JSON.stringify(row.ragChunks)).not.toContain('Texto privado');
  });

  it('does not allow the faith fragments when the person has not spoken about faith', async () => {
    await send('Quiero cambiar de trabajo pero no sé cómo empezar');

    expect(knowledge.calls[0].allowFaith).toBe(false);
  });

  it('allows the faith fragments once the person brings faith up, and keeps them for the next turns', async () => {
    await send('Rezo cada día y quiero decidir bien mi carrera');
    expect(knowledge.calls[0].allowFaith).toBe(true);

    await send('Sí, no sé qué hacer ahora');
    expect(knowledge.calls[1].allowFaith).toBe(true);
  });

  it('shows the directive style as firm about the process and never about the content', async () => {
    await AppDataSource.query('UPDATE usuarios SET "estiloCoaching" = $1 WHERE id = $2', ['directive', user.id]);

    await send('Quiero cambiar de trabajo');

    const context = provider.calls[0].context as string;
    expect(context).toContain('firme con el proceso');
    expect(context).toContain('el contenido y las decisiones son siempre de la persona');
    expect(context).not.toContain('desafía la complacencia');
  });

  it('tells the retriever the current step, and does not repeat in the next turns the fragments it just showed', async () => {
    await send('Quiero cambiar de trabajo');
    expect(knowledge.calls[0].phase).toBe('FOCUS');
    expect(knowledge.calls[0].excludeIds).toEqual([]);

    await send('No sé por dónde empezar');
    expect(knowledge.calls[1].excludeIds.sort()).toEqual(['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']);
  });

  it('does not show the trace to the client in the history', async () => {
    await send('Hola');

    const history = await request(app).get(`/api/chat/${sessionId}`).set(bearer(user.token));
    expect(history.status).toBe(200);
    expect(JSON.stringify(history.body)).not.toContain('ragChunks');
    expect(JSON.stringify(history.body)).not.toContain('11111111-1111');
  });

  it('adds nothing, and records null, when no fragment is similar enough', async () => {
    knowledge.chunks = [];

    const res = await send('hola');

    expect(res.status).toBe(200);
    expect(ragBlock(provider.calls[0].context)).toBe('');
    expect((await coachRow()).ragChunks).toBeNull();
  });

  it('does not look anything up when it is switched off, and the chat still answers', async () => {
    knowledge.config = getRagConfig({ RAG_ENABLED: 'false' });

    const res = await send('Quiero cambiar de trabajo');

    expect(res.status).toBe(200);
    expect(knowledge.calls).toHaveLength(0);
    expect(ragBlock(provider.calls[0].context)).toBe('');
    expect((await coachRow()).ragChunks).toBeNull();
  });

  it('does not use the corpus in a turn of distress: the supportive tone only', async () => {
    const res = await send('Me siento desesperado y no sé qué hacer');

    expect(res.status).toBe(200);
    expect(res.body.crisisLevel).toBe('medio');
    expect(knowledge.calls).toHaveLength(0);
    expect(provider.calls[0].context).toContain(getSupportiveInstruction('es'));
    expect(ragBlock(provider.calls[0].context)).toBe('');
    expect((await coachRow()).ragChunks).toBeNull();
  });

  it('does not use the corpus in a session that is on safety hold, even for an ordinary message', async () => {
    await AppDataSource.query('UPDATE sesiones SET "safetyHold" = true WHERE id = $1', [sessionId]);

    await send('Quiero ordenar mi semana');

    expect(knowledge.calls).toHaveLength(0);
    expect(ragBlock(provider.calls[0].context)).toBe('');
  });

  it('does not look anything up for a safety reply (no coach turn happens)', async () => {
    const res = await send('quiero morir');

    expect(res.body.safety).toBeDefined();
    expect(knowledge.calls).toHaveLength(0);
    expect(provider.calls).toHaveLength(0);
  });

  it('uses the English texts for an English-speaking person', async () => {
    await AppDataSource.query(`UPDATE usuarios SET idioma = 'en' WHERE id = $1`, [user.id]);

    await send('I want to change jobs');

    expect(knowledge.calls[0].idioma).toBe('en');
    expect(knowledge.calls[0].query).toContain('Coaching step: focus');
    expect(ragBlock(provider.calls[0].context)).toContain('KNOWLEDGE BASE SUPPORT');
  });
});
