import {
  Entity,
  PrimaryColumn,
  Column,
  ManyToOne,
  CreateDateColumn,
  UpdateDateColumn,
  JoinColumn
} from 'typeorm';
import { Usuario } from './Usuario';

export const GOAL_STATUSES = ['not_started', 'in_progress', 'completed'] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

@Entity('goals')
export class Goal {
  @PrimaryColumn('uuid')
  id: string;

  @Column('uuid')
  usuarioId: string;

  @Column({ type: 'varchar' })
  description: string;

  @Column({ type: 'varchar' })
  goal: string;

  @Column({ type: 'text' })
  reality: string;

  @Column({ type: 'simple-array' })
  options: string[];

  @Column({ type: 'text' })
  will: string;

  @Column({ type: 'varchar', default: 'not_started' })
  status: GoalStatus;

  @CreateDateColumn()
  criadoEn: Date;

  @UpdateDateColumn()
  actualizadoEn: Date;

  @ManyToOne(() => Usuario, usuario => usuario.goals)
  @JoinColumn({ name: 'usuarioId' })
  usuario: Usuario;
}
