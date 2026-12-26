import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Memory between sessions. `usuarios.memoriaActivadaEn` records when the person turned it on (NULL = off, the case for
 * every existing account). `sesiones.memoria` holds the person's own words kept from that session, and
 * `sesiones.memoriaBloqueada` marks sessions that are never remembered. All additive. `down` drops them, and with them
 * what had been saved.
 */
export class AddSessionMemory1796860000000 implements MigrationInterface {
  name = 'AddSessionMemory1796860000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "usuarios" ADD COLUMN IF NOT EXISTS "memoriaActivadaEn" TIMESTAMP');
    await queryRunner.query('ALTER TABLE "sesiones" ADD COLUMN IF NOT EXISTS "memoria" jsonb');
    await queryRunner.query('ALTER TABLE "sesiones" ADD COLUMN IF NOT EXISTS "memoriaBloqueada" boolean NOT NULL DEFAULT false');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "sesiones" DROP COLUMN IF EXISTS "memoriaBloqueada"');
    await queryRunner.query('ALTER TABLE "sesiones" DROP COLUMN IF EXISTS "memoria"');
    await queryRunner.query('ALTER TABLE "usuarios" DROP COLUMN IF EXISTS "memoriaActivadaEn"');
  }
}
