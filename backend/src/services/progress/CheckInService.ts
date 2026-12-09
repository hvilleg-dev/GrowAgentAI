import { v4 as uuidv4 } from 'uuid';
import { Between, FindOptionsWhere, LessThanOrEqual, MoreThanOrEqual } from 'typeorm';
import { AppDataSource } from '@/database/db';
import { CheckIn } from '@/database/entities';
import type { CheckInDimension, CheckInSource } from '@/database/entities/CheckIn';
import { ValidationError } from '@/errors/AppError';
import { findOwnedGoal } from '@/utils/ownership';
import type { Page } from '@/utils/progressValidators';

export interface CheckInInput {
  goalId: string;
  dimension: CheckInDimension;
  score: number;
  scaleMin?: number;
  scaleMax?: number;
  question: string;
  source?: CheckInSource;
  recordedAt?: Date;
}

/**
 * Records a self-reported score. The scale and the question are stored with it so the number stays interpretable.
 * A check-in is never edited: a correction is a new check-in.
 */
export async function createCheckIn(userId: string, input: CheckInInput): Promise<CheckIn> {
  await findOwnedGoal(input.goalId, userId);
  const scaleMin = input.scaleMin ?? 1;
  const scaleMax = input.scaleMax ?? 10;
  if (scaleMin >= scaleMax) throw new ValidationError('scaleMin debe ser menor que scaleMax', 'scaleMin');
  if (input.score < scaleMin || input.score > scaleMax) {
    throw new ValidationError(`score debe estar entre ${scaleMin} y ${scaleMax}`, 'score');
  }
  const checkIn = new CheckIn();
  checkIn.id = uuidv4();
  checkIn.usuarioId = userId;
  checkIn.goalId = input.goalId;
  checkIn.dimension = input.dimension;
  checkIn.score = input.score;
  checkIn.scaleMin = scaleMin;
  checkIn.scaleMax = scaleMax;
  checkIn.question = input.question;
  checkIn.source = input.source ?? 'periodic';
  checkIn.recordedAt = input.recordedAt ?? new Date();
  return AppDataSource.getRepository(CheckIn).save(checkIn);
}

export interface CheckInFilter extends Page {
  goalId?: string;
  dimension?: CheckInDimension;
  source?: CheckInSource;
  from?: Date;
  to?: Date;
}

/** The user's check-ins, newest first. A goal filter that is not the user's is a 404. */
export async function listCheckIns(userId: string, filter: CheckInFilter): Promise<CheckIn[]> {
  if (filter.goalId) await findOwnedGoal(filter.goalId, userId);
  const where: FindOptionsWhere<CheckIn> = { usuarioId: userId };
  if (filter.goalId) where.goalId = filter.goalId;
  if (filter.dimension) where.dimension = filter.dimension;
  if (filter.source) where.source = filter.source;
  if (filter.from && filter.to) where.recordedAt = Between(filter.from, filter.to);
  else if (filter.from) where.recordedAt = MoreThanOrEqual(filter.from);
  else if (filter.to) where.recordedAt = LessThanOrEqual(filter.to);
  return AppDataSource.getRepository(CheckIn).find({
    where,
    order: { recordedAt: 'DESC', id: 'DESC' },
    take: filter.limit,
    skip: filter.offset
  });
}
