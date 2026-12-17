import { AppDataSource } from '@/database/db';
import { persistClassifierUsage } from '@/services/cost/persistClassifierUsage';
import type { UsageEvent } from '@/services/ProviderRouter';
import logger from '@/utils/logger';
import { buildTestApp, closeTestApp, resetDatabase } from '../helpers/testApp';

/**
 * The safety classifier runs on every message. Its cost is stored as a cost row with no session, so the monthly budget
 * still counts it after a restart. Everything here talks to the real database; nothing is mocked.
 */
const event = (overrides: Partial<UsageEvent> = {}): UsageEvent => ({
  purpose: 'classifier',
  provider: 'openai',
  model: 'gpt-6-luna',
  usage: { input: 1200, output: 40, cached: 0 },
  cost: 0.00014,
  source: 'provider',
  ...overrides
});
const rows = (): Promise<Array<Record<string, unknown>>> =>
  AppDataSource.query('SELECT "sesionId", proveedor, modelo, "costeTotalUSD", "tokensEntrada", "tokensSalida", "tokensCacheados" FROM costes_por_proveedor');

describe('persistClassifierUsage', () => {
  beforeAll(async () => {
    await buildTestApp();
  });
  afterAll(async () => {
    await closeTestApp();
  });
  beforeEach(async () => {
    await resetDatabase();
  });

  it('stores one row with tokens, model and cost, and no session', async () => {
    await persistClassifierUsage(event());
    const stored = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ sesionId: null, proveedor: 'openai', modelo: 'gpt-6-luna', tokensEntrada: 1200, tokensSalida: 40, tokensCacheados: 0 });
    expect(Number(stored[0].costeTotalUSD)).toBeCloseTo(0.00014, 6);
  });

  it('ignores chat events: ChatController already stores those, with their session', async () => {
    await persistClassifierUsage(event({ purpose: 'chat' }));
    expect(await rows()).toHaveLength(0);
  });

  it('keeps a call whose model has no listed price, with a null cost', async () => {
    await persistClassifierUsage(event({ cost: null }));
    const stored = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0].costeTotalUSD).toBeNull();
  });

  it('a failed insert is logged and never thrown', async () => {
    const error = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    await expect(persistClassifierUsage(event({ usage: { input: Number.NaN, output: 1, cached: 0 } }))).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith('cost_record_failed', expect.objectContaining({ purpose: 'classifier' }));
    error.mockRestore();
  });
});
