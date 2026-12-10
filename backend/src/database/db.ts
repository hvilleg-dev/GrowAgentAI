import path from 'path';
import { DataSource } from 'typeorm';
import {
  Usuario,
  Sesion,
  Mensaje,
  Incrustacion,
  AlertaCrisis,
  CostePorProveedor,
  ConfiguracionSistema,
  Goal,
  Commitment,
  CommitmentEvent,
  GoalMilestone,
  CheckIn,
  SessionInsight,
  ProgressSnapshot,
  AnalyticsEvent
} from './entities';

const isDev = process.env.NODE_ENV === 'development';

// Under ts-node (production today, tests) the sources are .ts; compiled, they are .js.
// `dist/` also holds .d.ts files, so the extension must be matched exactly.
const migrationsGlob = path.join(__dirname, 'migrations', __filename.endsWith('.ts') ? '*.ts' : '*.js');

export const AppDataSource = new DataSource({
  type: 'postgres',
  url: process.env.DATABASE_URL,
  entities: [
    Usuario,
    Sesion,
    Mensaje,
    Incrustacion,
    AlertaCrisis,
    CostePorProveedor,
    ConfiguracionSistema,
    Goal,
    Commitment,
    CommitmentEvent,
    GoalMilestone,
    CheckIn,
    SessionInsight,
    ProgressSnapshot,
    AnalyticsEvent
  ],
  migrations: [migrationsGlob],
  migrationsTableName: 'migraciones_typeorm',
  // The schema changes ONLY through migrations (src/database/migrations). `synchronize` can
  // drop columns and rewrite types on its own; it must never run against real data.
  synchronize: false,
  logging: isDev ? ['query', 'error'] : ['error'],
  logger: 'simple-console',
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
  poolSize: 10,
  maxQueryExecutionTime: 30000
});

/**
 * Connects and applies pending migrations (all of them in one transaction: either every
 * pending migration is applied or none). Set DB_RUN_MIGRATIONS=false to connect without
 * migrating, e.g. when migrations are run as a separate step (`npm run migrate`).
 */
export async function initializeDatabase(): Promise<void> {
  try {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
      console.log('✅ Database initialized');

      if (process.env.DB_RUN_MIGRATIONS !== 'false') {
        const applied = await AppDataSource.runMigrations({ transaction: 'all' });
        if (applied.length > 0) {
          console.log(`✅ Applied ${applied.length} migration(s): ${applied.map(m => m.name).join(', ')}`);
        } else {
          console.log('✅ Database schema is up to date');
        }
      }
    }
  } catch (error) {
    console.error('❌ Database initialization failed:', error);
    throw error;
  }
}

export async function closeDatabase(): Promise<void> {
  if (AppDataSource.isInitialized) {
    await AppDataSource.destroy();
    console.log('✅ Database connection closed');
  }
}
