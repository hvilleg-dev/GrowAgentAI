import { Entity, PrimaryColumn, Column, ManyToOne, JoinColumn, Index, Check } from 'typeorm';
import { Goal } from './Goal';

/** PostgreSQL returns `numeric` as a string; the API and the calculations work with numbers. */
const numericTransformer = {
  to: (value?: number | null): number | null | undefined => value,
  from: (value?: string | null): number | null => (value === null || value === undefined ? null : Number(value))
};

/**
 * A frozen summary of a goal's progress at a point in time (F3.1). Snapshots are written, never rewritten:
 * editing a goal later does not change earlier snapshots. `calcVersion` identifies the formula used.
 *
 * `completionPct` is 0..100 (sum of the weights of completed milestones / sum of all weights).
 * `commitmentRate` is 0..1 and null when there was nothing to measure.
 * Deleting the goal deletes its snapshots.
 */
@Entity('progress_snapshots')
@Index('IDX_progress_snapshots_goal_at', ['goalId', 'snapshotAt'])
@Check('CHK_progress_snapshots_pct', '"completionPct" >= 0 AND "completionPct" <= 100')
@Check('CHK_progress_snapshots_rate', '"commitmentRate" IS NULL OR ("commitmentRate" >= 0 AND "commitmentRate" <= 1)')
@Check('CHK_progress_snapshots_counts', '"doneMilestones" >= 0 AND "totalMilestones" >= "doneMilestones"')
export class ProgressSnapshot {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_progress_snapshots' })
  id: string;

  @Column('uuid')
  goalId: string;

  @Column({ type: 'numeric', precision: 5, scale: 2, transformer: numericTransformer })
  completionPct: number;

  @Column({ type: 'integer' })
  doneMilestones: number;

  @Column({ type: 'integer' })
  totalMilestones: number;

  @Column({ type: 'numeric', precision: 5, scale: 4, nullable: true, transformer: numericTransformer })
  commitmentRate?: number | null;

  @Column({ type: 'integer', default: 1 })
  calcVersion: number;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  snapshotAt: Date;

  @ManyToOne(() => Goal, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'goalId', foreignKeyConstraintName: 'FK_progress_snapshots_goal' })
  goal: Goal;
}
