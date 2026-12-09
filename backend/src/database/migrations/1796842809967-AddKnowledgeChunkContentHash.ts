import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Makes `knowledge_chunks` loadable more than once without duplicating rows: every chunk gets
 * a `content_hash` (md5 of its text) and (idioma, archivo, seccion, content_hash) becomes
 * unique, so the seeder can upsert (see services/knowledgeSeeder.ts).
 *
 * Safe on an empty table (production today) and on a populated one:
 *  - existing rows are backfilled with md5(contenido) in SQL, then the column becomes NOT NULL;
 *  - rows that are exact copies of each other (same language, file, section and text, e.g. from
 *    running the earlier non-idempotent seeder twice) are collapsed to one before the
 *    constraint is added. Nothing else is deleted.
 *
 * Not a TypeORM entity (raw SQL with the `vector` type), so it is managed only by migrations.
 */
export class AddKnowledgeChunkContentHash1796842809967 implements MigrationInterface {
  name = 'AddKnowledgeChunkContentHash1796842809967';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE knowledge_chunks ADD COLUMN IF NOT EXISTS content_hash VARCHAR(64)');
    await queryRunner.query('UPDATE knowledge_chunks SET content_hash = md5(contenido) WHERE content_hash IS NULL');

    // Keep the first copy (lowest physical position) of any exact duplicate.
    await queryRunner.query(`
      DELETE FROM knowledge_chunks a
      USING knowledge_chunks b
      WHERE a.idioma = b.idioma
        AND a.archivo = b.archivo
        AND a.seccion IS NOT DISTINCT FROM b.seccion
        AND a.content_hash = b.content_hash
        AND a.ctid > b.ctid
    `);

    await queryRunner.query('ALTER TABLE knowledge_chunks ALTER COLUMN content_hash SET NOT NULL');
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'uq_knowledge_chunks_content' AND conrelid = 'knowledge_chunks'::regclass
        ) THEN
          ALTER TABLE knowledge_chunks
            ADD CONSTRAINT uq_knowledge_chunks_content UNIQUE (idioma, archivo, seccion, content_hash);
        END IF;
      END
      $$
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE knowledge_chunks DROP CONSTRAINT IF EXISTS uq_knowledge_chunks_content');
    await queryRunner.query('ALTER TABLE knowledge_chunks DROP COLUMN IF EXISTS content_hash');
  }
}
