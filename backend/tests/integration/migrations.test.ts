import { Client } from 'pg';
import { AppDataSource, initializeDatabase, closeDatabase } from '@/database/db';
import { AddCrisisSafetyColumns1796841064880 } from '@/database/migrations/1796841064880-AddCrisisSafetyColumns';
import { AddCostAccountingColumns1796849448363 } from '@/database/migrations/1796849448363-AddCostAccountingColumns';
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
    for (const table of [...ENTITY_TABLES, 'knowledge_chunks', 'migraciones_typeorm']) {
      expect({ table, exists: await tableExists(table) }).toEqual({ table, exists: true });
    }
    expect(await appliedMigrations()).toEqual(['Baseline1796688000000', 'AddKnowledgeChunks1796688000001', 'AddCrisisSafetyColumns1796841064880', 'AddCostAccountingColumns1796849448363']);
  });

  it('matches the entities exactly: an entity changed without a migration fails here', async () => {
    const pending = (await AppDataSource.driver.createSchemaBuilder().log()).upQueries.map(q => q.query);
    // If this fails, write a migration for the entity change (do NOT turn synchronize on).
    expect(pending).toEqual([]);
  });

  it('is idempotent: running the migrations again changes nothing', async () => {
    expect(await AppDataSource.runMigrations()).toEqual([]);
  });

  describe('AddCrisisSafetyColumns (emotional-safety protocol)', () => {
    const safetyColumns = async () =>
      AppDataSource.query(
        `SELECT table_name, column_name, is_nullable, column_default FROM information_schema.columns
         WHERE (table_name, column_name) IN (('usuarios', 'pais'), ('sesiones', 'safetyHold'), ('alertas_crisis', 'capaDeteccion'))
         ORDER BY table_name`
      );

    it('adds usuarios.pais and alertas_crisis.capaDeteccion as nullable, and sesiones.safetyHold defaulting to false', async () => {
      expect(await safetyColumns()).toEqual([
        { table_name: 'alertas_crisis', column_name: 'capaDeteccion', is_nullable: 'YES', column_default: null },
        { table_name: 'sesiones', column_name: 'safetyHold', is_nullable: 'NO', column_default: 'false' },
        { table_name: 'usuarios', column_name: 'pais', is_nullable: 'YES', column_default: null }
      ]);
    });

    it('has a working down, and up restores the exact schema the entities describe', async () => {
      const runner = AppDataSource.createQueryRunner();
      try {
        await new AddCrisisSafetyColumns1796841064880().down(runner);
        expect(await safetyColumns()).toEqual([]);

        await new AddCrisisSafetyColumns1796841064880().up(runner);
        expect(await safetyColumns()).toHaveLength(3);
        expect((await AppDataSource.driver.createSchemaBuilder().log()).upQueries).toHaveLength(0);
      } finally {
        await runner.release();
      }
    });

    it('leaves existing rows valid: the new columns start empty / false', async () => {
      const runner = AppDataSource.createQueryRunner();
      try {
        await new AddCrisisSafetyColumns1796841064880().down(runner);
        const [{ id: userId }] = await AppDataSource.query(
          `INSERT INTO usuarios (id, nombre, email, "passwordHash") VALUES (gen_random_uuid(), 'Before', 'before@test.local', 'x') RETURNING id`
        );
        const [{ id: sessionId }] = await AppDataSource.query(
          `INSERT INTO sesiones (id, "usuarioId") VALUES (gen_random_uuid(), $1) RETURNING id`,
          [userId]
        );

        await new AddCrisisSafetyColumns1796841064880().up(runner);

        const [user] = await AppDataSource.query('SELECT pais FROM usuarios WHERE id = $1', [userId]);
        const [session] = await AppDataSource.query('SELECT "safetyHold" FROM sesiones WHERE id = $1', [sessionId]);
        expect(user.pais).toBeNull();
        expect(session.safetyHold).toBe(false);

        // Running up again is harmless.
        await new AddCrisisSafetyColumns1796841064880().up(runner);
        expect(await safetyColumns()).toHaveLength(3);
      } finally {
        await AppDataSource.query(`DELETE FROM sesiones WHERE "usuarioId" IN (SELECT id FROM usuarios WHERE email = 'before@test.local')`);
        await AppDataSource.query(`DELETE FROM usuarios WHERE email = 'before@test.local'`);
        await runner.release();
      }
    });
  });

  describe('AddCostAccountingColumns (real cost accounting)', () => {
    const costColumns = async () =>
      AppDataSource.query(
        `SELECT column_name, is_nullable, column_default FROM information_schema.columns
         WHERE table_name = 'costes_por_proveedor' AND column_name IN ('costeTotalUSD', 'modelo', 'tokensCacheados')
         ORDER BY column_name`
      );

    it('lets the cost be empty, and adds the model and the cached-token count', async () => {
      expect(await costColumns()).toEqual([
        { column_name: 'costeTotalUSD', is_nullable: 'YES', column_default: null },
        { column_name: 'modelo', is_nullable: 'YES', column_default: null },
        { column_name: 'tokensCacheados', is_nullable: 'NO', column_default: '0' }
      ]);
    });

    it('has a working down (rows without a cost become 0), and up restores the exact schema the entities describe', async () => {
      const runner = AppDataSource.createQueryRunner();
      const ids: { userId?: string; sessionId?: string } = {};
      try {
        [{ id: ids.userId }] = await AppDataSource.query(
          `INSERT INTO usuarios (id, nombre, email, "passwordHash") VALUES (gen_random_uuid(), 'Cost', 'cost-mig@test.local', 'x') RETURNING id`
        );
        [{ id: ids.sessionId }] = await AppDataSource.query(
          `INSERT INTO sesiones (id, "usuarioId") VALUES (gen_random_uuid(), $1) RETURNING id`,
          [ids.userId]
        );
        await AppDataSource.query(
          `INSERT INTO costes_por_proveedor (id, "sesionId", proveedor, "costeTotalUSD", "tokensEntrada", "tokensSalida", modelo)
           VALUES (gen_random_uuid(), $1, 'openai', NULL, 10, 5, 'some-unpriced-model')`,
          [ids.sessionId]
        );

        await new AddCostAccountingColumns1796849448363().down(runner);
        expect(await costColumns()).toEqual([{ column_name: 'costeTotalUSD', is_nullable: 'NO', column_default: null }]);
        const [afterDown] = await AppDataSource.query('SELECT "costeTotalUSD" FROM costes_por_proveedor WHERE "sesionId" = $1', [ids.sessionId]);
        expect(Number(afterDown.costeTotalUSD)).toBe(0);

        await new AddCostAccountingColumns1796849448363().up(runner);
        expect(await costColumns()).toHaveLength(3);
        expect((await AppDataSource.driver.createSchemaBuilder().log()).upQueries).toHaveLength(0);

        // Running up again is harmless.
        await new AddCostAccountingColumns1796849448363().up(runner);
        expect(await costColumns()).toHaveLength(3);
      } finally {
        await AppDataSource.query('DELETE FROM costes_por_proveedor WHERE "sesionId" = $1', [ids.sessionId ?? null]);
        await AppDataSource.query('DELETE FROM sesiones WHERE id = $1', [ids.sessionId ?? null]);
        await AppDataSource.query('DELETE FROM usuarios WHERE id = $1', [ids.userId ?? null]);
        await runner.release();
      }
    });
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

  describe('a database that already has the schema (production)', () => {
    it('keeps the data, records the baseline, and only adds what is missing', async () => {
      await AppDataSource.query(
        `INSERT INTO usuarios (id, nombre, email, "passwordHash") VALUES (gen_random_uuid(), 'Existing', 'existing@test.local', 'x')`
      );
      // Production today: tables built by synchronize, no migration history, no knowledge_chunks.
      await AppDataSource.query('DELETE FROM migraciones_typeorm');
      await AppDataSource.query('DROP TABLE knowledge_chunks');

      const applied = await AppDataSource.runMigrations({ transaction: 'all' });

      expect(applied.map(migration => migration.name)).toEqual(['Baseline1796688000000', 'AddKnowledgeChunks1796688000001', 'AddCrisisSafetyColumns1796841064880', 'AddCostAccountingColumns1796849448363']);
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
