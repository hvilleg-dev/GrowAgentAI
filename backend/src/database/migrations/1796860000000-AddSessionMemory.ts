import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Memory between sessions. `usuarios.memoriaActivadaEn` records when the person turned it on (NULL = off, the case for
 * every existing account). `sesiones.memoria` holds the person's own words kept from that session. Both are additive and
 * nullable. `down` drops them, and with them what had been saved.
 */
export class AddSessionMemory1796860000000 implements MigrationInterface {
  name = 'AddSessionMemory1796860000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "usuarios" ADD COLUMN IF NOT EXISTS "memoriaActivadaEn" TIMESTAMP');
    await queryRunner.query('ALTER TABLE "sesiones" ADD COLUMN IF NOT EXISTS "memoria" jsonb');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "sesiones" DROP COLUMN IF EXISTS "memoria"');
    await queryRunner.query('ALTER TABLE "usuarios" DROP COLUMN IF EXISTS "memoriaActivadaEn"');
  }
}
