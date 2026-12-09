import { readJson, resolveConfigDir } from '@/services/crisis/safetyConfig';
import type { TokenUsage } from '@/types/providers';

export type { TokenUsage };

export interface ModelPrice {
  /** USD per million input tokens. */
  input: number;
  /** USD per million cached input tokens. Missing: cached tokens are billed as normal input. */
  cachedInput?: number;
  /** USD per million output tokens. */
  output: number;
  source: string;
  verifiedAt: string;
}

export interface PricingTable {
  version: number;
  currency: 'USD';
  unit: 'per_million_tokens';
  updatedAt: string;
  models: Record<string, ModelPrice>;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** OpenAI-style dated snapshots of a model: `<model>-2026-11-01`. */
const SNAPSHOT_SUFFIX = /^-\d{4}-\d{2}-\d{2}$/;

function fail(message: string): never {
  throw new Error(`Invalid pricing configuration: ${message}`);
}

export function validatePricing(table: PricingTable): void {
  if (!table || typeof table.version !== 'number') fail('version is missing');
  if (table.currency !== 'USD' || table.unit !== 'per_million_tokens') fail('only USD per million tokens is supported');
  if (!ISO_DATE.test(String(table.updatedAt))) fail('updatedAt must be a YYYY-MM-DD date');
  if (!table.models || typeof table.models !== 'object') fail('models is missing');
  for (const [model, price] of Object.entries(table.models)) {
    const numbers = [price.input, price.output, ...(price.cachedInput === undefined ? [] : [price.cachedInput])];
    if (numbers.some(n => typeof n !== 'number' || !Number.isFinite(n) || n < 0)) fail(`${model} needs non-negative numeric prices`);
    if (!price.source || !ISO_DATE.test(String(price.verifiedAt))) fail(`${model} needs a source and a verifiedAt date`);
  }
}

let cached: PricingTable | null = null;

/** Reads, validates and caches `backend/config/llm_pricing.json`. */
export function loadPricing(): PricingTable {
  if (cached) return cached;
  const dir = resolveConfigDir('llm_pricing.json');
  const table = readJson<PricingTable>(dir, 'llm_pricing.json');
  validatePricing(table);
  cached = table;
  return table;
}

export function resetPricingCache(): void {
  cached = null;
}

/** The price entry for a model name: exact match, or a dated snapshot of a listed model. Never a guess. */
export function findPrice(model: string, table: PricingTable = loadPricing()): ModelPrice | null {
  if (!model) return null;
  if (Object.prototype.hasOwnProperty.call(table.models, model)) return table.models[model];
  for (const [name, price] of Object.entries(table.models)) {
    if (model.startsWith(name) && SNAPSHOT_SUFFIX.test(model.slice(name.length))) return price;
  }
  return null;
}

/**
 * Cost in USD of a call (rounded to the 6 decimals the database keeps), or null when the model has no
 * listed price. Cached input tokens are billed at the cached rate, the rest of the input at the input rate.
 */
export function computeCost(model: string, usage: TokenUsage, table: PricingTable = loadPricing()): number | null {
  const price = findPrice(model, table);
  if (!price) return null;
  const cachedTokens = Math.min(Math.max(usage.cached, 0), usage.input);
  const freshInput = usage.input - cachedTokens;
  const perToken = (perMillion: number) => perMillion / 1_000_000;
  const cost =
    freshInput * perToken(price.input) +
    cachedTokens * perToken(price.cachedInput ?? price.input) +
    usage.output * perToken(price.output);
  return Math.round(cost * 1_000_000) / 1_000_000;
}
