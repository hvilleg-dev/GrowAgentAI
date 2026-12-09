import {
  Entity,
  PrimaryColumn,
  Column,
  ManyToOne,
  CreateDateColumn,
  JoinColumn
} from 'typeorm';
import { Sesion } from './Sesion';

@Entity('costes_por_proveedor')
export class CostePorProveedor {
  @PrimaryColumn('uuid')
  id: string;

  @Column('uuid')
  sesionId: string;

  @Column({ type: 'enum', enum: ['claude', 'openai'] })
  proveedor: 'claude' | 'openai';

  /** USD from the versioned pricing file; null when the model has no listed price. */
  @Column({ type: 'decimal', precision: 12, scale: 6, nullable: true })
  costeTotalUSD: number | null;

  /** Model the provider reported as having served the answer. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  modelo?: string | null;

  @Column()
  tokensEntrada: number;

  @Column()
  tokensSalida: number;

  /** Part of tokensEntrada served from the provider's prompt cache. */
  @Column({ type: 'int', default: 0 })
  tokensCacheados: number;

  @CreateDateColumn()
  criadoEn: Date;

  @ManyToOne(() => Sesion, sesion => sesion.costes)
  @JoinColumn({ name: 'sesionId' })
  sesion: Sesion;
}
