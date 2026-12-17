jest.mock('@sentry/node', () => ({ captureMessage: jest.fn() }));

import * as Sentry from '@sentry/node';
import logger from '@/utils/logger';
import {
  BudgetService,
  DEFAULT_DEGRADED_MAX_COMPLETION_TOKENS,
  DEFAULT_MONTHLY_BUDGET_USD,
  degradedOptions,
  getDegradedInstruction,
  parseDegradedCap,
  parseMonthlyBudget
} from '@/services/cost/BudgetService';
import type { UsageEvent } from '@/services/ProviderRouter';

const event = (cost: number | null, purpose: UsageEvent['purpose'] = 'chat'): UsageEvent => ({
  purpose,
  provider: 'openai',
  model: 'gpt-6-luna',
  usage: { input: 1, output: 1, cached: 0 },
  cost,
  source: 'provider'
});

describe('AI_MONTHLY_BUDGET_USD', () => {
  it('defaults to 50 USD', () => {
    expect(DEFAULT_MONTHLY_BUDGET_USD).toBe(50);
    expect(parseMonthlyBudget({})).toBe(50);
  });

  it('accepts a positive number', () => {
    expect(parseMonthlyBudget({ AI_MONTHLY_BUDGET_USD: '120.5' })).toBe(120.5);
    expect(parseMonthlyBudget({ AI_MONTHLY_BUDGET_USD: ' 10 ' })).toBe(10);
  });

  it.each([['0'], ['-5'], ['abc'], [''], ['Infinity'], ['NaN']])('keeps the default for %p: a typo never removes the cap', value => {
    expect(parseMonthlyBudget({ AI_MONTHLY_BUDGET_USD: value })).toBe(50);
  });
});

describe('saving mode settings', () => {
  it('turns reasoning off and caps the answer', () => {
    expect(degradedOptions()).toEqual({ reasoningEffort: 'none', maxCompletionTokens: DEFAULT_DEGRADED_MAX_COMPLETION_TOKENS });
    expect(degradedOptions(500)).toEqual({ reasoningEffort: 'none', maxCompletionTokens: 500 });
  });

  it('reads the cap from AI_DEGRADED_MAX_COMPLETION_TOKENS and ignores values that are not sensible', () => {
    expect(parseDegradedCap({ AI_DEGRADED_MAX_COMPLETION_TOKENS: '600' })).toBe(600);
    for (const bad of ['10', '-1', 'abc', '', '1.5']) {
      expect(parseDegradedCap({ AI_DEGRADED_MAX_COMPLETION_TOKENS: bad })).toBe(DEFAULT_DEGRADED_MAX_COMPLETION_TOKENS);
    }
  });

  it('has the short-answer instruction in both languages, and it keeps the private state marker', () => {
    for (const language of ['es', 'en'] as const) {
      const text = getDegradedInstruction(language);
      expect(text.length).toBeGreaterThan(20);
      expect(text).toContain('GROW_STATE');
    }
    expect(getDegradedInstruction('es')).not.toBe(getDegradedInstruction('en'));
  });
});

