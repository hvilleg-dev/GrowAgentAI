import {
  Entity,
  PrimaryColumn,
  Column,
  ManyToOne,
  OneToMany,
  CreateDateColumn,
  UpdateDateColumn,
  JoinColumn
} from 'typeorm';
import { Usuario } from './Usuario';
import { Mensaje } from './Mensaje';
import { AlertaCrisis } from './AlertaCrisis';
import { CostePorProveedor } from './CostePorProveedor';
import { GROWStage } from '@/types/coaching';

@Entity('sesiones')
export class Sesion {
  @PrimaryColumn('uuid')
  id: string;

  @Column('uuid')
  usuarioId: string;

  @Column({ nullable: true, type: 'uuid' })
  goalId?: string;

  @Column({
    type: 'enum',
    enum: GROWStage,
    default: GROWStage.GOAL
  })
  etapaActual: GROWStage;

  @Column({ nullable: true, type: 'text' })
  objetivo?: string;

  @Column({ nullable: true, type: 'text' })
  realidad?: string;

  @Column({ nullable: true, type: 'simple-array' })
  opciones?: string[];

  @Column({ nullable: true, type: 'text' })
  voluntad?: string;

  @Column({ nullable: true, type: 'text' })
  resumen?: string;

  @Column({ nullable: true, type: 'text' })
  reflexion?: string;

  @Column({ nullable: true, type: 'text' })
  planAccion?: string;

  /** The person's own phrases kept for the next session, only if they turned the memory on. */
  @Column({ type: 'jsonb', nullable: true })
  memoria?: Record<string, string> | null;

  /** Set once a turn of this session showed distress: nothing of it is remembered. */
  @Column({ type: 'boolean', default: false })
  memoriaBloqueada: boolean;

  @CreateDateColumn()
  criadaEn: Date;

  @UpdateDateColumn()
  actualizadaEn: Date;

  @Column({ nullable: true })
  finalizadaEn?: Date;

  @Column({
    type: 'enum',
    enum: ['ACTIVE', 'PAUSED', 'CLOSED'],
    default: 'ACTIVE'
  })
  status: 'ACTIVE' | 'PAUSED' | 'CLOSED';

  // Same meaning as NOW() + interval '45 minutes'. Written in the form TypeORM compares
  // against (it strips the "::interval" cast PostgreSQL stores), so the schema-drift check in
  // tests/integration/migrations.test.ts sees no difference. The database default is unchanged.
  @Column({ default: () => "(now() + '00:45:00')" })
  expiresAt: Date;

  @Column({ nullable: true })
  pausedAt?: Date;

  @Column({ default: 0 })
  pausedDuration: number;

  @Column({ nullable: true })
  warningShownAt?: Date;

  @Column({ nullable: true, type: 'varchar', length: 255 })
  deviceId?: string;

  /**
   * Set once a turn of this session received the predefined safety reply (RISK / IMMINENT).
   * It marks the session for the rest of its life: later turns keep the supportive tone.
   */
  @Column({ type: 'boolean', default: false })
  safetyHold: boolean;

  @ManyToOne(() => Usuario, usuario => usuario.sesiones)
  @JoinColumn({ name: 'usuarioId' })
  usuario: Usuario;

  @OneToMany(() => Mensaje, mensaje => mensaje.sesion)
  mensajes: Mensaje[];

  @OneToMany(() => AlertaCrisis, alerta => alerta.sesion)
  alertas: AlertaCrisis[];

  @OneToMany(() => CostePorProveedor, coste => coste.sesion)
  costes: CostePorProveedor[];
}
