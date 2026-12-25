import { Client } from 'pg';
import { AppDataSource, initializeDatabase, closeDatabase } from '@/database/db';
import { AddConsumedTwoFactorTokens1796840534163 } from '@/database/migrations/1796840534163-AddConsumedTwoFactorTokens';
import { AddCrisisSafetyColumns1796841064880 } from '@/database/migrations/1796841064880-AddCrisisSafetyColumns';
import { AddKnowledgeChunkContentHash1796842809967 } from '@/database/migrations/1796842809967-AddKnowledgeChunkContentHash';
import { AddCostAccountingColumns1796849448363 } from '@/database/migrations/1796849448363-AddCostAccountingColumns';
import { DetachCostsFromDeletedSessions1796853000000 } from '@/database/migrations/1796853000000-DetachCostsFromDeletedSessions';
import { AddRagTraceToMessages1796855000000 } from '@/database/migrations/1796855000000-AddRagTraceToMessages';
import { AddParentalConsentToUsers1796857000000 } from '@/database/migrations/1796857000000-AddParentalConsentToUsers';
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

// The Progress Engine migrations are the last three, in this order.
const PROGRESS_MIGRATIONS = [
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

/** Migrations whose timestamp is later than the Progress Engine ones: they are applied after them. */
const AFTER_PROGRESS = [
  'AddCostAccountingColumns1796849448363',
  'DetachCostsFromDeletedSessions1796853000000',
  'AddRagTraceToMessages1796855000000',
  'AddParentalConsentToUsers1796857000000',
  'AddSessionMemory1796860000000'
];
/** How many migrations have to be reverted to take the schema back to the state before the Progress Engine. */
const REVERT_TO_BEFORE_PROGRESS = PROGRESS_MIGRATIONS.length + AFTER_PROGRESS.length;

const MIGRATION_NAMES = [
  'Baseline1796688000000',
  'AddKnowledgeChunks1796688000001',
  'AddConsumedTwoFactorTokens1796840534163',
  'AddCrisisSafetyColumns1796841064880',
  'AddKnowledgeChunkContentHash1796842809967',
  ...PROGRESS_MIGRATIONS,
  ...AFTER_PROGRESS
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
    for (const table of [...ENTITY_TABLES, ...PROGRESS_TABLES, 'knowledge_chunks', 'consumed_two_factor_tokens', 'migraciones_typeorm']) {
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

  describe('DetachCostsFromDeletedSessions (cost rows survive the deletion of their session)', () => {
    const costLink = async () =>
      (
        await AppDataSource.query(
          `SELECT a.attnotnull AS "notNull", c.confdeltype AS "onDelete"
           FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
           WHERE c.contype = 'f' AND c.conrelid = 'costes_por_proveedor'::regclass AND c.confrelid = 'sesiones'::regclass`
        )
      )[0];

    it('lets sesionId be empty and sets the foreign key to ON DELETE SET NULL', async () => {
      expect(await costLink()).toEqual({ notNull: false, onDelete: 'n' });
    });

    it('has a working down (it restores NOT NULL and drops the orphan cost rows), and up restores the exact schema the entities describe', async () => {
      const runner = AppDataSource.createQueryRunner();
      const ids: { userId?: string; sessionId?: string } = {};
      try {
        [{ id: ids.userId }] = await AppDataSource.query(
          `INSERT INTO usuarios (id, nombre, email, "passwordHash") VALUES (gen_random_uuid(), 'Detach', 'detach-mig@test.local', 'x') RETURNING id`
        );
        [{ id: ids.sessionId }] = await AppDataSource.query(
          `INSERT INTO sesiones (id, "usuarioId") VALUES (gen_random_uuid(), $1) RETURNING id`,
          [ids.userId]
        );
        const insertCost = (sesionId: string | null) =>
          AppDataSource.query(
            `INSERT INTO costes_por_proveedor (id, "sesionId", proveedor, "costeTotalUSD", "tokensEntrada", "tokensSalida")
             VALUES (gen_random_uuid(), $1, 'openai', 0.1, 10, 5)`,
            [sesionId]
          );
        await insertCost(ids.sessionId as string);
        await insertCost(null); // the cost of a session that was deleted

        await new DetachCostsFromDeletedSessions1796853000000().down(runner);
        expect(await costLink()).toEqual({ notNull: true, onDelete: 'a' });
        expect((await AppDataSource.query('SELECT COUNT(*)::int AS n FROM costes_por_proveedor'))[0].n).toBe(1);

        await new DetachCostsFromDeletedSessions1796853000000().up(runner);
        expect(await costLink()).toEqual({ notNull: false, onDelete: 'n' });
        expect((await AppDataSource.driver.createSchemaBuilder().log()).upQueries).toHaveLength(0);
      } finally {
        await AppDataSource.query('DELETE FROM costes_por_proveedor WHERE "sesionId" = $1 OR "sesionId" IS NULL', [ids.sessionId ?? null]);
        await AppDataSource.query('DELETE FROM sesiones WHERE id = $1', [ids.sessionId ?? null]);
        await AppDataSource.query('DELETE FROM usuarios WHERE id = $1', [ids.userId ?? null]);
        await runner.release();
      }
    });
  });

  describe('AddRagTraceToMessages (which corpus fragments the coach was shown)', () => {
    const traceColumn = async () =>
      AppDataSource.query(
        `SELECT data_type, is_nullable FROM information_schema.columns WHERE table_name = 'mensajes' AND column_name = 'ragChunks'`
      );

    it('adds mensajes.ragChunks as a nullable jsonb column', async () => {
      expect(await traceColumn()).toEqual([{ data_type: 'jsonb', is_nullable: 'YES' }]);
    });

    it('has a working down, and up restores the exact schema the entities describe', async () => {
      const runner = AppDataSource.createQueryRunner();
      try {
        await new AddRagTraceToMessages1796855000000().down(runner);
        expect(await traceColumn()).toEqual([]);

        await new AddRagTraceToMessages1796855000000().up(runner);
        expect(await traceColumn()).toHaveLength(1);
        expect((await AppDataSource.driver.createSchemaBuilder().log()).upQueries).toHaveLength(0);

        // Running up again is harmless.
        await new AddRagTraceToMessages1796855000000().up(runner);
        expect(await traceColumn()).toHaveLength(1);
      } finally {
        await runner.release();
      }
    });
  });

  describe('AddParentalConsentToUsers (when a 16 or 17 year old stated their parents authorize the use)', () => {
    const consentColumn = async () =>
      AppDataSource.query(
        `SELECT data_type, is_nullable FROM information_schema.columns WHERE table_name = 'usuarios' AND column_name = 'consentimientoParentalEn'`
      );

    it('adds usuarios.consentimientoParentalEn as a nullable timestamp', async () => {
      expect(await consentColumn()).toEqual([{ data_type: 'timestamp without time zone', is_nullable: 'YES' }]);
    });

    it('has a working down, and up restores the exact schema the entities describe', async () => {
      const runner = AppDataSource.createQueryRunner();
      try {
        await new AddParentalConsentToUsers1796857000000().down(runner);
        expect(await consentColumn()).toEqual([]);

        await new AddParentalConsentToUsers1796857000000().up(runner);
        expect(await consentColumn()).toHaveLength(1);
        expect((await AppDataSource.driver.createSchemaBuilder().log()).upQueries).toHaveLength(0);

        await new AddParentalConsentToUsers1796857000000().up(runner); // running it again is harmless
        expect(await consentColumn()).toHaveLength(1);
      } finally {
        await runner.release();
      }
    });
  });

  describe('Progress Engine migrations (F3.1)', () => {
    it('every one can be reverted, which removes exactly what it created, and re-applied with no drift', async () => {
      for (let i = 0; i < REVERT_TO_BEFORE_PROGRESS; i += 1) {
        await AppDataSource.undoLastMigration({ transaction: 'all' });
      }
      expect(await appliedMigrations()).toEqual(MIGRATION_NAMES.slice(0, -REVERT_TO_BEFORE_PROGRESS));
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
      expect(reapplied.map(migration => migration.name)).toEqual([...PROGRESS_MIGRATIONS, ...AFTER_PROGRESS]);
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
          'INSERT INTO knowledge_chunks (archivo, seccion, contenido, tokens, vector, idioma, content_hash) VALUES ($1, $2, $3, $4, $5::vector, $6, md5($3))',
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

  describe('knowledge_chunks content_hash (F2.6)', () => {
    const migration = new AddKnowledgeChunkContentHash1796842809967();
    const insertLegacy = (archivo: string, seccion: string | null, contenido: string) =>
      AppDataSource.query(
        'INSERT INTO knowledge_chunks (archivo, seccion, contenido, tokens, idioma) VALUES ($1, $2, $3, 10, $4)',
        [archivo, seccion, contenido, 'es']
      );
    const withQueryRunner = async (body: (queryRunner: ReturnType<typeof AppDataSource.createQueryRunner>) => Promise<void>) => {
      const queryRunner = AppDataSource.createQueryRunner();
      try {
        await body(queryRunner);
      } finally {
        await queryRunner.release();
      }
    };

    it('adds a NOT NULL content_hash and the unique key to the table', async () => {
      const [column] = await AppDataSource.query(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name = 'knowledge_chunks' AND column_name = 'content_hash'"
      );
      expect(column.is_nullable).toBe('NO');
      const [constraint] = await AppDataSource.query(
        "SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'uq_knowledge_chunks_content'"
      );
      expect(constraint.def).toBe('UNIQUE (idioma, archivo, seccion, content_hash)');
    });

    it('works on an empty table: it can be reverted and applied again', async () => {
      await AppDataSource.query('TRUNCATE knowledge_chunks');
      await withQueryRunner(async queryRunner => {
        await migration.down(queryRunner);
        const columns = await AppDataSource.query("SELECT 1 FROM information_schema.columns WHERE table_name = 'knowledge_chunks' AND column_name = 'content_hash'");
        expect(columns).toHaveLength(0);

        await migration.up(queryRunner);
        await migration.up(queryRunner); // idempotent
        const restored = await AppDataSource.query("SELECT 1 FROM pg_constraint WHERE conname = 'uq_knowledge_chunks_content'");
        expect(restored).toHaveLength(1);
      });
    });

    it('works on a populated table: backfills md5, collapses exact copies and keeps everything else', async () => {
      await AppDataSource.query('TRUNCATE knowledge_chunks');
      await withQueryRunner(async queryRunner => {
        await migration.down(queryRunner); // the table as the previous release left it
        await insertLegacy('a.md', 'Uno', 'mismo texto');
        await insertLegacy('a.md', 'Uno', 'mismo texto'); // the earlier seeder run twice
        await insertLegacy('a.md', 'Uno', 'mismo texto');
        await insertLegacy('a.md', 'Dos', 'mismo texto'); // same text, other section: kept
        await insertLegacy('b.md', 'Uno', 'mismo texto'); // same text, other file: kept
        await insertLegacy('a.md', null, 'sin seccion');
        await insertLegacy('a.md', null, 'sin seccion'); // copies with no section collapse too

        await migration.up(queryRunner);
      });

      const rows = await AppDataSource.query('SELECT archivo, seccion, contenido, content_hash FROM knowledge_chunks ORDER BY archivo, seccion NULLS LAST, contenido');
      expect(rows).toHaveLength(4); // a.md/Uno, a.md/Dos, b.md/Uno and the section-less one
      expect(await AppDataSource.query('SELECT 1 FROM knowledge_chunks WHERE content_hash IS DISTINCT FROM md5(contenido)')).toHaveLength(0);
      await AppDataSource.query('TRUNCATE knowledge_chunks');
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
      // Production today: tables built by synchronize, no migration history, no knowledge_chunks and
      // none of the Progress Engine tables.
      for (let i = 0; i < REVERT_TO_BEFORE_PROGRESS; i += 1) {
        await AppDataSource.undoLastMigration({ transaction: 'all' });
      }
      await AppDataSource.query('DELETE FROM migraciones_typeorm');
      await AppDataSource.query('DROP TABLE knowledge_chunks');

      const applied = await AppDataSource.runMigrations({ transaction: 'all' });

      expect(applied.map(migration => migration.name)).toEqual(MIGRATION_NAMES);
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
