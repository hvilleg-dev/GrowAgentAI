import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Columns used by the emotional-safety protocol (F1.4). All additive and nullable / defaulted,
 * so existing rows and the running application are unaffected:
 *
 *  - usuarios.pais           ISO 3166-1 alpha-2 country the user chose; picks the help resources.
 *  - sesiones.safetyHold     true once a turn of the session received the predefined safety reply.
 *  - alertas_crisis.capaDeteccion   which detection layer set the level ('regex' | 'classifier').
 */
export class AddCrisisSafetyColumns1796841064880 implements MigrationInterface {
  name = 'AddCrisisSafetyColumns1796841064880';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "usuarios" ADD COLUMN IF NOT EXISTS "pais" character varying(2)');
    await queryRunner.query('ALTER TABLE "sesiones" ADD COLUMN IF NOT EXISTS "safetyHold" boolean NOT NULL DEFAULT false');
    await queryRunner.query('ALTER TABLE "alertas_crisis" ADD COLUMN IF NOT EXISTS "capaDeteccion" character varying(20)');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "alertas_crisis" DROP COLUMN IF EXISTS "capaDeteccion"');
    await queryRunner.query('ALTER TABLE "sesiones" DROP COLUMN IF EXISTS "safetyHold"');
    await queryRunner.query('ALTER TABLE "usuarios" DROP COLUMN IF EXISTS "pais"');
  }
}
