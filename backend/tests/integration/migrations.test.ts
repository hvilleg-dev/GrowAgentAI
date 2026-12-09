import { Client } from 'pg';
import { AppDataSource, initializeDatabase, closeDatabase } from '@/database/db';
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

// Progress Engine (F3.1)
const PROGRESS_TABLES = [
  'commitments',
  'commitment_events',
  'goal_milestones',
  'check_ins',
  'session_insights',
  'progress_snapshots',
  'analytics_events'
];

const ALL_MIGRATIONS = [
  'Baseline1796688000000',
  'AddKnowledgeChunks1796688000001',
  'AddCommitments1796848933821',
  'AddMilestonesAndCheckIns1796848935508',
  'AddInsightsSnapshotsAndAnalytics1796848937218'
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
    for (const table of [...ENTITY_TABLES, ...PROGRESS_TABLES, 'knowledge_chunks', 'migraciones_typeorm']) {
      expect({ table, exists: await tableExists(table) }).toEqual({ table, exists: true });
    }
    expect(await appliedMigrations()).toEqual(ALL_MIGRATIONS);
  });

  it('matches the entities exactly: an entity changed without a migration fails here', async () => {
    const pending = (await AppDataSource.driver.createSchemaBuilder().log()).upQueries.map(q => q.query);
    // If this fails, write a migration for the entity change (do NOT turn synchronize on).
    expect(pending).toEqual([]);
  });

  it('is idempotent: running the migrations again changes nothing', async () => {
    expect(await AppDataSource.runMigrations()).toEqual([]);
  });

  describe('Progress Engine migrations (F3.1)', () => {
    it('every one can be reverted, which removes exactly what it created, and re-applied with no drift', async () => {
      for (let i = 0; i < 3; i += 1) {
        await AppDataSource.undoLastMigration({ transaction: 'all' });
      }
      expect(await appliedMigrations()).toEqual(ALL_MIGRATIONS.slice(0, 2));
      for (const table of PROGRESS_TABLES) {
        expect({ table, exists: await tableExists(table) }).toEqual({ table, exists: false });
      }
      // The guard function and the trigger are gone too (a re-run would otherwise fail on "already exists").
      expect((await AppDataSource.query("SELECT COUNT(*)::int AS n FROM pg_proc WHERE proname = 'commitment_events_guard'"))[0].n).toBe(0);
      // The schema from before the Progress Engine is intact.
      for (const table of [...ENTITY_TABLES, 'knowledge_chunks']) {
        expect({ table, exists: await tableExists(table) }).toEqual({ table, exists: true });
      }

      const reapplied = await AppDataSource.runMigrations({ transaction: 'all' });
      expect(reapplied.map(migration => migration.name)).toEqual(ALL_MIGRATIONS.slice(2));
      expect((await AppDataSource.driver.createSchemaBuilder().log()).upQueries).toHaveLength(0);
    });

    it('has the lookup indexes for the foreign keys and for (user, status) and (user, due date)', async () => {
      const rows: Array<{ indexname: string }> = await AppDataSource.query(
        "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = ANY($1)",
        [PROGRESS_TABLES]
      );
      const names = rows.map(row => row.indexname);
      expect(names).toEqual(
        expect.arrayContaining([
          'IDX_commitments_usuario_status',
          'IDX_commitments_usuario_due',
          'IDX_commitments_goal',
          'IDX_commitments_sesion',
          'IDX_commitment_events_commitment_occurred',
          'IDX_goal_milestones_goal_order',
          'IDX_check_ins_usuario_recorded',
          'IDX_check_ins_goal_dimension_recorded',
          'IDX_session_insights_sesion_status',
          'IDX_session_insights_goal',
          'IDX_progress_snapshots_goal_at',
          'IDX_analytics_events_usuario_at',
          'IDX_analytics_events_name_at'
        ])
      );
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
      // Production today: tables built by synchronize, no migration history, no knowledge_chunks and
      // none of the Progress Engine tables.
      for (let i = 0; i < 3; i += 1) {
        await AppDataSource.undoLastMigration({ transaction: 'all' });
      }
      await AppDataSource.query('DELETE FROM migraciones_typeorm');
      await AppDataSource.query('DROP TABLE knowledge_chunks');

      const applied = await AppDataSource.runMigrations({ transaction: 'all' });

      expect(applied.map(migration => migration.name)).toEqual(ALL_MIGRATIONS);
      expect((await AppDataSource.query('SELECT COUNT(*)::int AS n FROM usuarios'))[0].n).toBe(1);
      expect(await tableExists('knowledge_chunks')).toBe(true);
      for (const table of PROGRESS_TABLES) {
        expect({ table, exists: await tableExists(table) }).toEqual({ table, exists: true });
        expect((await AppDataSource.query(`SELECT COUNT(*)::int AS n FROM "${table}"`))[0].n).toBe(0);
      }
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
