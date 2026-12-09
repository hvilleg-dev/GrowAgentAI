import { v4 as uuidv4 } from 'uuid';
import { AppDataSource } from '@/database/db';
import { Goal, SessionInsight } from '@/database/entities';
import type { InsightStatus } from '@/database/entities/SessionInsight';
import { ConflictError } from '@/errors/AppError';
import { findOwnedGoal, findOwnedInsight, findOwnedSession } from '@/utils/ownership';
import type { Page } from '@/utils/progressValidators';

/**
 * Insights (learnings) of a session. They start as `proposed`, a candidate, and only count once the user confirms.
 *
 *   proposed  -> confirmed | rejected
 *   confirmed -> rejected
 *   rejected  -> (final)
 *
 * The text can be corrected until the insight is rejected.
 */
export const INSIGHT_TRANSITIONS: Record<InsightStatus, readonly InsightStatus[]> = {
  proposed: ['confirmed', 'rejected'],
  confirmed: ['rejected'],
  rejected: []
};

export async function createInsight(
  userId: string,
  input: { sesionId: string; goalId?: string | null; text: string }
): Promise<SessionInsight> {
  const sesion = await findOwnedSession(input.sesionId, userId);
  if (input.goalId) await findOwnedGoal(input.goalId, userId);

  let goalId = input.goalId ?? null;
  if (!goalId && sesion.goalId) {
    // Inherit the session's goal only if it still exists and is the user's.
    goalId = (await AppDataSource.getRepository(Goal).findOne({ where: { id: sesion.goalId, usuarioId: userId } }))?.id ?? null;
  }

  const insight = new SessionInsight();
  insight.id = uuidv4();
  insight.sesionId = sesion.id;
  insight.goalId = goalId;
  insight.text = input.text;
  insight.status = 'proposed';
  insight.decidedAt = null;
  return AppDataSource.getRepository(SessionInsight).save(insight);
}

export interface InsightFilter extends Page {
  status?: InsightStatus;
  sesionId?: string;
  goalId?: string;
}

/** Insights of the user's sessions, newest first. A session or goal filter that is not the user's is a 404. */
export async function listInsights(userId: string, filter: InsightFilter): Promise<SessionInsight[]> {
  if (filter.sesionId) await findOwnedSession(filter.sesionId, userId);
  if (filter.goalId) await findOwnedGoal(filter.goalId, userId);

  const query = AppDataSource.getRepository(SessionInsight)
    .createQueryBuilder('i')
    .innerJoin('sesiones', 's', 's.id = i."sesionId"')
    .where('s."usuarioId" = :userId', { userId })
    .orderBy('i."createdAt"', 'DESC')
    .addOrderBy('i.id', 'DESC')
    .limit(filter.limit)
    .offset(filter.offset);
  if (filter.status) query.andWhere('i.status = :status', { status: filter.status });
  if (filter.sesionId) query.andWhere('i."sesionId" = :sesionId', { sesionId: filter.sesionId });
  if (filter.goalId) query.andWhere('i."goalId" = :goalId', { goalId: filter.goalId });
  return query.getMany();
}

/** Confirms or rejects an insight and/or corrects its text. */
export async function updateInsight(
  insightId: string,
  userId: string,
  patch: { status?: InsightStatus; text?: string }
): Promise<SessionInsight> {
  const insight = await findOwnedInsight(insightId, userId);
  if (insight.status === 'rejected') {
    throw new ConflictError('El aprendizaje fue rechazado y ya no se puede modificar');
  }
  if (patch.status !== undefined) {
    if (!(INSIGHT_TRANSITIONS[insight.status] as readonly string[]).includes(patch.status)) {
      throw new ConflictError(`No se puede pasar un aprendizaje de "${insight.status}" a "${patch.status}"`);
    }
    insight.status = patch.status;
    insight.decidedAt = new Date();
  }
  if (patch.text !== undefined) insight.text = patch.text;
  return AppDataSource.getRepository(SessionInsight).save(insight);
}
