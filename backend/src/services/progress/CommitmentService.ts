import { v4 as uuidv4 } from 'uuid';
import { Between, EntityManager, LessThanOrEqual, MoreThanOrEqual, FindOptionsWhere } from 'typeorm';
import { AppDataSource } from '@/database/db';
import { Commitment, CommitmentEvent, Goal } from '@/database/entities';
import type { CommitmentStatus } from '@/database/entities/Commitment';
import type { CommitmentEventType, EvidenceType } from '@/database/entities/CommitmentEvent';
import { ConflictError, NotFoundError, ValidationError } from '@/errors/AppError';
import { findOwnedCommitment, findOwnedGoal, findOwnedSession } from '@/utils/ownership';
import type { Page } from '@/utils/progressValidators';

/**
 * Commitments and their event ledger (F3.1).
 *
 * Allowed status transitions. Anything else is rejected with 409:
 *
 *   proposed    -> accepted | discarded            (only the user's confirmation accepts a candidate)
 *   accepted    -> done | partial | skipped | rescheduled | discarded
 *   rescheduled -> done | partial | skipped | rescheduled | discarded   (a new date is required to reschedule)
 *   partial     -> done | rescheduled | discarded
 *   skipped     -> rescheduled | discarded
 *   done        -> (final)
 *   discarded   -> (final)
 *
 * Nothing goes back to `proposed`, nothing is done before it is accepted, and a status never "changes" to itself
 * (a repeated "done" is a conflict, not a second event). `done` and `discarded` are closed: their fields can no
 * longer be edited, so history cannot be rewritten. Notes can still be added to any commitment.
 * Every status change writes exactly one event with the same type, in the same transaction.
 */
export const COMMITMENT_TRANSITIONS: Record<CommitmentStatus, readonly CommitmentStatus[]> = {
  proposed: ['accepted', 'discarded'],
  accepted: ['done', 'partial', 'skipped', 'rescheduled', 'discarded'],
  rescheduled: ['done', 'partial', 'skipped', 'rescheduled', 'discarded'],
  partial: ['done', 'rescheduled', 'discarded'],
  skipped: ['rescheduled', 'discarded'],
  done: [],
  discarded: []
};
const CLOSED: readonly CommitmentStatus[] = ['done', 'discarded'];

export interface CommitmentFields {
  action?: string;
  dueAt?: Date | null;
  successCriteria?: string | null;
  obstacle?: string | null;
  ifThenPlan?: string | null;
  confidence?: number | null;
}

export interface CommitmentInput extends CommitmentFields {
  action: string;
  goalId?: string | null;
  sesionId?: string | null;
  status?: 'proposed' | 'accepted';
  /** Who vouches for it. The HTTP API always uses `self_report`; trusted server code may use the others. */
  evidenceType?: EvidenceType;
}

export interface CommitmentChange {
  note?: string | null;
  evidenceType?: EvidenceType;
  occurredAt?: Date;
  /** Required (and applied) when the new status is `rescheduled`. */
  dueAt?: Date | null;
}

const blankToNull = (value: string | null | undefined): string | null | undefined =>
  value === undefined ? undefined : value === null || value.trim() === '' ? null : value.trim();

function applyFields(commitment: Commitment, fields: CommitmentFields): void {
  if (fields.action !== undefined) commitment.action = fields.action;
  if (fields.dueAt !== undefined) commitment.dueAt = fields.dueAt;
  if (fields.confidence !== undefined) commitment.confidence = fields.confidence;
  for (const key of ['successCriteria', 'obstacle', 'ifThenPlan'] as const) {
    if (fields[key] !== undefined) commitment[key] = blankToNull(fields[key]);
  }
}

/** Creates a commitment (default status `proposed`) with its first event. The goal and session must be the user's. */
export async function createCommitment(userId: string, input: CommitmentInput): Promise<Commitment> {
  if (input.goalId) await findOwnedGoal(input.goalId, userId);
  const sesion = input.sesionId ? await findOwnedSession(input.sesionId, userId) : null;

  let goalId = input.goalId ?? null;
  if (sesion && goalId && sesion.goalId && sesion.goalId !== goalId) {
    throw new ValidationError('La sesión pertenece a otra meta', 'goalId');
  }
  if (sesion && !goalId && sesion.goalId) {
    // A session can point at a goal that was deleted later: only inherit a goal that still exists and is the user's.
    const inherited = await AppDataSource.getRepository(Goal).findOne({ where: { id: sesion.goalId, usuarioId: userId } });
    goalId = inherited?.id ?? null;
  }

  const status = input.status ?? 'proposed';
  return AppDataSource.transaction(async manager => {
    const commitment = new Commitment();
    commitment.id = uuidv4();
    commitment.usuarioId = userId;
    commitment.goalId = goalId;
    commitment.sesionId = sesion?.id ?? null;
    commitment.status = status;
    commitment.action = input.action;
    commitment.dueAt = input.dueAt ?? null;
    commitment.confidence = input.confidence ?? null;
    commitment.successCriteria = blankToNull(input.successCriteria) ?? null;
    commitment.obstacle = blankToNull(input.obstacle) ?? null;
    commitment.ifThenPlan = blankToNull(input.ifThenPlan) ?? null;
    const saved = await manager.save(commitment);
    await insertEvent(manager, saved.id, status, { evidenceType: input.evidenceType });
    return saved;
  });
}

