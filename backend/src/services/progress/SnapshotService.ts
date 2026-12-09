import { AppDataSource } from '@/database/db';
import { ProgressSnapshot } from '@/database/entities';
import { findOwnedGoal } from '@/utils/ownership';
import type { Page } from '@/utils/progressValidators';

export interface SnapshotFilter extends Page {
  goalId?: string;
  from?: Date;
  to?: Date;
}

/**
 * Progress snapshots of the user's goals, newest first. Read-only: snapshots are produced by the progress
 * calculation (F3.2) and are never edited through the API. A goal filter that is not the user's is a 404.
 */
export async function listSnapshots(userId: string, filter: SnapshotFilter): Promise<ProgressSnapshot[]> {
  if (filter.goalId) await findOwnedGoal(filter.goalId, userId);

  const query = AppDataSource.getRepository(ProgressSnapshot)
    .createQueryBuilder('p')
    .innerJoin('goals', 'g', 'g.id = p."goalId"')
    .where('g."usuarioId" = :userId', { userId })
    .orderBy('p."snapshotAt"', 'DESC')
    .addOrderBy('p.id', 'DESC')
    .limit(filter.limit)
    .offset(filter.offset);
  if (filter.goalId) query.andWhere('p."goalId" = :goalId', { goalId: filter.goalId });
  if (filter.from) query.andWhere('p."snapshotAt" >= :from', { from: filter.from });
  if (filter.to) query.andWhere('p."snapshotAt" <= :to', { to: filter.to });
  return query.getMany();
}