describe('BudgetService', () => {
  let now = new Date('2026-12-10T10:00:00Z');
  let stored = 0;
  const reads: Date[] = [];
  const make = (budgetUsd = 100, refreshMs = 60_000) =>
    new BudgetService({
      budgetUsd,
      refreshMs,
      now: () => now,
      readMonthSpend: async monthStart => {
        reads.push(monthStart);
        return stored;
      }
    });
  let warn: jest.SpyInstance;
  const capture = Sentry.captureMessage as unknown as jest.Mock;

  beforeEach(() => {
    now = new Date('2026-12-10T10:00:00Z');
    stored = 0;
    reads.length = 0;
    warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
    capture.mockReset();
  });
  afterEach(() => warn.mockRestore());

  it('is ok below 80 % and says nothing', async () => {
    stored = 79.99;
    const status = await make().status();
    expect(status).toMatchObject({ state: 'ok', spentUsd: 79.99, budgetUsd: 100 });
    expect(warn).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });

  it('warns at 80 % (log and Sentry) once per month, without cutting anything', async () => {
    stored = 80;
    const budget = make();
    expect((await budget.status()).state).toBe('warning');
    expect((await budget.status()).state).toBe('warning');

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('ai_budget_warning', { state: 'warning', spentUsd: 80, budgetUsd: 100, percent: 80 });
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith('ai_budget_warning', expect.objectContaining({ level: 'warning', tags: { budget_state: 'warning' } }));
  });

  it('is exceeded at 100 % and announces it once, separately from the warning', async () => {
    stored = 80;
    const budget = make();
    await budget.status();
    stored = 100;
    now = new Date('2026-12-10T10:05:00Z');
    const status = await budget.status();
    await budget.status();

    expect(status).toMatchObject({ state: 'exceeded', ratio: 1 });
    expect(capture.mock.calls.map(call => call[0])).toEqual(['ai_budget_warning', 'ai_budget_exceeded']);
  });

  it('counts what was reported since the last read, and the safety classifier\'s calls', async () => {
    stored = 70;
    const budget = make();
    await budget.status();

    budget.record(event(9));
    budget.record(event(1.5, 'classifier'));
    budget.record(event(null)); // unknown price: nothing to add

    const status = await budget.status();
    expect(status.spentUsd).toBe(80.5);
    expect(status.state).toBe('warning');
  });

  it('re-reads the stored figure after the refresh interval and does not double count', async () => {
    stored = 10;
    const budget = make(100, 60_000);
    await budget.status();
    budget.record(event(5));
    expect((await budget.status()).spentUsd).toBe(15); // within the interval: no new read
    expect(reads).toHaveLength(1);

    stored = 15; // the database now includes that call
    now = new Date('2026-12-10T10:02:00Z');
    expect((await budget.status()).spentUsd).toBe(15);
    expect(reads).toHaveLength(2);
  });

  it('does not double count the safety classifier once its calls are stored, and keeps them across a read', async () => {
    stored = 10;
    const budget = make(100, 60_000);
    await budget.status();
    budget.record(event(2, 'classifier'));
    expect((await budget.status()).spentUsd).toBe(12);

    stored = 12; // persisted as a cost row, so the next read includes it
    now = new Date('2026-12-10T10:02:00Z');
    expect((await budget.status()).spentUsd).toBe(12);
  });

  it('reads from the first day of the month (UTC) and starts again in a new month', async () => {
    stored = 100;
    const budget = make();
    expect((await budget.status()).state).toBe('exceeded');
    expect(reads[0].toISOString()).toBe('2026-12-01T00:00:00.000Z');

    now = new Date('2027-01-01T00:00:01Z');
    stored = 0;
    expect((await budget.status()).state).toBe('ok');
    expect(reads[1].toISOString()).toBe('2027-01-01T00:00:00.000Z');

    stored = 100;
    now = new Date('2027-01-02T00:00:00Z');
    await budget.status();
    expect(capture.mock.calls.filter(call => call[0] === 'ai_budget_exceeded')).toHaveLength(2); // once in each month
  });

  it('keeps the last known figure when reading fails, and never throws', async () => {
    stored = 90;
    let fail = false;
    const budget = new BudgetService({
      budgetUsd: 100,
      refreshMs: 1,
      now: () => now,
      readMonthSpend: async () => {
        if (fail) throw Object.assign(new Error('db down: secret details'), { name: 'QueryFailedError' });
        return stored;
      }
    });
    expect((await budget.status()).spentUsd).toBe(90);

    fail = true;
    now = new Date(now.getTime() + 5000);
    const status = await budget.status();

    expect(status.spentUsd).toBe(90);
    expect(warn).toHaveBeenCalledWith('ai_budget_read_failed', { error: 'QueryFailedError' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret details');
  });

  it('sends nothing user-related to Sentry', async () => {
    stored = 100;
    await make().status();
    const payload = JSON.stringify(capture.mock.calls);
    expect(payload).not.toMatch(/user|email|session|message/i);
  });
});
