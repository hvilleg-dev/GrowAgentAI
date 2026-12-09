import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Records the ids (`jti`) of the temporary login tokens that have already completed the
 * second-factor step, so each of them can be used exactly once within its validity window.
 *
 * Additive and safe on existing data: it only creates a new, empty table. Rows are short-lived
 * (a token is valid for minutes) and are removed opportunistically by the verification step
 * (utils/twoFactorTokenStore.ts). It is not a TypeORM entity: it is accessed with two raw
 * statements and managed only here.
 */
export class AddConsumedTwoFactorTokens1796840534163 implements MigrationInterface {
  name = 'AddConsumedTwoFactorTokens1796840534163';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS consumed_two_factor_tokens (
        jti UUID PRIMARY KEY,
        "consumedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "expiresAt" TIMESTAMPTZ NOT NULL
      )
    `);
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_consumed_two_factor_tokens_expires ON consumed_two_factor_tokens ("expiresAt")'
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS consumed_two_factor_tokens');
  }
}
