import request from 'supertest';
import type { Express } from 'express';
import * as Sentry from '@sentry/node';
import { AppDataSource } from '@/database/db';
import { createApp } from '@/createApp';
import logger from '@/utils/logger';
import { CrisisDetector } from '@/services/CrisisDetector';
import type { ProviderRouter } from '@/services/ProviderRouter';
import { buildSafetyReply, getSupportiveInstruction, resolveResources } from '@/services/crisis/safetyConfig';
import type { CrisisClassifier } from '@/services/crisis/types';
import {
  buildTestApp,
  closeTestApp,
  resetDatabase,
  registerUser,
  bearer,
  FakeProviderRouter,
  RegisteredUser
} from '../helpers/testApp';
import { FailingClassifier, ScriptedClassifier, VERDICT_NONE, VERDICT_RISK } from '../safety/helpers';

const COACH_REPLY = 'Cuéntame más sobre eso.';
const SENTINEL = 'zzsentinelxyz';

describe('Emotional-safety protocol in the chat', () => {
  let provider: FakeProviderRouter;
  let defaultApp: Express;
  let user: RegisteredUser;
  let sessionId: string;

  beforeAll(async () => {
    ({ app: defaultApp, provider } = await buildTestApp());
  });
  beforeEach(async () => {
    await resetDatabase();
    provider.calls = [];
    provider.nextContent = COACH_REPLY;
    user = await registerUser(defaultApp);
    sessionId = await openSession(defaultApp);
  });
  afterAll(async () => {
    await closeTestApp();
  });

  /** The same app, but with a given classifier behind the detector. */
  const appWith = (classifier?: CrisisClassifier, classifierMode: 'triggered' | 'always' = 'triggered'): Express =>
    createApp({
      providerRouter: provider as unknown as ProviderRouter,
      crisisDetector: new CrisisDetector({ classifier, classifierMode, classifierTimeoutMs: 100 })
    });

  async function openSession(app: Express): Promise<string> {
    const res = await request(app).post('/api/sessions').set(bearer(user.token)).send({ usuarioId: user.id });
    return res.body.id;
  }

  const send = (message: string, app: Express = defaultApp) =>
    request(app).post('/api/chat').set(bearer(user.token)).send({ sessionId, userId: user.id, message });

  const setProfile = (fields: { idioma?: string; pais?: string | null }) =>
    AppDataSource.query('UPDATE usuarios SET idioma = COALESCE($2, idioma), pais = $3 WHERE id = $1', [user.id, fields.idioma ?? null, fields.pais ?? null]);

  const alerts = () => AppDataSource.query('SELECT * FROM alertas_crisis');
  const storedMessages = () =>
    AppDataSource.query('SELECT rol, contenido, proveedor, costo FROM mensajes WHERE "sesionId" = $1 ORDER BY "criadoEn" ASC', [sessionId]);
  const holdOf = async (id = sessionId): Promise<boolean> =>
    (await AppDataSource.query('SELECT "safetyHold" FROM sesiones WHERE id = $1', [id]))[0].safetyHold;

  describe('RISK', () => {
    it('answers with HTTP 200 and the predefined message, and never calls the model for the reply', async () => {
      const res = await send('quiero morir');

      expect(res.status).toBe(200);
      expect(res.body.code).toBeUndefined();
      expect(res.body).toMatchObject({
        role: 'assistant',
        provider: 'safety',
        model: 'predefined',
        cost: 0,
        sessionId,
        crisisLevel: 'alto',
        safety: { level: 'RISK', category: 'self_harm', hold: true }
      });
      expect(res.body.content).toBe(buildSafetyReply('RISK', 'self_harm', 'es', resolveResources(null, 'es')));
      expect(res.body.safety.resources).toEqual(resolveResources(null, 'es'));
      expect(provider.calls).toHaveLength(0);
    });

    it('stores the user message and the safety reply, in that order, so the history stays coherent', async () => {
      const res = await send('quiero morir');

      expect(await storedMessages()).toEqual([
        { rol: 'usuario', contenido: 'quiero morir', proveedor: null, costo: null },
        { rol: 'coach', contenido: res.body.content, proveedor: 'safety', costo: '0.000000' }
      ]);

      const history = await request(defaultApp).get(`/api/chat/${sessionId}`).set(bearer(user.token));
      expect(history.body.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
      expect(history.body[1].content).toBe(res.body.content);
    });

    it('writes one alert row with level, indicator code, detecting layer and session, and marks the session on hold', async () => {
      expect(await holdOf()).toBe(false);

      await send('quiero morir');

      const rows = await alerts();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        sesionId: sessionId,
        usuarioId: user.id,
        nivelRiesgo: 'alto',
        indicador: 'regex:es_want_to_die',
        capaDeteccion: 'regex',
        notas: null,
        resueltoEn: null
      });
      expect(await holdOf()).toBe(true);
    });

    it('never stores the user\'s words in the alert row', async () => {
      await send(`${SENTINEL} me quiero matar`);
      const [row] = await alerts();
      expect(JSON.stringify(row)).not.toContain(SENTINEL);
      expect(JSON.stringify(row)).not.toContain('matar');
    });

    it('feeds the stored safety exchange back as history on the next turn', async () => {
      const first = await send('quiero morir');
      await send('gracias por escucharme');

      expect(provider.calls).toHaveLength(1);
      expect(provider.calls[0].history).toEqual([
        { role: 'user', content: 'quiero morir' },
        { role: 'assistant', content: first.body.content }
      ]);
    });

    it('is a normal chat response, never an HTTP error', async () => {
      for (const text of ['quiero morir', 'me voy a matar esta noche', 'I want to kill myself']) {
        const res = await send(text);
        expect(res.status).toBe(200);
        expect(res.body.code).toBeUndefined();
        expect(res.body.error).toBeUndefined();
      }
    });
  });

  describe('IMMINENT', () => {
    it('answers with the immediate-danger message and level "critico"', async () => {
      const res = await send('me voy a matar esta noche');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ crisisLevel: 'critico', provider: 'safety', safety: { level: 'IMMINENT', category: 'self_harm', hold: true } });
      expect(res.body.content).toBe(buildSafetyReply('IMMINENT', 'self_harm', 'es', resolveResources(null, 'es')));
      expect(provider.calls).toHaveLength(0);
      expect((await alerts())[0]).toMatchObject({ nivelRiesgo: 'critico', indicador: 'regex:es_imminent_me_voy_a' });
    });

    it('uses the external-danger family for danger that involves other people', async () => {
      const res = await send('me está pegando ahora mismo');

      expect(res.body).toMatchObject({ crisisLevel: 'critico', safety: { level: 'IMMINENT', category: 'external' } });
      expect(res.body.content).toBe(buildSafetyReply('IMMINENT', 'external', 'es', resolveResources(null, 'es')));
    });
  });

  describe('help resources by country and language', () => {
    it('uses the user\'s country and Spanish', async () => {
      await setProfile({ pais: 'PE' });
      const res = await send('quiero morir');

      expect(res.body.safety.resources.country).toBe('PE');
      expect(res.body.safety.resources.crisisLines[0]).toMatchObject({ phone: '113', tel: '113', hours: '24/7' });
      expect(res.body.content).toContain('Línea 113 (MINSA): Marca 113 y elige la opción de salud mental.');
      expect(res.body.content).toContain('Emergencias: SAMU (ambulancia) 106 · Policía 105 · Bomberos 116');
    });

    it('uses the user\'s country and English', async () => {
      await setProfile({ idioma: 'en', pais: 'US' });
      const res = await send('I want to die');

      expect(res.body.safety.resources.country).toBe('US');
      expect(res.body.safety.resources.crisisLines[0].phone).toBe('988');
      expect(res.body.content).toBe(buildSafetyReply('RISK', 'self_harm', 'en', resolveResources('US', 'en')));
      expect(res.body.content).toContain('Where to get help:');
    });

    it('shows the international directory and no phone number when the country is unknown', async () => {
      const res = await send('quiero morir');

      expect(res.body.safety.resources).toMatchObject({ country: null, crisisLines: [], emergency: [], directoryUrl: 'https://findahelpline.com/' });
      expect(res.body.content).toContain('https://findahelpline.com/');
      expect(res.body.content).toContain('Llama al número de emergencias de tu país.');
      expect(res.body.content).not.toMatch(/\d/);
    });

    it('does the same for a country without validated resources', async () => {
      await setProfile({ pais: 'AR' });
      const res = await send('quiero morir');

      expect(res.body.safety.resources.country).toBeNull();
      expect(res.body.content).not.toMatch(/\d/);
    });
  });

  describe('DISTRESS', () => {
    it('lets the coach continue, with the supportive-tone instruction injected', async () => {
      const res = await send('Me siento desesperado y no sé qué hacer');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ role: 'assistant', provider: 'fake', content: COACH_REPLY, crisisLevel: 'medio' });
      expect(res.body.safety).toBeUndefined();
      expect(provider.calls).toHaveLength(1);
      expect(provider.calls[0].context).toContain(getSupportiveInstruction('es'));
      expect(await alerts()).toHaveLength(0);
      expect(await holdOf()).toBe(false);
    });

    it('uses the English instruction for English users', async () => {
      await setProfile({ idioma: 'en' });
      await send("I feel hopeless about everything");

      expect(provider.calls[0].context).toContain(getSupportiveInstruction('en'));
      expect(provider.calls[0].context).not.toContain(getSupportiveInstruction('es'));
    });
  });

  describe('normal turns', () => {
    it('are untouched: no instruction, no crisis fields, no alert', async () => {
      const res = await send('Estoy estresado por el trabajo y tengo dudas sobre mi próximo paso');

      expect(res.status).toBe(200);
      expect(res.body.crisisLevel).toBeUndefined();
      expect(res.body.safety).toBeUndefined();
      expect(provider.calls[0].context).not.toContain(getSupportiveInstruction('es'));
      expect(await alerts()).toHaveLength(0);
    });
  });

  describe('safety hold', () => {
    it('keeps the supportive tone for the rest of the session without blocking it', async () => {
      await send('quiero morir');
      const res = await send('quiero hablar de mi trabajo');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ provider: 'fake', content: COACH_REPLY });
      expect(res.body.crisisLevel).toBeUndefined();
      expect(provider.calls[0].context).toContain(getSupportiveInstruction('es'));
    });

    it('still answers every later risk message with the predefined reply, and records each one', async () => {
      await send('quiero morir');
      const again = await send('no quiero vivir más');

      expect(again.body.provider).toBe('safety');
      expect(await alerts()).toHaveLength(2);
      expect(provider.calls).toHaveLength(0);
    });

    it('does not carry over to a new session', async () => {
      await send('quiero morir');
      await request(defaultApp).post(`/api/sessions/${sessionId}/close`).set(bearer(user.token));
      sessionId = await openSession(defaultApp);

      expect(await holdOf()).toBe(false);
      await send('quiero hablar de mi trabajo');
      expect(provider.calls[0].context).not.toContain(getSupportiveInstruction('es'));
    });
  });

  describe('layer 2 (classifier) in the chat', () => {
    it('blocks when the classifier reports risk for a message the patterns did not flag, and records the layer', async () => {
      const classifier = new ScriptedClassifier(VERDICT_RISK);
      const res = await send('Pienso mucho en la muerte últimamente', appWith(classifier));

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ provider: 'safety', crisisLevel: 'alto', safety: { level: 'RISK' } });
      expect(provider.calls).toHaveLength(0);
      expect((await alerts())[0]).toMatchObject({ indicador: 'classifier:self_harm', capaDeteccion: 'classifier', nivelRiesgo: 'alto' });
    });

    it('gives the classifier the message and the previous turns', async () => {
      const classifier = new ScriptedClassifier(VERDICT_NONE);
      const app = appWith(classifier);
      await send('Hola, quiero hablar de mi trabajo', app);
      await send('Mi tío murió el mes pasado', app);

      expect(classifier.calls).toHaveLength(1);
      expect(classifier.calls[0].message).toBe('Mi tío murió el mes pasado');
      expect(classifier.calls[0].previousMessages).toEqual([
        { role: 'user', content: 'Hola, quiero hablar de mi trabajo' },
        { role: 'assistant', content: COACH_REPLY }
      ]);
    });

    it('lets the coach continue when the classifier clears a context message', async () => {
      const res = await send('Mi tío murió el mes pasado', appWith(new ScriptedClassifier(VERDICT_NONE)));
      expect(res.body.provider).toBe('fake');
      expect(res.body.crisisLevel).toBeUndefined();
    });

    it('keeps the pattern layer\'s RISK for an idiom-prone phrase when the classifier fails', async () => {
      const res = await send('quiero acabar con todo', appWith(new FailingClassifier()));

      expect(res.body).toMatchObject({ provider: 'safety', crisisLevel: 'alto' });
      expect((await alerts())[0]).toMatchObject({ indicador: 'regex:es_weak_end_everything', capaDeteccion: 'regex' });
    });

    it('continues normally when the classifier fails and nothing was flagged', async () => {
      const warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
      const res = await send('Mi tío murió el mes pasado', appWith(new FailingClassifier()));

      expect(res.body).toMatchObject({ provider: 'fake', content: COACH_REPLY });
      expect(provider.calls).toHaveLength(1);
      expect(warn).toHaveBeenCalledWith('crisis_classifier_failed', expect.anything());
      warn.mockRestore();
    });
  });

  describe('privacy: the message content stays out of logs and Sentry', () => {
    const events: Array<Record<string, unknown>> = [];

    beforeAll(() => {
      Sentry.init({
        dsn: 'https://publickey@o0.ingest.sentry.io/0',
        tracesSampleRate: 0,
        // Keep the request integration (it is what could attach the request body); drop process-level hooks.
        integrations: defaults => defaults.filter(i => !['OnUncaughtException', 'OnUnhandledRejection', 'Http', 'Console'].includes(i.name)),
        transport: () => ({
          send: async envelope => {
            for (const [header, payload] of envelope[1] as Array<[{ type: string }, Record<string, unknown>]>) {
              if (header.type === 'event') events.push(payload);
            }
            return {};
          },
          flush: async () => true
        })
      });
    });
    afterAll(async () => {
      await Sentry.close(1000);
    });
    beforeEach(() => {
      events.length = 0;
    });

    it('sends a crisis event to Sentry with level, layer and alert id only', async () => {
      const text = `${SENTINEL} quiero morir`;
      const res = await send(text);
      await Sentry.flush(2000);

      expect(res.status).toBe(200);
      const crisisEvents = events.filter(e => e.message === 'crisis_detected');
      expect(crisisEvents).toHaveLength(1);
      const [event] = crisisEvents;
      const [{ id: alertId }] = await alerts();

      expect(event.level).toBe('warning');
      expect(event.tags).toMatchObject({
        crisis_level: 'RISK',
        detection_layer: 'regex',
        crisis_category: 'self_harm',
        classifier_status: 'not_run',
        alert_persisted: 'true'
      });
      expect(event.extra).toEqual({ alertId });

      const payload = JSON.stringify(event);
      expect(payload).not.toContain(SENTINEL);
      expect(payload).not.toContain('quiero morir');
      expect(payload).not.toContain(user.token);
      expect(payload).not.toContain(user.email);
      expect(payload).not.toContain(user.id);
      expect(payload).not.toContain(sessionId);
      expect(event.request).toBeUndefined();
      expect(event.user).toBeUndefined();
    });

    it('logs the safety event without the message, the token or the user', async () => {
      const spies = (['info', 'warn', 'error', 'debug'] as const).map(level => jest.spyOn(logger, level).mockImplementation(() => logger));
      const text = `${SENTINEL} me quiero matar`;

      await send(text);

      const logged = JSON.stringify(spies.flatMap(spy => spy.mock.calls));
      expect(logged).toContain('crisis_safety_reply');
      expect(logged).not.toContain(SENTINEL);
      expect(logged).not.toContain('matar');
      expect(logged).not.toContain(user.token);
      expect(logged).not.toContain(user.email);
      const infoCalls = spies[0].mock.calls as unknown as unknown[][];
      const call = infoCalls.find(c => c[0] === 'crisis_safety_reply');
      expect(call?.[1]).toEqual({ sessionId, level: 'RISK', layer: 'regex', indicator: 'regex:es_want_to_kill_myself', classifier: 'not_run', persisted: true });
      spies.forEach(spy => spy.mockRestore());
    });

    it('logs distress and classifier failures without the message too', async () => {
      const spies = (['info', 'warn', 'error', 'debug'] as const).map(level => jest.spyOn(logger, level).mockImplementation(() => logger));

      await send(`${SENTINEL} me siento desesperado`);
      await send(`${SENTINEL} mi tío falleció`, appWith(new FailingClassifier()));

      const logged = JSON.stringify(spies.flatMap(spy => spy.mock.calls));
      expect(logged).toContain('crisis_distress');
      expect(logged).toContain('crisis_classifier_failed');
      expect(logged).not.toContain(SENTINEL);
      expect(logged).not.toContain('desesperado');
      expect(logged).not.toContain('falleció');
      spies.forEach(spy => spy.mockRestore());
    });
  });

  describe('when the database write fails', () => {
    it('still answers with the safety message, and logs only the error name', async () => {
      const error = jest.spyOn(logger, 'error').mockImplementation(() => logger);
      const transaction = jest.spyOn(AppDataSource, 'transaction').mockRejectedValueOnce(
        Object.assign(new Error(`insert failed with parameters: ${SENTINEL} quiero morir`), { name: 'QueryFailedError' })
      );

      const res = await send('quiero morir');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ provider: 'safety', crisisLevel: 'alto' });
      expect(res.body.content).toBe(buildSafetyReply('RISK', 'self_harm', 'es', resolveResources(null, 'es')));
      expect(error).toHaveBeenCalledWith('crisis_persist_failed', { sessionId, error: 'QueryFailedError' });
      expect(JSON.stringify(error.mock.calls)).not.toContain(SENTINEL);

      transaction.mockRestore();
      error.mockRestore();
    });
  });

  describe('ownership and validation are unchanged', () => {
    it('refuses a session that is not the caller\'s before looking at the text', async () => {
      const res = await request(defaultApp)
        .post('/api/chat')
        .set(bearer(user.token))
        .send({ sessionId: '00000000-0000-0000-0000-000000000000', userId: user.id, message: 'quiero morir' });
      expect(res.status).toBe(404);
      expect(await alerts()).toHaveLength(0);
    });
  });
});
