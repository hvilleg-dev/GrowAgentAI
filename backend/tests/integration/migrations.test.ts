import { Client } from 'pg';
import { AppDataSource, initializeDatabase, closeDatabase } from '@/database/db';
import { AddConsumedTwoFactorTokens1796840534163 } from '@/database/migrations/1796840534163-AddConsumedTwoFactorTokens';
import { getTestDatabaseUrl } from '../setup/testDatabase';

const ENTITY_TABLES = [
  'usuarios',
  'sesiones',
  'mensajes',
  'goals',
  'incrustaciones',
  'alertas_crisis',
  'costes_por_proveedor',
  'configuraciones_sistema'
];

/** Leaves the (disposable, local) test database with an empty schema. */
async function emptySchema(): Promise<void> {
  const client = new Client({ connectionString: getTestDatabaseUrl() });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
    await client.query('CREATE EXTENSION IF NOT EXISTS vector');
  } finally {
    await client.end();
  }
}

const tableExists = async (name: string): Promise<boolean> =>
  (await AppDataSource.query('SELECT to_regclass($1) IS NOT NULL AS present', [`public.${name}`]))[0].present;

const appliedMigrations = async (): Promise<string[]> =>
  (await AppDataSource.query('SELECT name FROM migraciones_typeorm ORDER BY id')).map((row: { name: string }) => row.name);

const MIGRATION_NAMES = [
  'Baseline1796688000000',
  'AddKnowledgeChunks1796688000001',
  'AddConsumedTwoFactorTokens1796840534163'
];

const unit = (index: number): string => `[${Array.from({ length: 1536 }, (_, i) => (i === index ? 1 : 0)).join(',')}]`;

describe('Database migrations', () => {
  beforeAll(async () => {
    await emptySchema();
    await initializeDatabase(); // applies the migrations to the empty database
  });
  afterAll(async () => {
    await closeDatabase();
    // Other test files build the schema themselves; leave an empty one for them.
    await emptySchema();
  });

  it('never lets TypeORM rewrite the schema on its own', () => {
    expect(AppDataSource.options.synchronize).toBe(false);
  });

  it('builds the complete schema from an empty database and records the migrations', async () => {
    for (const table of [...ENTITY_TABLES, 'knowledge_chunks', 'consumed_two_factor_tokens', 'migraciones_typeorm']) {
      expect({ table, exists: await tableExists(table) }).toEqual({ table, exists: true });
    }
    expect(await appliedMigrations()).toEqual(MIGRATION_NAMES);
  });

  it('matches the entities exactly: an entity changed without a migration fails here', async () => {
    const pending = (await AppDataSource.driver.createSchemaBuilder().log()).upQueries.map(q => q.query);
    // If this fails, write a migration for the entity change (do NOT turn synchronize on).
    expect(pending).toEqual([]);
  });

  it('is idempotent: running the migrations again changes nothing', async () => {
    expect(await AppDataSource.runMigrations()).toEqual([]);
  });

  describe('knowledge_chunks (pgvector)', () => {
    it('has the HNSW and language/file indexes', async () => {
      const rows: Array<{ indexname: string; indexdef: string }> = await AppDataSource.query(
        "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'knowledge_chunks'"
      );
      const byName = Object.fromEntries(rows.map(row => [row.indexname, row.indexdef]));
      expect(byName.idx_knowledge_chunks_vector).toMatch(/USING hnsw .*vector_cosine_ops/);
      expect(byName.idx_knowledge_chunks_idioma_archivo).toBeDefined();
    });

    it('answers the same similarity query that utils/knowledgeSearch.ts runs', async () => {
      await AppDataSource.query('TRUNCATE knowledge_chunks');
      const insert = (archivo: string, vector: string, idioma = 'es') =>
        AppDataSource.query(
          'INSERT INTO knowledge_chunks (archivo, seccion, contenido, tokens, vector, idioma) VALUES ($1, $2, $3, $4, $5::vector, $6)',
          [archivo, 's', `contenido ${archivo}`, 10, vector, idioma]
        );
      await insert('near.md', unit(0));
      await insert('far.md', unit(500));
      await insert('english.md', unit(0), 'en');

      const rows = await AppDataSource.query(
        `SELECT archivo, 1 - (vector <=> $1::vector) as similarity
         FROM knowledge_chunks WHERE idioma = $2 ORDER BY vector <=> $1::vector LIMIT $3`,
        [unit(0), 'es', 3]
      );
      expect(rows.map((row: { archivo: string }) => row.archivo)).toEqual(['near.md', 'far.md']);
      expect(Number(rows[0].similarity)).toBeCloseTo(1, 5);
    });
  });

  describe('consumed_two_factor_tokens', () => {
    it('can be reverted and applied again without touching other tables', async () => {
      const queryRunner = AppDataSource.createQueryRunner();
      try {
        const migration = new AddConsumedTwoFactorTokens1796840534163();
        await migration.down(queryRunner);
        expect(await tableExists('consumed_two_factor_tokens')).toBe(false);
        expect(await tableExists('usuarios')).toBe(true);

        await migration.up(queryRunner);
        await migration.up(queryRunner); // idempotent
        expect(await tableExists('consumed_two_factor_tokens')).toBe(true);
      } finally {
        await queryRunner.release();
      }
    });

    it('accepts a token id once: the second insert of the same id conflicts', async () => {
      const insert = () =>
        AppDataSource.query(
          `INSERT INTO consumed_two_factor_tokens (jti, "expiresAt") VALUES ('00000000-0000-4000-8000-0000000000aa', NOW() + INTERVAL '5 minutes') ON CONFLICT (jti) DO NOTHING RETURNING jti`
        );
      expect(await insert()).toHaveLength(1);
      expect(await insert()).toHaveLength(0);
      await AppDataSource.query('TRUNCATE consumed_two_factor_tokens');
    });
  });

  describe('a database that already has the schema (production)', () => {
    it('keeps the data, records the baseline, and only adds what is missing', async () => {
      await AppDataSource.query(
        `INSERT INTO usuarios (id, nombre, email, "passwordHash") VALUES (gen_random_uuid(), 'Existing', 'existing@test.local', 'x')`
      );
      // Production today: tables built by synchronize, no migration history, no knowledge_chunks.
      await AppDataSource.query('DELETE FROM migraciones_typeorm');
      await AppDataSource.query('DROP TABLE knowledge_chunks');

      const applied = await AppDataSource.runMigrations({ transaction: 'all' });

      expect(applied.map(migration => migration.name)).toEqual(MIGRATION_NAMES);
      expect((await AppDataSource.query('SELECT COUNT(*)::int AS n FROM usuarios'))[0].n).toBe(1);
      expect(await tableExists('knowledge_chunks')).toBe(true);
      expect((await AppDataSource.driver.createSchemaBuilder().log()).upQueries).toHaveLength(0);
    });
  });

  describe('a half-built database', () => {
    it('is refused, and nothing is applied', async () => {
      await AppDataSource.query('DELETE FROM migraciones_typeorm');
      await AppDataSource.query('DROP TABLE knowledge_chunks');
      await AppDataSource.query('DROP TABLE alertas_crisis');

      await expect(AppDataSource.runMigrations({ transaction: 'all' })).rejects.toThrow(/only part of the schema.*alertas_crisis/s);

      expect(await tableExists('knowledge_chunks')).toBe(false); // the second migration was rolled back too
      expect(await appliedMigrations()).toEqual([]);
    });
  });
});
