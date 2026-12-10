import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Deleting a session failed once it had a model reply: every reply stores a `costes_por_proveedor` row that points at
 * the session, and that foreign key had no delete rule, so the database refused to remove the session.
 *
 * The cost rows are the books of what the AI has cost (the monthly budget is summed from them by date), so they are kept
 * when a session goes: `sesionId` may now be NULL and the foreign key is ON DELETE SET NULL. Only the link to the
 * deleted session is lost. The constraint keeps its name, so the entities and the schema still match exactly.
 *
 * `down` restores the previous shape. Rows whose session is gone cannot be given a session again, so they are deleted
 * (rolling back this migration therefore loses the cost history of sessions that were deleted in the meantime).
 */
export class DetachCostsFromDeletedSessions1796853000000 implements MigrationInterface {
  name = 'DetachCostsFromDeletedSessions1796853000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "costes_por_proveedor" ALTER COLUMN "sesionId" DROP NOT NULL');
    await queryRunner.query('ALTER TABLE "costes_por_proveedor" DROP CONSTRAINT IF EXISTS "FK_0b73ea139ba1993e44d175c431e"');
    await queryRunner.query(
      'ALTER TABLE "costes_por_proveedor" ADD CONSTRAINT "FK_0b73ea139ba1993e44d175c431e" ' +
        'FOREIGN KEY ("sesionId") REFERENCES "sesiones"("id") ON DELETE SET NULL ON UPDATE NO ACTION'
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DELETE FROM "costes_por_proveedor" WHERE "sesionId" IS NULL');
    await queryRunner.query('ALTER TABLE "costes_por_proveedor" DROP CONSTRAINT IF EXISTS "FK_0b73ea139ba1993e44d175c431e"');
    await queryRunner.query(
      'ALTER TABLE "costes_por_proveedor" ADD CONSTRAINT "FK_0b73ea139ba1993e44d175c431e" ' +
        'FOREIGN KEY ("sesionId") REFERENCES "sesiones"("id") ON DELETE NO ACTION ON UPDATE NO ACTION'
    );
    await queryRunner.query('ALTER TABLE "costes_por_proveedor" ALTER COLUMN "sesionId" SET NOT NULL');
  }
}
