import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Creates `knowledge_chunks`, the pgvector table that retrieval (utils/knowledgeSearch.ts) reads.
 *
 * It was never created in production: the only thing that made it was the manual `seed:kb`
 * script, which had not been run there, so every chat turn queried a missing table, logged a
 * warning and answered without any knowledge-base context. The table is created EMPTY; loading
 * it is a separate, deliberate step (`npm run seed:kb`, see docs/RAG_ARCHITECTURE_ES.md).
 *
 * It is not a TypeORM entity (raw SQL with the `vector` type), so it is managed only here.
 */
export class AddKnowledgeChunks1796688000001 implements MigrationInterface {
  name = 'AddKnowledgeChunks1796688000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [{ installed }] = await queryRunner.query(
      "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS installed"
    );
    if (!installed) {
      await queryRunner.query('CREATE EXTENSION IF NOT EXISTS vector');
    }

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS knowledge_chunks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        archivo VARCHAR(255) NOT NULL,
        seccion VARCHAR(500),
        contenido TEXT NOT NULL,
        tokens INTEGER NOT NULL,
        vector vector(1536),
        idioma CHAR(2) NOT NULL DEFAULT 'es',
        "criadoEn" TIMESTAMP DEFAULT NOW()
      )
    `);
    // Approximate nearest-neighbour index for cosine similarity (the `<=>` operator).
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_vector ON knowledge_chunks USING hnsw (vector vector_cosine_ops)'
    );
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_idioma_archivo ON knowledge_chunks (idioma, archivo)'
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Drops the loaded knowledge base too; it can be rebuilt with `npm run seed:kb`.
    await queryRunner.query('DROP TABLE IF EXISTS knowledge_chunks');
  }
}
