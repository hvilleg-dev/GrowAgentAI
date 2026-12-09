import {
  Entity,
  PrimaryColumn,
  Column,
  ManyToOne,
  CreateDateColumn,
  UpdateDateColumn,
  JoinColumn,
  Index,
  Check
} from 'typeorm';
import { Usuario } from './Usuario';
import { Goal } from './Goal';
import { Sesion } from './Sesion';

/**
 * Lifecycle of a commitment (the transition rules live in services/CommitmentService.ts):
 * a coach-proposed commitment starts as `proposed` and is only `accepted` when the user confirms it.
 */
export const COMMITMENT_STATUSES = [
  'proposed',
  'accepted',
  'done',
  'partial',
  'skipped',
  'rescheduled',
  'discarded'
] as const;
export type CommitmentStatus = (typeof COMMITMENT_STATUSES)[number];

const sqlList = (values: readonly string[]): string => values.map(value => `'${value}'`).join(', ');

/**
 * An action the user chose to take during coaching. Part of the Progress Engine (F3.1).
 *
 * Deleting the user or the goal deletes the commitment (and, through it, its events). Deleting only the
 * session it came from keeps the commitment and clears `sesionId`.
 */
@Entity('commitments')
@Index('IDX_commitments_usuario_status', ['usuarioId', 'status'])
@Index('IDX_commitments_usuario_due', ['usuarioId', 'dueAt'])
@Index('IDX_commitments_goal', ['goalId'])
@Index('IDX_commitments_sesion', ['sesionId'])
@Check('CHK_commitments_status', `"status" IN (${sqlList(COMMITMENT_STATUSES)})`)
@Check('CHK_commitments_confidence', '"confidence" IS NULL OR ("confidence" >= 1 AND "confidence" <= 10)')
export class Commitment {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_commitments' })
  id: string;

  @Column('uuid')
  usuarioId: string;

  @Column({ type: 'uuid', nullable: true })
  goalId?: string | null;

  @Column({ type: 'uuid', nullable: true })
  sesionId?: string | null;

  @Column({ type: 'text' })
  action: string;

  @Column({ type: 'timestamptz', nullable: true })
  dueAt?: Date | null;

  @Column({ type: 'text', nullable: true })
  successCriteria?: string | null;

  @Column({ type: 'text', nullable: true })
  obstacle?: string | null;

  @Column({ type: 'text', nullable: true })
  ifThenPlan?: string | null;

  @Column({ type: 'varchar', length: 32, default: 'proposed' })
  status: CommitmentStatus;

  /** How sure the user is that they will do it, 1 (not at all) to 10 (completely). */
  @Column({ type: 'integer', nullable: true })
  confidence?: number | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @ManyToOne(() => Usuario, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'usuarioId', foreignKeyConstraintName: 'FK_commitments_usuario' })
  usuario: Usuario;

  @ManyToOne(() => Goal, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'goalId', foreignKeyConstraintName: 'FK_commitments_goal' })
  goal?: Goal;

  @ManyToOne(() => Sesion, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'sesionId', foreignKeyConstraintName: 'FK_commitments_sesion' })
  sesion?: Sesion;
}
