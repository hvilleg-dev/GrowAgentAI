import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Progress Engine (F3.1), part 2: `goal_milestones` and `check_ins`.
 *
 * Additive (new tables only; safe on existing data). Both tables hang from a goal and from the goal's
 * user with ON DELETE CASCADE, so the existing DELETE /api/goals/:id keeps working and removes them too.
 *
 * Database-level invariants (CHECK constraints): milestone weight 1..1000, `completedAt` set exactly when the
 * milestone is `completed`, check-in scale `scaleMin < scaleMax` and `score` inside that scale.
 */
export class AddMilestonesAndCheckIns1796848935508 implements MigrationInterface {
  name = 'AddMilestonesAndCheckIns1796848935508';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "goal_milestones" (
        "id" uuid NOT NULL,
        "goalId" uuid NOT NULL,
        "title" character varying(200) NOT NULL,
        "description" text,
        "weight" integer NOT NULL DEFAULT '1',
        "dueAt" TIMESTAMP WITH TIME ZONE,
        "status" character varying(32) NOT NULL DEFAULT 'not_started',
        "completedAt" TIMESTAMP WITH TIME ZONE,
        "order" integer NOT NULL DEFAULT '0',
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_goal_milestones" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_goal_milestones_status" CHECK ("status" IN ('not_started', 'in_progress', 'completed')),
        CONSTRAINT "CHK_goal_milestones_weight" CHECK ("weight" >= 1 AND "weight" <= 1000),
        CONSTRAINT "CHK_goal_milestones_completed" CHECK (("status" = 'completed') = ("completedAt" IS NOT NULL))
      )
    `);
    await queryRunner.query(
      `ALTER TABLE "goal_milestones" ADD CONSTRAINT "FK_goal_milestones_goal" FOREIGN KEY ("goalId") REFERENCES "goals"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
    );
    await queryRunner.query(`CREATE INDEX "IDX_goal_milestones_goal_order" ON "goal_milestones" ("goalId", "order")`);

    await queryRunner.query(`
      CREATE TABLE "check_ins" (
        "id" uuid NOT NULL,
        "usuarioId" uuid NOT NULL,
        "goalId" uuid NOT NULL,
        "dimension" character varying(32) NOT NULL,
        "score" integer NOT NULL,
        "scaleMin" integer NOT NULL DEFAULT '1',
        "scaleMax" integer NOT NULL DEFAULT '10',
        "question" text,
        "source" character varying(32) NOT NULL DEFAULT 'periodic',
        "recordedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_check_ins" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_check_ins_dimension" CHECK ("dimension" IN ('confidence', 'progress', 'energy')),
        CONSTRAINT "CHK_check_ins_source" CHECK ("source" IN ('baseline', 'periodic', 'session')),
        CONSTRAINT "CHK_check_ins_scale" CHECK ("scaleMin" < "scaleMax"),
        CONSTRAINT "CHK_check_ins_score" CHECK ("score" >= "scaleMin" AND "score" <= "scaleMax")
      )
    `);
    await queryRunner.query(
      `ALTER TABLE "check_ins" ADD CONSTRAINT "FK_check_ins_usuario" FOREIGN KEY ("usuarioId") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
    );
    await queryRunner.query(
      `ALTER TABLE "check_ins" ADD CONSTRAINT "FK_check_ins_goal" FOREIGN KEY ("goalId") REFERENCES "goals"("id") ON DELETE CASCADE ON UPDATE NO ACTION`
    );
    await queryRunner.query(`CREATE INDEX "IDX_check_ins_usuario_recorded" ON "check_ins" ("usuarioId", "recordedAt")`);
    await queryRunner.query(
      `CREATE INDEX "IDX_check_ins_goal_dimension_recorded" ON "check_ins" ("goalId", "dimension", "recordedAt")`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "check_ins"');
    await queryRunner.query('DROP TABLE IF EXISTS "goal_milestones"');
  }
}
