import type { Request } from 'express';
import { AppDataSource } from '@/database/db';
import { Goal, Sesion, Commitment, CheckIn, GoalMilestone, SessionInsight, ProgressSnapshot } from '@/database/entities';
import { AuthenticationError, AuthorizationError, NotFoundError } from '@/errors/AppError';

/**
 * Ownership checks for every route that reads or changes a user's data.
 *
 * Rules:
 *  - The caller's identity comes ONLY from the verified token (`req.userId`, set by authMiddleware).
 *  - A `userId` / `usuarioId` sent by the client (body or URL) is still accepted so existing clients keep
 *    working, but it must equal the token's user: otherwise 403.
 *  - A session or goal that belongs to someone else answers exactly like one that does not exist (404),
 *    so ids cannot be probed. The owner is part of the lookup itself, never a second step.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** The authenticated user's id. Throws 401 if the request did not pass authMiddleware. */
export function currentUserId(req: Request): string {
  const userId = (req as Request & { userId?: string }).userId;
  if (!userId) {
    throw new AuthenticationError();
  }
  return userId;
}

/**
 * Returns the token's user id. If the client also sent a user id, it must be the same (case-insensitive,
 * like the database); otherwise 403. The client's value is never used for anything else.
 */
export function resolveUserId(req: Request, claimed?: unknown): string {
  const userId = currentUserId(req);
  if (claimed !== undefined && claimed !== null && claimed !== '') {
    if (typeof claimed !== 'string' || claimed.toLowerCase() !== userId.toLowerCase()) {
      throw new AuthorizationError('Solo puedes acceder a tus propios datos');
    }
  }
  return userId;
}

/** A session of `userId`, or 404 (unknown id, malformed id and someone else's session are indistinguishable). */
export async function findOwnedSession(sesionId: unknown, userId: string, relations: string[] = []): Promise<Sesion> {
  if (!userId || !isUuid(sesionId)) {
    throw new NotFoundError('Sesión');
  }
  const sesion = await AppDataSource.getRepository(Sesion).findOne({
    where: { id: sesionId, usuarioId: userId },
    relations
  });
  if (!sesion) {
    throw new NotFoundError('Sesión');
  }
  return sesion;
}

/** A goal of `userId`, or 404 (same indistinguishability as sessions). */
export async function findOwnedGoal(goalId: unknown, userId: string): Promise<Goal> {
  if (!userId || !isUuid(goalId)) {
    throw new NotFoundError('Goal');
  }
  const goal = await AppDataSource.getRepository(Goal).findOne({ where: { id: goalId, usuarioId: userId } });
  if (!goal) {
    throw new NotFoundError('Goal');
  }
  return goal;
}

/*
 * Progress Engine (F3.1). Commitments and check-ins carry their owner; milestones and snapshots belong to
 * the owner of their goal and insights to the owner of their session. The owner is always part of the
 * lookup itself, so someone else's row is indistinguishable from a missing one (404).
 */

/** A commitment of `userId`, or 404. */
export async function findOwnedCommitment(commitmentId: unknown, userId: string): Promise<Commitment> {
  if (!userId || !isUuid(commitmentId)) {
    throw new NotFoundError('Compromiso');
  }
  const commitment = await AppDataSource.getRepository(Commitment).findOne({
    where: { id: commitmentId, usuarioId: userId }
  });
  if (!commitment) {
    throw new NotFoundError('Compromiso');
  }
  return commitment;
}

/** A check-in of `userId`, or 404. */
export async function findOwnedCheckIn(checkInId: unknown, userId: string): Promise<CheckIn> {
  if (!userId || !isUuid(checkInId)) {
    throw new NotFoundError('Check-in');
  }
  const checkIn = await AppDataSource.getRepository(CheckIn).findOne({ where: { id: checkInId, usuarioId: userId } });
  if (!checkIn) {
    throw new NotFoundError('Check-in');
  }
  return checkIn;
}

/** A milestone of one of `userId`'s goals, or 404. */
export async function findOwnedMilestone(milestoneId: unknown, userId: string): Promise<GoalMilestone> {
  if (!userId || !isUuid(milestoneId)) {
    throw new NotFoundError('Hito');
  }
  const milestone = await AppDataSource.getRepository(GoalMilestone)
    .createQueryBuilder('m')
    .innerJoin(Goal, 'g', 'g.id = m.goalId')
    .where('m.id = :milestoneId AND g.usuarioId = :userId', { milestoneId, userId })
    .getOne();
  if (!milestone) {
    throw new NotFoundError('Hito');
  }
  return milestone;
}

/** An insight of one of `userId`'s sessions, or 404. */
export async function findOwnedInsight(insightId: unknown, userId: string): Promise<SessionInsight> {
  if (!userId || !isUuid(insightId)) {
    throw new NotFoundError('Aprendizaje');
  }
  const insight = await AppDataSource.getRepository(SessionInsight)
    .createQueryBuilder('i')
    .innerJoin(Sesion, 's', 's.id = i.sesionId')
    .where('i.id = :insightId AND s.usuarioId = :userId', { insightId, userId })
    .getOne();
  if (!insight) {
    throw new NotFoundError('Aprendizaje');
  }
  return insight;
}

/** A progress snapshot of one of `userId`'s goals, or 404. */
export async function findOwnedSnapshot(snapshotId: unknown, userId: string): Promise<ProgressSnapshot> {
  if (!userId || !isUuid(snapshotId)) {
    throw new NotFoundError('Snapshot');
  }
  const snapshot = await AppDataSource.getRepository(ProgressSnapshot)
    .createQueryBuilder('p')
    .innerJoin(Goal, 'g', 'g.id = p.goalId')
    .where('p.id = :snapshotId AND g.usuarioId = :userId', { snapshotId, userId })
    .getOne();
  if (!snapshot) {
    throw new NotFoundError('Snapshot');
  }
  return snapshot;
}
