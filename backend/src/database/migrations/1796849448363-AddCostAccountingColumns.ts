import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Real cost accounting (F1.5). On `costes_por_proveedor`, additive:
 *
 *  - costeTotalUSD   may now be NULL: a model without a listed price is recorded with its tokens and no cost.
 *  - modelo          the model the provider reported as having served the answer.
 *  - tokensCacheados input tokens served from the provider's prompt cache (part of tokensEntrada).
 *
 * `down` restores the previous shape: rows without a cost get 0 first so NOT NULL can be set again.
 */
export class AddCostAccountingColumns1796849448363 implements MigrationInterface {
  name = 'AddCostAccountingColumns1796849448363';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "costes_por_proveedor" ALTER COLUMN "costeTotalUSD" DROP NOT NULL');
    await queryRunner.query('ALTER TABLE "costes_por_proveedor" ADD COLUMN IF NOT EXISTS "modelo" character varying(100)');
    await queryRunner.query('ALTER TABLE "costes_por_proveedor" ADD COLUMN IF NOT EXISTS "tokensCacheados" integer NOT NULL DEFAULT 0');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "costes_por_proveedor" DROP COLUMN IF EXISTS "tokensCacheados"');
    await queryRunner.query('ALTER TABLE "costes_por_proveedor" DROP COLUMN IF EXISTS "modelo"');
    await queryRunner.query('UPDATE "costes_por_proveedor" SET "costeTotalUSD" = 0 WHERE "costeTotalUSD" IS NULL');
    await queryRunner.query('ALTER TABLE "costes_por_proveedor" ALTER COLUMN "costeTotalUSD" SET NOT NULL');
  }
}
