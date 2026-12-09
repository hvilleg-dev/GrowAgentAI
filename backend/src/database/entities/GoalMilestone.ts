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
import { Goal } from './Goal';

/** Same vocabulary as `goals.status`. */
export const MILESTONE_STATUSES = ['not_started', 'in_progress', 'completed'] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];

const sqlList = (values: readonly string[]): string => values.map(value => `'${value}'`).join(', ');

/**
 * A verifiable step towards a goal (F3.1). Completion percentage is computed from these rows, never from
 * message counts or model sentiment: sum(weight of completed) / sum(weight).
 *
 * `weight` is a positive integer (default 1 = equal weights), so the percentage is exactly reproducible.
 * Weights need no normalisation because the percentage is a ratio.
 * Deleting the goal deletes its milestones.
 */
@Entity('goal_milestones')
@Index('IDX_goal_milestones_goal_order', ['goalId', 'order'])
@Check('CHK_goal_milestones_status', `"status" IN (${sqlList(MILESTONE_STATUSES)})`)
@Check('CHK_goal_milestones_weight', '"weight" >= 1 AND "weight" <= 1000')
@Check('CHK_goal_milestones_completed', '("status" = \'completed\') = ("completedAt" IS NOT NULL)')
export class GoalMilestone {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_goal_milestones' })
  id: string;

  @Column('uuid')
  goalId: string;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'text', nullable: true })
  description?: string | null;

  @Column({ type: 'integer', default: 1 })
  weight: number;

  @Column({ type: 'timestamptz', nullable: true })
  dueAt?: Date | null;

  @Column({ type: 'varchar', length: 32, default: 'not_started' })
  status: MilestoneStatus;

  /** Set exactly when `status` is `completed` (enforced by a CHECK). */
  @Column({ type: 'timestamptz', nullable: true })
  completedAt?: Date | null;

  /** Position inside the goal, ascending. */
  @Column({ type: 'integer', default: 0 })
  order: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @ManyToOne(() => Goal, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'goalId', foreignKeyConstraintName: 'FK_goal_milestones_goal' })
  goal: Goal;
}