export interface CommitmentFilter extends Page {
  status?: CommitmentStatus;
  goalId?: string;
  sesionId?: string;
  dueBefore?: Date;
  dueAfter?: Date;
}

/** The user's commitments, newest first. A goal or session filter that is not the user's is a 404. */
export async function listCommitments(userId: string, filter: CommitmentFilter): Promise<Commitment[]> {
  if (filter.goalId) await findOwnedGoal(filter.goalId, userId);
  if (filter.sesionId) await findOwnedSession(filter.sesionId, userId);

  const where: FindOptionsWhere<Commitment> = { usuarioId: userId };
  if (filter.status) where.status = filter.status;
  if (filter.goalId) where.goalId = filter.goalId;
  if (filter.sesionId) where.sesionId = filter.sesionId;
  if (filter.dueAfter && filter.dueBefore) where.dueAt = Between(filter.dueAfter, filter.dueBefore);
  else if (filter.dueBefore) where.dueAt = LessThanOrEqual(filter.dueBefore);
  else if (filter.dueAfter) where.dueAt = MoreThanOrEqual(filter.dueAfter);

  return AppDataSource.getRepository(Commitment).find({
    where,
    order: { createdAt: 'DESC', id: 'DESC' },
    take: filter.limit,
    skip: filter.offset
  });
}

/** Edits fields and/or changes the status (see the transition table). One transaction, one event per status change. */
export async function updateCommitment(
  commitmentId: string,
  userId: string,
  patch: CommitmentFields & { status?: CommitmentStatus } & CommitmentChange
): Promise<Commitment> {
  await findOwnedCommitment(commitmentId, userId);
  const { status, note, evidenceType, occurredAt, ...fields } = patch;

  return AppDataSource.transaction(async manager => {
    const commitment = await lockOwned(manager, commitmentId, userId);
    if (Object.keys(fields).length > 0 && CLOSED.includes(commitment.status)) {
      throw new ConflictError('El compromiso está cerrado y ya no se puede editar');
    }
    applyFields(commitment, fields);
    if (status !== undefined) {
      await transition(manager, commitment, status, { note, evidenceType, occurredAt, dueAt: fields.dueAt });
    } else {
      await manager.save(commitment);
    }
    return commitment;
  });
}

/**
 * Appends an event. A status type (`done`, `partial`...) is a status change and follows the transition table;
 * `note` only adds to the history. Events cannot be edited or removed afterwards.
 */
export async function addCommitmentEvent(
  commitmentId: string,
  userId: string,
  input: { type: CommitmentEventType } & CommitmentChange
): Promise<{ event: CommitmentEvent; commitment: Commitment }> {
  await findOwnedCommitment(commitmentId, userId);

  return AppDataSource.transaction(async manager => {
    const commitment = await lockOwned(manager, commitmentId, userId);
    if (input.type === 'note') {
      const note = blankToNull(input.note);
      if (!note) throw new ValidationError('La nota no puede estar vacía', 'note');
      const event = await insertEvent(manager, commitment.id, 'note', { ...input, note });
      return { event, commitment };
    }
    const event = await transition(manager, commitment, input.type, input);
    return { event, commitment };
  });
}

/** The history of a commitment, oldest first. */
export async function listCommitmentEvents(commitmentId: string, userId: string, page: Page): Promise<CommitmentEvent[]> {
  await findOwnedCommitment(commitmentId, userId);
  return AppDataSource.getRepository(CommitmentEvent).find({
    where: { commitmentId },
    order: { occurredAt: 'ASC', createdAt: 'ASC', id: 'ASC' },
    take: page.limit,
    skip: page.offset
  });
}

/** Loads the user's commitment and locks the row, so two simultaneous changes cannot both start from the same status. */
async function lockOwned(manager: EntityManager, commitmentId: string, userId: string): Promise<Commitment> {
  const commitment = await manager.findOne(Commitment, {
    where: { id: commitmentId, usuarioId: userId },
    lock: { mode: 'pessimistic_write' }
  });
  if (!commitment) throw new NotFoundError('Compromiso');
  return commitment;
}

async function transition(
  manager: EntityManager,
  commitment: Commitment,
  to: CommitmentEventType,
  change: CommitmentChange
): Promise<CommitmentEvent> {
  const from = commitment.status;
  if (!(COMMITMENT_TRANSITIONS[from] as readonly string[]).includes(to)) {
    throw new ConflictError(`No se puede pasar un compromiso de "${from}" a "${to}"`);
  }
  if (to === 'rescheduled') {
    if (!change.dueAt) throw new ValidationError('Para reprogramar indica la nueva fecha (dueAt)', 'dueAt');
    commitment.dueAt = change.dueAt;
  }
  commitment.status = to as CommitmentStatus;
  await manager.save(commitment);
  return insertEvent(manager, commitment.id, to, change);
}

async function insertEvent(
  manager: EntityManager,
  commitmentId: string,
  type: CommitmentEventType,
  change: CommitmentChange
): Promise<CommitmentEvent> {
  const event = new CommitmentEvent();
  event.id = uuidv4();
  event.commitmentId = commitmentId;
  event.type = type;
  event.note = blankToNull(change.note) ?? null;
  event.occurredAt = change.occurredAt ?? new Date();
  event.evidenceType = change.evidenceType ?? 'self_report';
  return manager.save(event);
}
