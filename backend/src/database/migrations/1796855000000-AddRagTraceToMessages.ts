import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Traceability of the RAG: each coach answer records which corpus fragments the model was shown (id, file, section and
 * similarity). It is what lets someone find out, when an answer is odd, whether it came from retrieved material.
 *
 * Additive and nullable, so existing rows stay valid and no data is needed to apply it. It holds no text of the person.
 * `down` drops the column (the trace is lost, nothing else).
 */
export class AddRagTraceToMessages1796855000000 implements MigrationInterface {
  name = 'AddRagTraceToMessages1796855000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "mensajes" ADD COLUMN IF NOT EXISTS "ragChunks" jsonb');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "mensajes" DROP COLUMN IF EXISTS "ragChunks"');
  }
}
