import { v4 as uuidv4 } from 'uuid';
import { FindOptionsWhere } from 'typeorm';
import { AppDataSource } from '@/database/db';
import { GoalMilestone } from '@/database/entities';
import type { MilestoneStatus } from '@/database/entities/GoalMilestone';
import { ConflictError } from '@/errors/AppError';
import { findOwnedGoal, findOwnedMilestone } from '@/utils/ownership';
import type { Page } from '@/utils/progressValidators';

/** Upper bound per goal, so a goal cannot grow without limit. */
export const MAX_MILESTONES_PER_GOAL = 50;

export interface MilestoneInput {
  goalId: string;
  title: string;
  description?: string | null;
  weight?: number;
  dueAt?: Date | null;
  order?: number;
}

const blankToNull = (value: string | null | undefined): string | null =>
  value === undefined || value === null || value.trim() === '' ? null : value.trim();

/** Adds a milestone to one of the user's goals. Without `order` it goes last. Weight defaults to 1 (equal weights). */
export async function createMilestone(userId: string, input: MilestoneInput): Promise<GoalMilestone> {
  await findOwnedGoal(input.goalId, userId);
  const repo = AppDataSource.getRepository(GoalMilestone);
  if ((await repo.count({ where: { goalId: input.goalId } })) >= MAX_MILESTONES_PER_GOAL) {
    throw new ConflictError(`Una meta admite como máximo ${MAX_MILESTONES_PER_GOAL} hitos`);
  }
  let order = input.order;
  if (order === undefined) {
    const [{ next }] = await AppDataSource.query(
      'SELECT COALESCE(MAX("order"), -1) + 1 AS next FROM goal_milestones WHERE "goalId" = $1',
      [input.goalId]
    );
    order = Number(next);
  }
  const milestone = new GoalMilestone();
  milestone.id = uuidv4();
  milestone.goalId = input.goalId;
  milestone.title = input.title;
  milestone.description = blankToNull(input.description);
  milestone.weight = input.weight ?? 1;
  milestone.dueAt = input.dueAt ?? null;
  milestone.order = order;
  milestone.status = 'not_started';
  milestone.completedAt = null;
  return repo.save(milestone);
}

export interface MilestoneFilter extends Page {
  goalId?: string;
  status?: MilestoneStatus;
}

/** Milestones of the user's goals, in goal and position order. A goal filter that is not the user's is a 404. */
export async function listMilestones(userId: string, filter: MilestoneFilter): Promise<GoalMilestone[]> {
  if (filter.goalId) await findOwnedGoal(filter.goalId, userId);
  const where: FindOptionsWhere<GoalMilestone> = {};
  if (filter.goalId) where.goalId = filter.goalId;
  if (filter.status) where.status = filter.status;

  const query = AppDataSource.getRepository(GoalMilestone)
    .createQueryBuilder('m')
    .innerJoin('goals', 'g', 'g.id = m."goalId"')
    .where('g."usuarioId" = :userId', { userId })
    .orderBy('m."goalId"', 'ASC')
    .addOrderBy('m."order"', 'ASC')
    .addOrderBy('m."createdAt"', 'ASC')
    .addOrderBy('m.id', 'ASC')
    .limit(filter.limit)
    .offset(filter.offset);
  if (where.goalId) query.andWhere('m."goalId" = :goalId', { goalId: where.goalId });
  if (where.status) query.andWhere('m.status = :status', { status: where.status });
  return query.getMany();
}

export type MilestonePatch = Partial<Omit<MilestoneInput, 'goalId'>> & { status?: MilestoneStatus };

/**
 * Edits a milestone. Moving it to `completed` stamps `completedAt`; moving it out of `completed` clears it
 * (the progress snapshots already taken are not rewritten).
 */
export async function updateMilestone(milestoneId: string, userId: string, patch: MilestonePatch): Promise<GoalMilestone> {
  const milestone = await findOwnedMilestone(milestoneId, userId);
  if (patch.title !== undefined) milestone.title = patch.title;
  if (patch.description !== undefined) milestone.description = blankToNull(patch.description);
  if (patch.weight !== undefined) milestone.weight = patch.weight;
  if (patch.dueAt !== undefined) milestone.dueAt = patch.dueAt;
  if (patch.order !== undefined) milestone.order = patch.order;
  if (patch.status !== undefined && patch.status !== milestone.status) {
    milestone.status = patch.status;
    milestone.completedAt = patch.status === 'completed' ? new Date() : null;
  }
  return AppDataSource.getRepository(GoalMilestone).save(milestone);
}

export async function deleteMilestone(milestoneId: string, userId: string): Promise<void> {
  const milestone = await findOwnedMilestone(milestoneId, userId);
  await AppDataSource.getRepository(GoalMilestone).delete({ id: milestone.id });
}
