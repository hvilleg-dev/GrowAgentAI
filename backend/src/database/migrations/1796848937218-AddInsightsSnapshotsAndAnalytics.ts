import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Progress Engine (F3.1), part 3: `session_insights`, `progress_snapshots` and `analytics_events`.
 *
 * Additive (new tables only; safe on existing data).
 *  - session_insights.sesionId -> sesiones: ON DELETE CASCADE (an insight belongs to its session; the existing
 *    DELETE /api/sessions/:id keeps working). session_insights.goalId -> goals: ON DELETE SET NULL.
 *  - progress_snapshots.goalId -> goals and analytics_events.usuarioId -> usuarios: ON DELETE CASCADE.
 *
 * Snapshot figures are constrained at the database level: completionPct 0..100, commitmentRate 0..1 (or NULL
 * when there was nothing to measure), and doneMilestones <= totalMilestones.
 */
export class AddInsightsSnapshotsAndAnalytics1796848937218 implements MigrationInterface {
  name = 'AddInsightsSnapshotsAndAnalytics1796848937218';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "session_insights" (
        "id" uuid NOT NULL,
        "sesionId" uuid NOT NULL,
        "goalId" uuid,
        "text" text NOT NULL,
        "status" character varying(32) NOT NULL DEFAULT 'proposed',
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "decidedAt" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_session_insights" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_session_insights_status" CHECK ("status" IN ('proposed', 'confirmed', 'rejected'))
      )
    `);
    await queryRunner.query(
      `ALTER TABLE "session_insights" ADD CONSTRAINT "FK_session_insights_sesion" FOREIGN KEY ("sesionId") REFERENCES "sesiones"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
    );
    await queryRunner.query(
      `ALTER TABLE "session_insights" ADD CONSTRAINT "FK_session_insights_goal" FOREIGN KEY ("goalId") REFERENCES "goals"("id") ON DELETE SET NULL ON UPDATE NO ACTION`
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_session_insights_sesion_status" ON "session_insights" ("sesionId", "status")`
    );
    await queryRunner.query(`CREATE INDEX "IDX_session_insights_goal" ON "session_insights" ("goalId")`);

    await queryRunner.query(`
      CREATE TABLE "progress_snapshots" (
        "id" uuid NOT NULL,
        "goalId" uuid NOT NULL,
        "completionPct" numeric(5,2) NOT NULL,
        "doneMilestones" integer NOT NULL,
        "totalMilestones" integer NOT NULL,
        "commitmentRate" numeric(5,4),
        "calcVersion" integer NOT NULL DEFAULT '1',
        "snapshotAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_progress_snapshots" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_progress_snapshots_pct" CHECK ("completionPct" >= 0 AND "completionPct" <= 100),
        CONSTRAINT "CHK_progress_snapshots_rate" CHECK ("commitmentRate" IS NULL OR ("commitmentRate" >= 0 AND "commitmentRate" <= 1)),
        CONSTRAINT "CHK_progress_snapshots_counts" CHECK ("doneMilestones" >= 0 AND "totalMilestones" >= "doneMilestones")
      )
    `);
    await queryRunner.query(
      `ALTER TABLE "progress_snapshots" ADD CONSTRAINT "FK_progress_snapshots_goal" FOREIGN KEY ("goalId") REFERENCES "goals"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_progress_snapshots_goal_at" ON "progress_snapshots" ("goalId", "snapshotAt")`
    );

    await queryRunner.query(`
      CREATE TABLE "analytics_events" (
        "id" uuid NOT NULL,
        "usuarioId" uuid NOT NULL,
        "name" character varying(64) NOT NULL,
        "props" jsonb NOT NULL DEFAULT '{}',
        "at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_analytics_events" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `ALTER TABLE "analytics_events" ADD CONSTRAINT "FK_analytics_events_usuario" FOREIGN KEY ("usuarioId") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
    );
    await queryRunner.query(`CREATE INDEX "IDX_analytics_events_usuario_at" ON "analytics_events" ("usuarioId", "at")`);
    await queryRunner.query(`CREATE INDEX "IDX_analytics_events_name_at" ON "analytics_events" ("name", "at")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "analytics_events"');
    await queryRunner.query('DROP TABLE IF EXISTS "progress_snapshots"');
    await queryRunner.query('DROP TABLE IF EXISTS "session_insights"');
  }
}
