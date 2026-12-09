import { Entity, PrimaryColumn, Column, ManyToOne, CreateDateColumn, JoinColumn, Index, Check } from 'typeorm';
import { Commitment } from './Commitment';

/** What happened to a commitment: every status it can reach, plus a free `note`. */
export const COMMITMENT_EVENT_TYPES = [
  'proposed',
  'accepted',
  'done',
  'partial',
  'skipped',
  'rescheduled',
  'discarded',
  'note'
] as const;
export type CommitmentEventType = (typeof COMMITMENT_EVENT_TYPES)[number];

/**
 * How we know it happened. Self-reported and verified information must stay distinguishable
 * (docs/PROGRESS_ENGINE_SPEC.md). The HTTP API only ever writes `self_report`; `recorded` and `verified`
 * are for trusted server-side workflows that do not exist yet.
 */
export const EVIDENCE_TYPES = ['self_report', 'recorded', 'verified'] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];

const sqlList = (values: readonly string[]): string => values.map(value => `'${value}'`).join(', ');

/**
 * Append-only ledger of what happened to each commitment (F3.1).
 *
 * The database enforces it: a trigger (see the AddCommitments migration) rejects every UPDATE and every
 * DELETE of a row whose commitment still exists. Rows disappear only when their commitment is deleted
 * (directly, or through its goal or user) via the foreign key's ON DELETE CASCADE.
 * The ownership of an event is the ownership of its commitment.
 */
@Entity('commitment_events')
@Index('IDX_commitment_events_commitment_occurred', ['commitmentId', 'occurredAt'])
@Check('CHK_commitment_events_type', `"type" IN (${sqlList(COMMITMENT_EVENT_TYPES)})`)
@Check('CHK_commitment_events_evidence', `"evidenceType" IN (${sqlList(EVIDENCE_TYPES)})`)
export class CommitmentEvent {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_commitment_events' })
  id: string;

  @Column('uuid')
  commitmentId: string;

  @Column({ type: 'varchar', length: 32 })
  type: CommitmentEventType;

  @Column({ type: 'text', nullable: true })
  note?: string | null;

  /** When it happened (the user may report something that happened earlier). */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  occurredAt: Date;

  @Column({ type: 'varchar', length: 32, default: 'self_report' })
  evidenceType: EvidenceType;

  /** When the event was written. Unlike `occurredAt` it is never chosen by the client. */
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => Commitment, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'commitmentId', foreignKeyConstraintName: 'FK_commitment_events_commitment' })
  commitment: Commitment;
}
