import { Entity, PrimaryColumn, Column, ManyToOne, JoinColumn, Index } from 'typeorm';
import { Usuario } from './Usuario';

/**
 * A product event used to compute the KPIs (activation, goal created, commitment done, weekly return...).
 * `props` must not carry the content of conversations. Deleting the user deletes their events.
 */
@Entity('analytics_events')
@Index('IDX_analytics_events_usuario_at', ['usuarioId', 'at'])
@Index('IDX_analytics_events_name_at', ['name', 'at'])
export class AnalyticsEvent {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'PK_analytics_events' })
  id: string;

  @Column('uuid')
  usuarioId: string;

  @Column({ type: 'varchar', length: 64 })
  name: string;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  props: Record<string, unknown>;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  at: Date;

  @ManyToOne(() => Usuario, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'usuarioId', foreignKeyConstraintName: 'FK_analytics_events_usuario' })
  usuario: Usuario;
}
