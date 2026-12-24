import { AppDataSource } from '@/database/db';
import { timeZoneForCountry } from '@/config/timeZones';
import { Commitment, Goal, Mensaje, SessionInsight, Sesion, Usuario } from '@/database/entities';
import { createCommitment } from '@/services/progress/CommitmentService';
import { createInsight } from '@/services/progress/InsightService';
import type { BudgetService } from '@/services/cost/BudgetService';
import { SessionCloseAnalyzer, type TranscriptMessage } from '@/services/coaching/SessionCloseAnalyzer';
import logger from '@/utils/logger';

/** At least this many things said by the person before a session is worth reading. */
const MIN_PERSON_MESSAGES = 2;
const MAX_MESSAGES_READ = 60;

/** `TURN_ANALYSIS_MODE=close` turns the analysis of closed sessions on. Anything else (including unset) is off. */
export function closeAnalysisEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TURN_ANALYSIS_MODE === 'close';
}

export type CloseAnalysisOutcome =
  | { status: 'saved'; commitments: number; insight: boolean }
  | { status: 'skipped'; reason: 'not_closed' | 'safety_hold' | 'too_short' | 'already_analysed' | 'already_running' | 'budget_exceeded' | 'no_session' }
  | { status: 'error'; reason: string };

/**
 * After a session is closed, asks the analyzer what is worth saving and stores it as PROPOSALS (status `proposed`):
 * a commitment or a learning only counts once the person accepts it. It never throws and never delays the close.
 *
 * It does nothing for a session that had a safety reply (the conversation was about something else), for one with
 * too little said, when the monthly AI budget is used up, or when proposals already exist for the session.
 */
export class SessionCloseAnalysis {
  /** Sessions being read now: the button and the timer can close the same one at almost the same moment. */
  private readonly running = new Set<string>();

  constructor(private readonly analyzer: SessionCloseAnalyzer, private readonly budget?: BudgetService) {}

  /** Fire-and-forget entry point for the close handlers: always resolves. */
  async run(sessionId: string): Promise<CloseAnalysisOutcome> {
    if (this.running.has(sessionId)) return { status: 'skipped', reason: 'already_running' };
    this.running.add(sessionId);
    try {
      const outcome = await this.analyse(sessionId);
      logger.info('session_close_analysis', { sessionId, ...outcome });
      return outcome;
    } catch (error) {
      // Name only: a database or provider message could quote the conversation.
      logger.error('session_close_analysis_failed', { sessionId, error: (error as Error)?.name });
      return { status: 'error', reason: (error as Error)?.name || 'Error' };
    } finally {
      this.running.delete(sessionId);
    }
  }

  private async analyse(sessionId: string): Promise<CloseAnalysisOutcome> {
    const sesion = await AppDataSource.getRepository(Sesion).findOne({ where: { id: sessionId } });
    if (!sesion) return { status: 'skipped', reason: 'no_session' };
    if (sesion.status !== 'CLOSED') return { status: 'skipped', reason: 'not_closed' };
    if (sesion.safetyHold) return { status: 'skipped', reason: 'safety_hold' };

    const [commitments, insights] = await Promise.all([
      AppDataSource.getRepository(Commitment).count({ where: { sesionId: sessionId } }),
      AppDataSource.getRepository(SessionInsight).count({ where: { sesionId: sessionId } })
    ]);
    if (commitments > 0 || insights > 0) return { status: 'skipped', reason: 'already_analysed' };

    const recent = await AppDataSource.getRepository(Mensaje).find({
      where: { sesionId: sessionId },
      order: { criadoEn: 'DESC' },
      take: MAX_MESSAGES_READ
    });
    const messages: TranscriptMessage[] = recent
      .reverse()
      .map(m => ({ role: m.rol === 'usuario' ? ('person' as const) : ('coach' as const), content: m.contenido }));
    if (messages.filter(m => m.role === 'person').length < MIN_PERSON_MESSAGES) return { status: 'skipped', reason: 'too_short' };

    if (this.budget && (await this.budget.status()).state === 'exceeded') return { status: 'skipped', reason: 'budget_exceeded' };

    const goal = sesion.goalId ? await AppDataSource.getRepository(Goal).findOne({ where: { id: sesion.goalId, usuarioId: sesion.usuarioId } }) : null;
    const person = await AppDataSource.getRepository(Usuario).findOne({ where: { id: sesion.usuarioId }, select: { id: true, pais: true } });
    const result = await this.analyzer.analyze({ messages, goal: goal?.goal ?? null, timeZone: timeZoneForCountry(person?.pais) });
    if (result.status === 'error') return { status: 'error', reason: result.reason };

    const { commitments: proposed, insight } = result.proposals;
    const now = Date.now();
    for (const item of proposed) {
      const dueAt = item.dueDate ? new Date(`${item.dueDate}T12:00:00.000Z`) : null;
      await createCommitment(sesion.usuarioId, {
        action: item.action,
        // A date that has already passed is not a plan: the person can set one when they accept it.
        dueAt: dueAt && dueAt.getTime() > now ? dueAt : null,
        successCriteria: item.successCriteria,
        obstacle: item.obstacle,
        ifThenPlan: item.ifThenPlan,
        sesionId: sessionId,
        status: 'proposed'
      });
    }
    if (insight) await createInsight(sesion.usuarioId, { sesionId: sessionId, text: insight });
    return { status: 'saved', commitments: proposed.length, insight: Boolean(insight) };
  }
}
