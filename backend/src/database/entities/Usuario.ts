import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany
} from 'typeorm';
import { Sesion } from './Sesion';
import { AlertaCrisis } from './AlertaCrisis';
import { Goal } from './Goal';

@Entity('usuarios')
export class Usuario {
  @PrimaryColumn('uuid')
  id: string;

  @Column()
  nombre: string;

  @Column({ unique: true })
  email: string;

  @Column()
  passwordHash: string;

  @Column({ nullable: true })
  telefonoCoach?: string;

  @Column({ nullable: true })
  avatar?: string;

  @Column({ default: 'es', length: 2 })
  idioma: string;

  @Column({ default: 'light', length: 10 })
  tema: string;

  @Column({ nullable: true })
  edad?: number;

  /** When a person of 16 or 17 stated that their parents or guardians authorize the use of the app (NULL: no statement). */
  @Column({ type: 'timestamp', nullable: true })
  consentimientoParentalEn?: Date | null;

  /** When the person turned on the memory between sessions (NULL: off). */
  @Column({ type: 'timestamp', nullable: true })
  memoriaActivadaEn?: Date | null;

  @Column({ length: 20, nullable: true })
  genero?: string;

  @Column({ nullable: true, length: 100 })
  ocupacion?: string;

  @Column({ nullable: true, length: 50 })
  estiloCoaching?: string;

  /** ISO 3166-1 alpha-2 country code chosen by the user; selects the help resources shown in the safety response. */
  @Column({ type: 'varchar', length: 2, nullable: true })
  pais?: string | null;

  @Column({ default: true })
  activo: boolean;

  @Column({ default: false })
  twoFactorEnabled: boolean;

  @Column({ nullable: true })
  twoFactorSecret?: string;

  @CreateDateColumn()
  criadoEn: Date;

  @UpdateDateColumn()
  actualizadoEn: Date;

  @OneToMany(() => Sesion, sesion => sesion.usuario)
  sesiones: Sesion[];

  @OneToMany(() => AlertaCrisis, alerta => alerta.usuario)
  alertas: AlertaCrisis[];

  @OneToMany(() => Goal, goal => goal.usuario)
  goals: Goal[];
}
