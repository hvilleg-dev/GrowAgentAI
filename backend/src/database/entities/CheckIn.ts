import { Entity, PrimaryColumn, Column, ManyToOne, JoinColumn, Index, Check } from 'typeorm';
import { Usuario } from './Usuario';
import { Goal } from './Goal';

export const CHECK_IN_DIMENSIONS = ['confidence', 'progress', 'energy'] as const;
export type CheckInDimension = (typeof CHECK_IN_DIMENSIONS)[number];

/** Where the question was asked: when the goal was created, a periodic review, or inside a session. */
export const CHECK_IN_SOURCES = ['baseline', 'periodic', 'session'] as const;
export type CheckInSource = (typeof CHECK_IN_SOURCES)[number];

const sqlList = (values: readonly string[]): string => values.map(value => `'${value}'`).join(', ');

/**
 * A self-reported score at a point in time (F3.1). The scale and the question are stored with the score so
 * it stays interpretable later (a 7 on 1-10 is not a 7 on 1-5). Every check-in is the user's own report.
 * Deleting the user or the goal deletes the check-ins.
 */
@Entity('check_ins')
@Index('IDX_check_ins_usuario_recorded', ['usuarioId', 'recordedAt'])
@Index('IDX_check_ins_goal_dimension_recorded', ['goalId', 'dimension', 'recordedAt'])
@Check('CHK_check_ins_dimension', `"dimension" IN (${sqlList(CHECK_IN_DIMENSIONS)})`)
@Check('CHK_check_ins_source', `"source" IN (${sqlList(CHECK_IN_SOURCES)})`)
@Check('CHK_check_ins_scale', '"scaleMin" < "scaleMax"')
@Check('CHK_check_ins_score', '"score" >= "scaleMin" AND "score" <= "scaleMax"')
export class CheckIn {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_check_ins' })
  id: string;

  @Column('uuid')
  usuarioId: string;

  @Column('uuid')
  goalId: string;

  @Column({ type: 'varchar', length: 32 })
  dimension: CheckInDimension;

  @Column({ type: 'integer' })
  score: number;

  @Column({ type: 'integer', default: 1 })
  scaleMin: number;

  @Column({ type: 'integer', default: 10 })
  scaleMax: number;

  /** The question the user was shown. */
  @Column({ type: 'text', nullable: true })
  question?: string | null;

  @Column({ type: 'varchar', length: 32, default: 'periodic' })
  source: CheckInSource;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  recordedAt: Date;

  @ManyToOne(() => Usuario, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'usuarioId', foreignKeyConstraintName: 'FK_check_ins_usuario' })
  usuario: Usuario;

  @ManyToOne(() => Goal, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'goalId', foreignKeyConstraintName: 'FK_check_ins_goal' })
  goal: Goal;
}
