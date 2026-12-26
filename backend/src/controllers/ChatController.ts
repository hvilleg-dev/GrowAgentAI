import { Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { ProviderRouter } from '@/services/ProviderRouter';
import type { LLMResponse } from '@/types/providers';
import { CrisisDetector } from '@/services/CrisisDetector';
import { BudgetService, degradedOptions, getDegradedInstruction, parseDegradedCap } from '@/services/cost/BudgetService';
import { AppDataSource } from '@/database/db';
import { Mensaje, Usuario, Goal, Sesion, AlertaCrisis, CostePorProveedor } from '@/database/entities';
import { NotFoundError } from '@/errors/AppError';
import { getSystemPrompt } from '@/utils/knowledgeBase';
import { faithIsOpen } from '@/config/faithGate';
import { ragKindOf } from '@/config/ragKinds';
import { buildRagQuery, createKnowledgeRetriever, formatKnowledgeContext, type KnowledgeRetriever } from '@/utils/knowledgeSearch';
import { resolveUserId, findOwnedSession } from '@/utils/ownership';
import { MAX_CHAT_MESSAGE_LENGTH } from '@/utils/validators';
import { getCoachingPhase, getCoachingPhaseStep, getLegacyStageForPhase } from '@/types/coaching';
import { parseCoachingState } from '@/services/CoachingStateParser';
import { gatePhase } from '@/services/coaching/phaseGate';
import { filterMemory, listMemory, memoryActive, memoryContext, memoryInstruction, saveMemory, blockMemory } from '@/services/coaching/sessionMemory';
import * as Sentry from '@sentry/node';
import logger from '@/utils/logger';
import { isBlockingLevel, type CrisisAssessment } from '@/services/crisis/types';
import { buildSafetyReply, getSupportiveInstruction, resolveResources, toSafetyLanguage } from '@/services/crisis/safetyConfig';
import { reportCrisisToSentry, toAlertRiskLevel, toLegacyCrisisLevel } from '@/services/crisis/crisisReporting';
import { ageGuidance } from '@/config/ageBands';

/** How many of the most recent stored messages are sent to the model as conversation context. */
const HISTORY_MESSAGE_LIMIT = 20;
/** A corpus fragment shown in one of the coach's last turns is not shown again. */
const RAG_NO_REPEAT_TURNS = 6;

export class ChatController {
  constructor(
    private router: ProviderRouter,
    private crisisDetector: CrisisDetector,
    private budget: BudgetService = new BudgetService(),
    private knowledge: KnowledgeRetriever = createKnowledgeRetriever()
  ) {}

  async chat(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { sessionId, userId: claimedUserId, message } = req.body;

      if (!sessionId || !message) {
        res.status(400).json({
          error: 'Missing required fields: sessionId, message'
        });
        return;
      }

      if (typeof message !== 'string' || message.length > MAX_CHAT_MESSAGE_LENGTH) {
        res.status(400).json({
          error: `message must be text of at most ${MAX_CHAT_MESSAGE_LENGTH} characters`,
          code: 'VALIDATION_ERROR'
        });
        return;
      }

      // Identity comes from the token; a userId in the body is accepted only if it is the same user.
      const userId = resolveUserId(req, claimedUserId);

      const startTime = Date.now();
      const mensajeRepo = AppDataSource.getRepository(Mensaje);
      const sesionRepo = AppDataSource.getRepository(Sesion);
      const usuarioRepo = AppDataSource.getRepository(Usuario);

      // Get user profile for context
      const usuario = await usuarioRepo.findOne({ where: { id: userId } });
      if (!usuario) {
        throw new NotFoundError('Usuario');
      }

      // The session must be the caller's own: someone else's answers 404 before anything is read,
      // written or sent to the model (its history and goal would otherwise end up in the reply).
      const sesion = await findOwnedSession(sessionId, userId);

      // Reject if session is closed or expired
      if (sesion.status === 'CLOSED') {
        res.status(409).json({ code: 'SESSION_CLOSED', message: 'Session is closed' });
        return;
      }
      if (sesion.expiresAt && new Date(sesion.expiresAt) <= new Date()) {
        res.status(409).json({ code: 'SESSION_CLOSED', message: 'Session has expired' });
        return;
      }

      // Enforce single-device ownership — prevent dual sessions
      const requestDeviceId = req.headers['x-device-id'] as string | undefined;
      if (requestDeviceId && sesion.deviceId && sesion.deviceId !== requestDeviceId) {
        res.status(403).json({ code: 'DEVICE_MISMATCH', message: 'This session belongs to another device' });
        return;
      }

      // Get Goal context if session has goalId
      let goalContext = '';
      let goalTitle = '';
      if (sesion.goalId) {
        const goalRepo = AppDataSource.getRepository(Goal);
        const goal = await goalRepo.findOne({ where: { id: sesion.goalId, usuarioId: userId } });
        if (goal) {
          // Auto-advance status when coaching starts
          if (goal.status === 'not_started') {
            goal.status = 'in_progress';
            await goalRepo.save(goal);
          }
          goalTitle = goal.goal;
          const isEnglish = usuario.idioma === 'en';
          goalContext = isEnglish ? `
--- GOAL CONTEXT ---
Goal: ${goal.goal}
${goal.description ? `Description: ${goal.description}` : ''}
Current reality: ${goal.reality || 'Not yet explored'}
Options identified: ${goal.options?.join(', ') || 'Not yet explored'}
Commitment: ${goal.will || 'Not yet defined'}
Status: ${goal.status}
--------------------` : `
--- CONTEXTO DEL OBJETIVO ---
Meta: ${goal.goal}
${goal.description ? `Descripción: ${goal.description}` : ''}
Realidad actual: ${goal.reality || 'Pendiente de explorar'}
Opciones identificadas: ${goal.options?.join(', ') || 'Pendiente de explorar'}
Compromiso: ${goal.will || 'Pendiente de definir'}
Estado: ${goal.status}
--------------------`;
        }
      }

      // Fetch conversation history from DB: the most recent messages (excluding the current one),
      // read newest-first so the limit keeps the latest context, then put back in chronological order.
      const recentMessages = await mensajeRepo.find({
        where: { sesionId: sessionId },
        order: { criadoEn: 'DESC' },
        take: HISTORY_MESSAGE_LIMIT
      });
      const priorMessages = recentMessages.reverse();
      const history = priorMessages.map(m => ({
        role: (m.rol === 'usuario' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: m.contenido
      }));

      // Emotional-safety check: pattern layer first, then the classifier when the pattern layer is inconclusive.
      const crisis = await this.crisisDetector.assess(message, { previousMessages: history });

      // RISK / IMMINENT: answer with the predefined safety message (HTTP 200, no model call for the reply).
      if (isBlockingLevel(crisis.level)) {
        await this.respondWithSafetyMessage(res, { usuario, sesion, sessionId, message, crisis, startTime });
        return;
      }

      // Save user message
      const userMessage = new Mensaje();
      userMessage.id = uuidv4();
      userMessage.sesionId = sessionId;
      userMessage.rol = 'usuario';
      userMessage.contenido = message;
      userMessage.etapa = sesion.etapaActual;
      userMessage.criadoEn = new Date();
      await mensajeRepo.save(userMessage);

      // Load system prompt from knowledge base (language-aware)
      const kbSystemPrompt = getSystemPrompt(usuario.idioma || 'es');

      const styleMap: Record<string, string> = {
        supportive: usuario.idioma === 'en'
          ? 'warm, empathetic, encouraging — acknowledge concrete progress without overpraising, normalize difficulty'
          : 'cálido, empático y motivador — reconoce avances concretos sin elogiar de más, normaliza la dificultad',
        directive: usuario.idioma === 'en'
          ? 'clear and firm about the process — keep the conversation heading to what the person wanted to leave with and name what you notice with respect; the content and every decision stay with the person, and you offer no advice they did not ask for'
          : 'claro y firme con el proceso — cuida que la conversación avance hacia lo que la persona quiso llevarse y señala con respeto lo que observas; el contenido y las decisiones son siempre de la persona, y no das consejos que no pidió',
        socratic: usuario.idioma === 'en'
          ? 'Socratic — guide with questions, never give solutions directly'
          : 'socrático — guía con preguntas, nunca des soluciones directamente',
        collaborative: usuario.idioma === 'en'
          ? 'collaborative partner — think out loud together, co-create solutions'
          : 'compañero colaborativo — piensa en voz alta juntos, co-crea soluciones'
      };
      const styleDescription = styleMap[usuario.estiloCoaching || 'supportive'] || styleMap['supportive'];

      // DISTRESS (or a session that already received a safety reply): the coach continues, in a supportive tone.
      const needsSupportiveTone = crisis.level === 'DISTRESS' || sesion.safetyHold;

      // Append client-specific context to KB system prompt
      const currentPhase = getCoachingPhase(sesion.etapaActual);
      const currentStep = getCoachingPhaseStep(currentPhase);

      // Knowledge base: fragments close to what the person says, the goal and the step of the process. Not while the
      // person is in distress: the corpus holds probing questions that do not belong in a supportive turn.
      // Faith fragments are only available when the person has spoken about faith (config/faithGate.ts).
      const allowFaith = faithIsOpen([...priorMessages.filter(m => m.rol === 'usuario').map(m => m.contenido), message]);
      // Fragments the coach was shown in its last turns are not repeated.
      const recentlyShownChunkIds = priorMessages
        .filter(m => m.rol === 'coach')
        .slice(-RAG_NO_REPEAT_TURNS)
        .flatMap(m => (m.ragChunks ?? []).map(chunk => chunk.id));
      let knowledgeContext = '';
      let ragTrace: Array<{ id: string; archivo: string; seccion: string; similarity: number; kind: string }> = [];
      if (this.knowledge.config.enabled && !needsSupportiveTone) {
        const relevantChunks = await this.knowledge.search(
          buildRagQuery({ message, phase: currentPhase, goal: goalTitle, idioma: usuario.idioma }),
          usuario.idioma || 'es',
          { allowFaith, phase: currentPhase, excludeIds: recentlyShownChunkIds }
        );
        knowledgeContext = formatKnowledgeContext(relevantChunks, usuario.idioma, this.knowledge.config.chunkMaxChars);
        ragTrace = relevantChunks.map(chunk => ({
          id: chunk.id,
          archivo: chunk.archivo,
          seccion: chunk.seccion,
          similarity: Math.round(chunk.similarity * 1000) / 1000,
          kind: chunk.kind ?? ragKindOf(chunk.archivo)
        }));
        logger.info('rag_retrieval', { sessionId, count: ragTrace.length, topSimilarity: ragTrace[0]?.similarity ?? null });
      } else {
        logger.info('rag_retrieval', { sessionId, count: 0, skipped: needsSupportiveTone ? 'supportive' : 'disabled' });
      }
      const isEnglish = usuario.idioma === 'en';
      const processContext = isEnglish ? `
--- FIVE-STEP PROCESS STATE ---
- Phase saved when this turn started: ${currentPhase}
- User-facing step: ${currentStep} of 5
- Legacy database stage: ${sesion.etapaActual}
- Session outcome: ${sesion.objetivo || 'Not yet defined'}
- Use the conversation history to decide whether to stay in this phase, move forward, or revisit an earlier one. Do not force a rigid sequence.
- Append the private GROW_STATE marker required by the system prompt at the end of your response.
---
USER PROFILE FOR THIS SESSION:
- Name: ${usuario.nombre}
- Age: ${usuario.edad || 'not provided'}
${ageGuidance(usuario.edad, 'en')}
- Gender: ${usuario.genero || 'not provided'}
${usuario.ocupacion ? `- Occupation: ${usuario.ocupacion}` : ''}
- Preferred coaching style: ${styleDescription}
- Response language: English` : `
--- ESTADO DEL PROCESO (cinco pasos) ---
- Fase guardada al iniciar este turno: ${currentPhase}
- Paso visible: ${currentStep} de 5
- Etapa heredada de base de datos: ${sesion.etapaActual}
- Resultado de la sesión: ${sesion.objetivo || 'Pendiente de definir'}
- Usa el historial para decidir si conviene mantener esta fase, avanzar o volver a una anterior. No fuerces una secuencia rígida.
- Al final de la respuesta incluye el marcador privado GROW_STATE requerido por el prompt.
---
PERFIL DEL CLIENTE EN ESTA SESIÓN:
- Nombre: ${usuario.nombre}
- Edad: ${usuario.edad || 'no indicada'}
${ageGuidance(usuario.edad, 'es')}
- Género: ${usuario.genero || 'no indicado'}
${usuario.ocupacion ? `- Ocupación: ${usuario.ocupacion}` : ''}
- Estilo de coaching preferido: ${styleDescription}
- Idioma de respuesta: Español`;

      if (crisis.level === 'DISTRESS') {
        logger.info('crisis_distress', { sessionId, layer: crisis.layer, indicator: crisis.indicator, classifier: crisis.classifier });
      }
      const supportiveContext = needsSupportiveTone ? `\n${getSupportiveInstruction(toSafetyLanguage(usuario.idioma))}` : '';
      // Monthly AI budget: when it is used up the coach keeps answering, in saving mode (no reasoning, short answers).
      const budget = await this.budget.status();
      const saving = budget.state === 'exceeded';
      const savingContext = saving ? `
${getDegradedInstruction(toSafetyLanguage(usuario.idioma))}` : '';
      // Memory between sessions: only if the person turned it on, and never in a turn of distress.
      // Marked even while the memory is off: it can be turned on later in the same session.
      if (crisis.level === 'DISTRESS') await blockMemory(sessionId);
      const remember = !needsSupportiveTone && !sesion.memoriaBloqueada && memoryActive(usuario);
      const memoryLanguage = isEnglish ? 'en' : 'es';
      const rememberedContext = remember
        ? `${memoryContext((await listMemory(usuario.id, { exceptSessionId: sessionId, limit: 1 }))[0], memoryLanguage)}${memoryInstruction(memoryLanguage)}`
        : '';
      const userContext = `${kbSystemPrompt}${processContext}${rememberedContext}${goalContext}${knowledgeContext}${supportiveContext}${savingContext}`;

      // Get AI response with full conversation history
      const response = await this.router.route(
        message,
        userContext,
        undefined,
        history,
        // The coach prompt is the same on every turn: providers that can cache a stable prefix use it as such.
        { ...(saving ? degradedOptions(parseDegradedCap()) : {}), cacheablePrefix: kbSystemPrompt }
      );

      // Extract private phase metadata and persist it using the existing DB enum.
      // This keeps old sessions and PostgreSQL enum values backward-compatible.
      const parsedResponse = parseCoachingState(response.content);
      let phaseChanged = false;
      const gate = gatePhase({
        current: currentPhase,
        proposed: parsedResponse.phase,
        evidence: parsedResponse.evidence,
        personMessages: [...priorMessages.filter(m => m.rol === 'usuario').map(m => m.contenido), message],
        distress: needsSupportiveTone
      });
      if (gate.phase !== currentPhase) {
        const nextLegacyStage = getLegacyStageForPhase(gate.phase);
        if (sesion.etapaActual !== nextLegacyStage) {
          sesion.etapaActual = nextLegacyStage;
          sesion.actualizadaEn = new Date();
          // Only these columns: saving the whole entity would write back what changed while the model was answering.
          await sesionRepo.update({ id: sessionId }, { etapaActual: nextLegacyStage, actualizadaEn: sesion.actualizadaEn });
          phaseChanged = true;
        }
      }
      const resultingPhase = getCoachingPhase(sesion.etapaActual);

      if (remember) {
        const kept = filterMemory(parsedResponse.memory, [...priorMessages.filter(m => m.rol === 'usuario').map(m => m.contenido), message]);
        if (kept) await saveMemory(sessionId, kept);
      }

      // Per-turn telemetry (C-2): never includes message content. Without it there is
      // no way to know whether the model follows the <GROW_STATE> protocol.
      const markerTelemetry = {
        marker_present: parsedResponse.markerPresent,
        marker_valid: parsedResponse.markerValid,
        phase_changed: phaseChanged,
        phase_gate: gate.reason,
        phase: resultingPhase,
        provider: response.provider,
        model: response.model
      };
      logger.info('coaching_marker', { sessionId, ...markerTelemetry });
      Sentry.addBreadcrumb({ category: 'coaching', message: 'coaching_marker', level: 'info', data: markerTelemetry });
      if (parsedResponse.markerPresent && !parsedResponse.markerValid) {
        // A malformed marker points at a prompt/model regression; surface it.
        Sentry.captureMessage('coaching_marker_invalid', { level: 'warning', tags: { model: response.model } });
      }

      // Save coach message without the private state marker.
      const coachMessage = new Mensaje();
      coachMessage.id = uuidv4();
      coachMessage.sesionId = sessionId;
      coachMessage.rol = 'coach';
      coachMessage.contenido = parsedResponse.content;
      coachMessage.etapa = sesion.etapaActual;
      coachMessage.proveedor = response.provider;
      coachMessage.tokensEntrada = response.tokens.input;
      coachMessage.tokensSalida = response.tokens.output;
      // Real usage as the provider reported it; no cost (null) when the model has no listed price.
      coachMessage.costo = response.cost ?? undefined;
      // Which corpus fragments were put in front of the model for this answer (ids and scores, never the person's text).
      coachMessage.ragChunks = ragTrace.length > 0 ? ragTrace : null;
      coachMessage.criadoEn = new Date();
      await mensajeRepo.save(coachMessage);
      await this.recordCost(sessionId, response);

      const latency = Date.now() - startTime;

      res.json({
        id: coachMessage.id,
        content: parsedResponse.content,
        role: 'assistant',
        provider: response.provider,
        model: response.model,
        cost: response.cost,
        latency: latency,
        sessionId: sessionId,
        etapaActual: sesion.etapaActual,
        coachingPhase: resultingPhase,
        coachingStep: getCoachingPhaseStep(resultingPhase),
        timestamp: coachMessage.criadoEn.toISOString(),
        crisisLevel: toLegacyCrisisLevel(crisis.level)
      });
    } catch (error) {
      next(error);
    }
  }

  /** One `costes_por_proveedor` row per answer. A failure here is logged and never affects the reply. */
  private async recordCost(sessionId: string, response: LLMResponse): Promise<void> {
    try {
      const row = new CostePorProveedor();
      row.id = uuidv4();
      row.sesionId = sessionId;
      row.proveedor = response.family ?? (response.provider.startsWith('claude') ? 'claude' : 'openai');
      row.modelo = response.model;
      row.costeTotalUSD = response.cost;
      row.tokensEntrada = response.tokens.input;
      row.tokensSalida = response.tokens.output;
      row.tokensCacheados = response.tokens.cached ?? 0;
      await AppDataSource.getRepository(CostePorProveedor).save(row);
    } catch (error) {
      logger.error('cost_record_failed', { sessionId, error: (error as Error)?.name });
    }
  }

  /**
   * Predefined reply for RISK / IMMINENT: localized, with the help resources for the user's country.
   * It also stores the exchange, the alert row and the session's safety hold in one transaction, then
   * reports the event (without the message) to Sentry. If storing fails, the user still gets the reply.
   */
  private async respondWithSafetyMessage(
    res: Response,
    args: { usuario: Usuario; sesion: Sesion; sessionId: string; message: string; crisis: CrisisAssessment; startTime: number }
  ): Promise<void> {
    const { usuario, sesion, sessionId, message, crisis, startTime } = args;
    const level = crisis.level as 'RISK' | 'IMMINENT';
    const language = toSafetyLanguage(usuario.idioma);
    const resources = resolveResources(usuario.pais, language);
    const content = buildSafetyReply(level, crisis.category ?? 'self_harm', language, resources);

    const userMessage = new Mensaje();
    userMessage.id = uuidv4();
    userMessage.sesionId = sessionId;
    userMessage.rol = 'usuario';
    userMessage.contenido = message;
    userMessage.etapa = sesion.etapaActual;
    userMessage.criadoEn = new Date();

    const safetyMessage = new Mensaje();
    safetyMessage.id = uuidv4();
    safetyMessage.sesionId = sessionId;
    safetyMessage.rol = 'coach';
    safetyMessage.contenido = content;
    safetyMessage.etapa = sesion.etapaActual;
    safetyMessage.proveedor = 'safety';
    safetyMessage.costo = 0;
    // One millisecond later, so the stored order is always user message, then safety reply.
    safetyMessage.criadoEn = new Date(userMessage.criadoEn.getTime() + 1);

    const alert = new AlertaCrisis();
    alert.id = uuidv4();
    alert.sesionId = sessionId;
    alert.usuarioId = usuario.id;
    alert.nivelRiesgo = toAlertRiskLevel(level);
    alert.indicador = crisis.indicator ?? 'unspecified';
    alert.capaDeteccion = crisis.layer;

    let persisted = true;
    try {
      await AppDataSource.transaction(async manager => {
        await manager.save(userMessage);
        await manager.save(alert);
        await manager.update(Sesion, { id: sessionId }, { safetyHold: true, memoria: null });
        await manager.save(safetyMessage);
      });
      sesion.safetyHold = true;
    } catch (error) {
      persisted = false;
      // Name only: database errors can quote the statement's parameters, i.e. the message.
      logger.error('crisis_persist_failed', { sessionId, error: (error as Error)?.name });
    }

    logger.info('crisis_safety_reply', {
      sessionId,
      level,
      layer: crisis.layer,
      indicator: crisis.indicator,
      classifier: crisis.classifier,
      persisted
    });
    reportCrisisToSentry(crisis, persisted ? alert.id : null);

    const resultingPhase = getCoachingPhase(sesion.etapaActual);
    res.json({
      id: safetyMessage.id,
      content,
      role: 'assistant',
      provider: 'safety',
      model: 'predefined',
      cost: 0,
      latency: Date.now() - startTime,
      sessionId,
      etapaActual: sesion.etapaActual,
      coachingPhase: resultingPhase,
      coachingStep: getCoachingPhaseStep(resultingPhase),
      timestamp: safetyMessage.criadoEn.toISOString(),
      crisisLevel: toLegacyCrisisLevel(level),
      safety: {
        level,
        category: crisis.category ?? 'self_harm',
        hold: true,
        resources
      }
    });
  }

  async getHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      // Only the owner can read a conversation; anyone else gets the same 404 as for an unknown session.
      const sesion = await findOwnedSession(req.params.sessionId, resolveUserId(req));

      const mensajeRepo = AppDataSource.getRepository(Mensaje);

      // Get all messages for this session
      const messages = await mensajeRepo.find({
        where: { sesionId: sesion.id },
        order: { criadoEn: 'ASC' }
      });

      // Map to frontend format: criadoEn -> timestamp, rol -> role
      const formattedMessages = messages.map(msg => ({
        id: msg.id,
        sessionId: msg.sesionId,
        role: msg.rol === 'usuario' ? 'user' : 'assistant',
        content: msg.contenido,
        timestamp: msg.criadoEn?.toISOString() || new Date().toISOString()
      }));

      res.json(formattedMessages);
    } catch (error) {
      next(error);
    }
  }
}
