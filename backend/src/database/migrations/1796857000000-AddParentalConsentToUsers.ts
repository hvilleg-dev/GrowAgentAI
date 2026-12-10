import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A person of 16 or 17 must state that their parents or guardians authorize the use of the app. This column records
 * when they did (NULL = no statement, which is the case for adults and for every account created before this rule).
 * Additive and nullable, so it changes nothing for existing rows. `down` drops it (the record of the statements is lost).
 */
export class AddParentalConsentToUsers1796857000000 implements MigrationInterface {
  name = 'AddParentalConsentToUsers1796857000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "usuarios" ADD COLUMN IF NOT EXISTS "consentimientoParentalEn" TIMESTAMP');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "usuarios" DROP COLUMN IF EXISTS "consentimientoParentalEn"');
  }
}
