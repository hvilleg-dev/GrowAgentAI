import * as Sentry from '@sentry/node';
import { AppDataSource } from '@/database/db';
import logger from '@/utils/logger';
import { readJson, resolveConfigDir } from '@/services/crisis/safetyConfig';
import type { CompletionOptions } from '@/types/providers';
import type { UsageEvent } from '@/services/ProviderRouter';

export const DEFAULT_MONTHLY_BUDGET_USD = 50;
export const DEFAULT_WARNING_RATIO = 0.8;
/** Answer cap (tokens, reasoning included) while the monthly budget is used up. */
export const DEFAULT_DEGRADED_MAX_COMPLETION_TOKENS = 800;
const DEFAULT_REFRESH_MS = 60_000;

export type BudgetState = 'ok' | 'warning' | 'exceeded';

export interface BudgetStatus {
  state: BudgetState;
  spentUsd: number;
  budgetUsd: number;
  /** spent / budget */
  ratio: number;
}

/** AI_MONTHLY_BUDGET_USD: a positive number. Missing or invalid keeps the default (a typo never removes the cap). */
export function parseMonthlyBudget(env: Record<string, string | undefined> = process.env): number {
  const raw = env.AI_MONTHLY_BUDGET_USD?.trim();
  const value = raw ? Number(raw) : NaN;
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_MONTHLY_BUDGET_USD;
}

/** AI_DEGRADED_MAX_COMPLETION_TOKENS: whole number of tokens, 50 or more. */
export function parseDegradedCap(env: Record<string, string | undefined> = process.env): number {
  const raw = env.AI_DEGRADED_MAX_COMPLETION_TOKENS?.trim();
  return raw && /^\d+$/.test(raw) && Number(raw) >= 50 ? Number(raw) : DEFAULT_DEGRADED_MAX_COMPLETION_TOKENS;
}

/** The generation settings applied to chat answers while the budget is used up ("saving mode"). */
export function degradedOptions(cap: number = DEFAULT_DEGRADED_MAX_COMPLETION_TOKENS): CompletionOptions {
  return { reasoningEffort: 'none', maxCompletionTokens: cap };
}

/** The short-answer instruction added to the coach's context in saving mode, in the user's language. */
export function getDegradedInstruction(language: 'es' | 'en'): string {
  degradedTexts ??= readJson<{ degradedInstruction: { es: string; en: string } }>(
    resolveConfigDir('llm_budget_messages.json'),
    'llm_budget_messages.json'
  ).degradedInstruction;
  return degradedTexts[language];
}

let degradedTexts: { es: string; en: string } | undefined;

export interface BudgetServiceOptions {
  budgetUsd?: number;
  warningRatio?: number;
  /** Month-to-date spend of the chat as stored in `costes_por_proveedor`. */
  readMonthSpend?: (monthStart: Date) => Promise<number>;
  now?: () => Date;
  refreshMs?: number;
}

/**
 * Monthly AI budget. It never stops the service: at 80 % it warns (log + Sentry); at 100 % it asks the chat for
 * "saving mode" (no reasoning, short answers) and warns once. Safety replies and the safety classifier are not
 * subject to it. Spend = stored chat costs (refreshed from the database) + what was reported since, plus the
 * safety classifier's calls (kept in memory: they are not tied to a session row).
 */
export class BudgetService {
  private readonly budgetUsd: number;
  private readonly warningRatio: number;
  private readonly readMonthSpend: (monthStart: Date) => Promise<number>;
  private readonly now: () => Date;
  private readonly refreshMs: number;

  private monthKey = '';
  private storedSpend = 0;
  private reportedSinceRefresh = 0;
  private classifierSpend = 0;
  private refreshedAt = 0;
  private announced = new Set<string>();

  constructor(options: BudgetServiceOptions = {}) {
    this.budgetUsd = options.budgetUsd ?? parseMonthlyBudget();
    this.warningRatio = options.warningRatio ?? DEFAULT_WARNING_RATIO;
    this.readMonthSpend = options.readMonthSpend ?? readStoredMonthSpend;
    this.now = options.now ?? (() => new Date());
    this.refreshMs = options.refreshMs ?? DEFAULT_REFRESH_MS;
  }

  /** Feed for `ProviderRouter.onUsage`: costs of calls made since the last refresh from the database. */
  record(event: UsageEvent): void {
    if (event.cost === null) return; // unknown price: tokens are logged, there is nothing to add up
    this.rollMonthIfNeeded();
    if (event.purpose === 'classifier') this.classifierSpend += event.cost;
    else this.reportedSinceRefresh += event.cost;
  }

  async status(): Promise<BudgetStatus> {
    this.rollMonthIfNeeded();
    const now = this.now().getTime();
    if (now - this.refreshedAt >= this.refreshMs) {
      try {
        this.storedSpend = await this.readMonthSpend(monthStartUtc(this.now()));
        this.reportedSinceRefresh = 0;
        this.refreshedAt = now;
      } catch (error) {
        // Keep the last known figure; a failing read must not affect the chat.
        logger.warn('ai_budget_read_failed', { error: (error as Error)?.name });
        this.refreshedAt = now;
      }
    }

    const spentUsd = this.storedSpend + this.reportedSinceRefresh + this.classifierSpend;
    const ratio = spentUsd / this.budgetUsd;
    const state: BudgetState = ratio >= 1 ? 'exceeded' : ratio >= this.warningRatio ? 'warning' : 'ok';
    if (state !== 'ok') this.announce(state, spentUsd, ratio);
    return { state, spentUsd: round6(spentUsd), budgetUsd: this.budgetUsd, ratio: round6(ratio) };
  }

  /** One warning per month and level (log + Sentry), without any user data. */
  private announce(state: Exclude<BudgetState, 'ok'>, spentUsd: number, ratio: number): void {
    const key = `${this.monthKey}:${state}`;
    if (this.announced.has(key)) return;
    this.announced.add(key);
    const detail = { state, spentUsd: round6(spentUsd), budgetUsd: this.budgetUsd, percent: Math.round(ratio * 100) };
    logger.warn(state === 'exceeded' ? 'ai_budget_exceeded: saving mode is on (shorter answers, no reasoning)' : 'ai_budget_warning', detail);
    Sentry.captureMessage(state === 'exceeded' ? 'ai_budget_exceeded' : 'ai_budget_warning', {
      level: 'warning',
      tags: { budget_state: state },
      extra: detail
    });
  }

  private rollMonthIfNeeded(): void {
    const key = monthStartUtc(this.now()).toISOString().slice(0, 7);
    if (key === this.monthKey) return;
    this.monthKey = key;
    this.storedSpend = 0;
    this.reportedSinceRefresh = 0;
    this.classifierSpend = 0;
    this.refreshedAt = 0;
  }
}

function monthStartUtc(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

const round6 = (value: number): number => Math.round(value * 1_000_000) / 1_000_000;

async function readStoredMonthSpend(monthStart: Date): Promise<number> {
  const rows: Array<{ total: string | null }> = await AppDataSource.query(
    'SELECT COALESCE(SUM("costeTotalUSD"), 0) AS total FROM costes_por_proveedor WHERE "criadoEn" >= $1',
    [monthStart]
  );
  return Number(rows[0]?.total ?? 0);
}
