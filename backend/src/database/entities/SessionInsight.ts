import {
  Entity,
  PrimaryColumn,
  Column,
  ManyToOne,
  CreateDateColumn,
  JoinColumn,
  Index,
  Check
} from 'typeorm';
import { Sesion } from './Sesion';
import { Goal } from './Goal';

export const INSIGHT_STATUSES = ['proposed', 'confirmed', 'rejected'] as const;
export type InsightStatus = (typeof INSIGHT_STATUSES)[number];

const sqlList = (values: readonly string[]): string => values.map(value => `'${value}'`).join(', ');

/**
 * A learning drawn from a session (F3.1). It is only a candidate (`proposed`) until the user confirms it;
 * the user can also reject it. Ownership is the ownership of the session.
 *
 * Deleting the session deletes its insights. Deleting only the goal keeps them and clears `goalId`.
 */
@Entity('session_insights')
@Index('IDX_session_insights_sesion_status', ['sesionId', 'status'])
@Index('IDX_session_insights_goal', ['goalId'])
@Check('CHK_session_insights_status', `"status" IN (${sqlList(INSIGHT_STATUSES)})`)
export class SessionInsight {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_session_insights' })
  id: string;

  @Column('uuid')
  sesionId: string;

  @Column({ type: 'uuid', nullable: true })
  goalId?: string | null;

  @Column({ type: 'text' })
  text: string;

  @Column({ type: 'varchar', length: 32, default: 'proposed' })
  status: InsightStatus;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  /** When the user confirmed or rejected it. */
  @Column({ type: 'timestamptz', nullable: true })
  decidedAt?: Date | null;

  @ManyToOne(() => Sesion, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'sesionId', foreignKeyConstraintName: 'FK_session_insights_sesion' })
  sesion: Sesion;

  @ManyToOne(() => Goal, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'goalId', foreignKeyConstraintName: 'FK_session_insights_goal' })
  goal?: Goal;
}
