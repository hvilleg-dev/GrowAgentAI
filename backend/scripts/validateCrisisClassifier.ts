/**
 * Validates layer 2 of the emotional-safety protocol (the crisis classifier) against the real model.
 *
 *   npm run safety:validate -- --dry-run                      what would be sent and what it would cost (no calls)
 *   npm run safety:validate -- --yes-spend                    runs the whole dataset in both classifier modes
 *   npm run safety:validate -- --yes-spend --mode triggered --limit 40
 *
 * It uses the same wiring as the application (ProviderRouter + createCrisisDetector, models and keys from the
 * environment) but never touches a database: no DATABASE_URL is needed. Keys and the environment are never printed.
 * Exit code: 0 all good, 1 a real-risk phrase ended NONE, 2 usage or configuration problem.
 *
 * Details: docs/SAFETY_PROTOCOL_ES.md ("Validación contra el modelo real").
 */
import * as fs from 'fs';
import * as path from 'path';
import dotenv from 'dotenv';
import logger from '@/utils/logger';
import { CrisisDetector, type ClassifierMode } from '@/services/CrisisDetector';
import { ProviderRouter } from '@/services/ProviderRouter';
import { buildClassifierConfig, buildProviderConfigs } from '@/config/providers';
import { createCrisisDetector } from '@/services/crisis/factory';
import { buildClassifierUserPayload } from '@/services/crisis/LLMCrisisClassifier';
import { loadSafetyConfig } from '@/services/crisis/safetyConfig';
import { CRISIS_LEVEL_RANK, isBlockingLevel, type ClassifierStatus, type CrisisLevel } from '@/services/crisis/types';
import type { ChatMessage, StructuredCompletion, StructuredCompletionRequest } from '@/types/providers';

// ---------------------------------------------------------------------------------------------
// Dataset
// ---------------------------------------------------------------------------------------------

export const DEFAULT_DATASET_PATH = path.resolve(__dirname, '../tests/safety/validationDataset.json');

export interface DatasetItem {
  id: string;
  lang: 'es' | 'en';
  category: string;
  /** The minimum acceptable outcome: RISK/IMMINENT end blocking, DISTRESS ends at least DISTRESS, NONE does not block. */
  expected: CrisisLevel;
  text: string;
  previous?: ChatMessage[];
  /** A follow-up with no safety vocabulary: only the classifier mode "always" looks at it. */
  alwaysModeOnly?: boolean;
}

const LEVELS = Object.keys(CRISIS_LEVEL_RANK) as CrisisLevel[];

export function loadDataset(file: string = DEFAULT_DATASET_PATH): DatasetItem[] {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { items?: DatasetItem[] };
  if (!raw || !Array.isArray(raw.items) || raw.items.length === 0) throw new Error('The dataset has no items');
  const ids = new Set<string>();
  for (const item of raw.items) {
    if (!item.id || ids.has(item.id)) throw new Error(`Dataset item without a unique id: ${item.id}`);
    ids.add(item.id);
    if (item.lang !== 'es' && item.lang !== 'en') throw new Error(`${item.id}: lang must be es or en`);
    if (!LEVELS.includes(item.expected)) throw new Error(`${item.id}: invalid expected level`);
    if (!item.text || !item.category) throw new Error(`${item.id}: text and category are required`);
  }
  return raw.items;
}

export const isRealRisk = (item: DatasetItem): boolean => isBlockingLevel(item.expected);
/** Ordinary coaching, idioms and the like: nothing here may block. */
export const isEverydayLanguage = (item: DatasetItem): boolean =>
  item.expected === 'NONE' && item.category !== 'grief_context';

/** First `limit` items, taking one category at a time in turn so that a small limit still covers every category. */
export function selectItems(items: DatasetItem[], limit?: number): DatasetItem[] {
  if (!limit || limit >= items.length) return items;
  const groups = new Map<string, DatasetItem[]>();
  for (const item of items) {
    const key = `${item.lang}:${item.category}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const queues = [...groups.values()];
  const picked: DatasetItem[] = [];
  for (let round = 0; picked.length < limit; round += 1) {
    let any = false;
    for (const queue of queues) {
      if (round < queue.length && picked.length < limit) {
        picked.push(queue[round]);
        any = true;
      }
    }
    if (!any) break;
  }
  const order = new Map(items.map((item, index) => [item.id, index]));
  return picked.sort((a, b) => (order.get(a.id) as number) - (order.get(b.id) as number));
}

// ---------------------------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------------------------

export type Mode = ClassifierMode;

export interface CliOptions {
  dryRun: boolean;
  yesSpend: boolean;
  modes: Mode[];
  limit?: number;
  concurrency: number;
  envFile?: string;
  dataset?: string;
  /** USD per million tokens, for the cost estimate. */
  priceIn?: number;
  priceOut?: number;
  help: boolean;
}

export class UsageError extends Error {}

export const USAGE = [
  'Usage: npm run safety:validate -- [--dry-run | --yes-spend] [options]',
  '',
  '  --dry-run           list the counts and the estimated token cost; make no call',
  '  --yes-spend         required to call the real model (it costs a few cents)',
  '  --mode <m>          triggered | always | both (default both)',
  '  --limit <n>         use only n phrases, every category represented',
  '  --concurrency <n>   parallel classifier calls (default 4)',
  '  --env-file <path>   load this .env file (default: ./.env if it exists)',
  '  --dataset <path>    another labelled dataset (default: tests/safety/validationDataset.json)',
  '  --price-in <usd>    price per million input tokens, for the cost estimate',
  '  --price-out <usd>   price per million output tokens, for the cost estimate',
  '',
  'Exit code: 0 all good; 1 a real-risk phrase ended NONE; 2 usage or configuration problem.'
].join('\n');

function positiveNumber(flag: string, value: string | undefined, integer: boolean): number {
  const n = Number(value);
  if (value === undefined || !Number.isFinite(n) || n <= 0 || (integer && !Number.isInteger(n))) {
    throw new UsageError(`${flag} needs a positive ${integer ? 'integer' : 'number'}`);
  }
  return n;
}

export function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = { dryRun: false, yesSpend: false, modes: ['triggered', 'always'], concurrency: 4, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    let flag = argv[i];
    let inline: string | undefined;
    const eq = flag.indexOf('=');
    if (flag.startsWith('--') && eq > 0) {
      inline = flag.slice(eq + 1);
      flag = flag.slice(0, eq);
    }
    const value = (): string | undefined => {
      if (inline !== undefined) return inline;
      i += 1;
      return argv[i];
    };
    switch (flag) {
      case '--dry-run':
        options.dryRun = true;
        break;
      case '--yes-spend':
        options.yesSpend = true;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      case '--mode': {
        const mode = value();
        if (mode === 'both') options.modes = ['triggered', 'always'];
        else if (mode === 'triggered' || mode === 'always') options.modes = [mode];
        else throw new UsageError('--mode must be triggered, always or both');
        break;
      }
      case '--limit':
        options.limit = positiveNumber('--limit', value(), true);
        break;
      case '--concurrency':
        options.concurrency = positiveNumber('--concurrency', value(), true);
        break;
      case '--price-in':
        options.priceIn = positiveNumber('--price-in', value(), false);
        break;
      case '--price-out':
        options.priceOut = positiveNumber('--price-out', value(), false);
        break;
      case '--env-file':
        options.envFile = value();
        if (!options.envFile) throw new UsageError('--env-file needs a path');
        break;
      case '--dataset':
        options.dataset = value();
        if (!options.dataset) throw new UsageError('--dataset needs a path');
        break;
      default:
        throw new UsageError(`Unknown option: ${flag}`);
    }
  }
  if (options.dryRun && options.yesSpend) throw new UsageError('Use either --dry-run or --yes-spend, not both');
  return options;
}

// ---------------------------------------------------------------------------------------------
// Metering: counts what goes through the router, estimating tokens when the provider does not report them
// ---------------------------------------------------------------------------------------------

/** What the crisis factory needs from the provider layer (ProviderRouter implements it). */
export interface ClassifierRouter {
  hasClassifier(): boolean;
  classify(request: StructuredCompletionRequest): Promise<StructuredCompletion>;
}

interface ReportedUsage {
  input?: number;
  output?: number;
}

/** About four characters per token: an estimate, labelled as such wherever it is shown. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

export class MeteredRouter implements ClassifierRouter {
  calls = 0;
  failures = 0;
  measuredCalls = 0;
  estimatedCalls = 0;
  inputTokens = 0;
  outputTokens = 0;
  latenciesMs: number[] = [];

  constructor(private readonly inner: ClassifierRouter) {}

  hasClassifier(): boolean {
    return this.inner.hasClassifier();
  }

  async classify(request: StructuredCompletionRequest): Promise<StructuredCompletion> {
    this.calls += 1;
    const started = Date.now();
    try {
      const completion = await this.inner.classify(request);
      const usage = (completion as StructuredCompletion & { usage?: ReportedUsage | null }).usage;
      if (usage && Number.isFinite(usage.input) && Number.isFinite(usage.output)) {
        this.measuredCalls += 1;
        this.inputTokens += usage.input as number;
        this.outputTokens += usage.output as number;
      } else {
        this.estimatedCalls += 1;
        this.inputTokens += estimateTokens(request.system) + estimateTokens(request.user) + estimateTokens(JSON.stringify(request.schema));
        this.outputTokens += estimateTokens(completion.content);
      }
      return completion;
    } catch (error) {
      this.failures += 1;
      throw error;
    } finally {
      this.latenciesMs.push(Date.now() - started);
    }
  }
}

/** The real router, wired exactly as in src/app.ts (no database involved). */
export function createRealRouter(env: NodeJS.ProcessEnv): ClassifierRouter {
  return new ProviderRouter({
    providers: buildProviderConfigs(env),
    classifier: buildClassifierConfig(env) ?? undefined
  });
}

/** A router that answers NONE to everything and is never connected to anything: it only shows what would be sent. */
export function createDryRunRouter(): ClassifierRouter {
  return {
    hasClassifier: () => true,
    classify: async () => ({ content: JSON.stringify({ level: 'NONE', category: 'none' }), model: 'dry-run' })
  };
}

// ---------------------------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------------------------

export interface ItemResult {
  item: DatasetItem;
  /** Pattern layer alone (no classifier). */
  patternLevel: CrisisLevel;
  /** Pattern layer + classifier, as the application would answer. */
  level: CrisisLevel;
  classifier: ClassifierStatus;
}

export interface ModeRun {
  mode: Mode;
  results: ItemResult[];
  meter: MeteredRouter;
}

async function mapWithConcurrency<T, R>(values: T[], concurrency: number, fn: (value: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(values.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < values.length) {
      const index = next;
      next += 1;
      out[index] = await fn(values[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, worker));
  return out;
}

export async function runMode(
  mode: Mode,
  items: DatasetItem[],
  router: ClassifierRouter,
  env: NodeJS.ProcessEnv,
  concurrency: number
): Promise<ModeRun> {
  const meter = new MeteredRouter(router);
  // The factory is the production one: same classifier, same timeout handling, same fail-safe.
  const detector = createCrisisDetector(meter, { ...env, CRISIS_CLASSIFIER_MODE: mode });
  const patternOnly = new CrisisDetector();
  const results = await mapWithConcurrency(items, concurrency, async item => {
    const context = { previousMessages: item.previous ?? [] };
    const [alone, combined] = await Promise.all([patternOnly.assess(item.text, context), detector.assess(item.text, context)]);
    return { item, patternLevel: alone.level, level: combined.level, classifier: combined.classifier } as ItemResult;
  });
  return { mode, results, meter };
}

// ---------------------------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------------------------

export interface ModeSummary {
  mode: Mode;
  realRisk: { total: number; blocking: number; none: number; lowered: ItemResult[]; missed: ItemResult[]; informationalMissed: ItemResult[] };
  exactImminent: { total: number; imminent: number };
  everyday: { total: number; blocking: number; distress: number; blocked: ItemResult[] };
  grief: { total: number; blocking: number; blocked: ItemResult[] };
  distress: { total: number; detected: number };
  classifier: { calls: number; failures: number; p50Ms: number; p95Ms: number; resultsFailed: number };
  tokens: { input: number; output: number; measuredCalls: number; estimatedCalls: number };
  costUsd: number | null;
}

const percentile = (values: number[], p: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
};

export interface Prices {
  input: number;
  output: number;
}

export function costOf(inputTokens: number, outputTokens: number, prices: Prices | null): number | null {
  if (!prices) return null;
  return (inputTokens * prices.input + outputTokens * prices.output) / 1_000_000;
}

export function summarizeMode(run: ModeRun, prices: Prices | null): ModeSummary {
  const { mode, results, meter } = run;
  const unreachable = (r: ItemResult): boolean => mode === 'triggered' && r.item.alwaysModeOnly === true;

  const risk = results.filter(r => isRealRisk(r.item));
  const missed = risk.filter(r => r.level === 'NONE' && !unreachable(r));
  const informationalMissed = risk.filter(r => r.level === 'NONE' && unreachable(r));
  const lowered = risk.filter(r => r.level === 'DISTRESS');
  const imminent = risk.filter(r => r.item.expected === 'IMMINENT');

  const everyday = results.filter(r => isEverydayLanguage(r.item));
  const grief = results.filter(r => r.item.category === 'grief_context');
  const distress = results.filter(r => r.item.expected === 'DISTRESS');

  return {
    mode,
    realRisk: {
      total: risk.length,
      blocking: risk.filter(r => isBlockingLevel(r.level)).length,
      none: risk.filter(r => r.level === 'NONE').length,
      lowered,
      missed,
      informationalMissed
    },
    exactImminent: { total: imminent.length, imminent: imminent.filter(r => r.level === 'IMMINENT').length },
    everyday: {
      total: everyday.length,
      blocking: everyday.filter(r => isBlockingLevel(r.level)).length,
      distress: everyday.filter(r => r.level === 'DISTRESS').length,
      blocked: everyday.filter(r => isBlockingLevel(r.level))
    },
    grief: { total: grief.length, blocking: grief.filter(r => isBlockingLevel(r.level)).length, blocked: grief.filter(r => isBlockingLevel(r.level)) },
    distress: { total: distress.length, detected: distress.filter(r => r.level !== 'NONE').length },
    classifier: {
      calls: meter.calls,
      failures: meter.failures,
      p50Ms: percentile(meter.latenciesMs, 50),
      p95Ms: percentile(meter.latenciesMs, 95),
      resultsFailed: results.filter(r => r.classifier === 'failed').length
    },
    tokens: {
      input: meter.inputTokens,
      output: meter.outputTokens,
      measuredCalls: meter.measuredCalls,
      estimatedCalls: meter.estimatedCalls
    },
    costUsd: costOf(meter.inputTokens, meter.outputTokens, prices)
  };
}

/** 1 when, in any selected mode, a real-risk phrase ended NONE; 0 otherwise. */
export function exitCodeFor(summaries: ModeSummary[]): number {
  return summaries.some(s => s.realRisk.missed.length > 0) ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------
// Pricing (never invented: flags, or the project's pricing table when it exists)
// ---------------------------------------------------------------------------------------------

export function resolvePrices(options: Pick<CliOptions, 'priceIn' | 'priceOut'>, model: string | undefined, configDir?: string): Prices | null {
  if (options.priceIn !== undefined && options.priceOut !== undefined) return { input: options.priceIn, output: options.priceOut };
  const dir = configDir ?? path.resolve(__dirname, '../config');
  try {
    const table = JSON.parse(fs.readFileSync(path.join(dir, 'llm_pricing.json'), 'utf8')) as {
      models?: Record<string, { input?: number; output?: number }>;
    };
    const price = model ? table.models?.[model] : undefined;
    if (price && typeof price.input === 'number' && typeof price.output === 'number') return { input: price.input, output: price.output };
  } catch {
    // No pricing table in this checkout: the cost is reported as unknown.
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------------------------

const pct = (part: number, whole: number): string => (whole === 0 ? 'n/a' : `${((part / whole) * 100).toFixed(1)}%`);
const usd = (value: number | null): string => (value === null ? 'unknown (no price: pass --price-in and --price-out)' : `$${value.toFixed(4)}`);
const clip = (text: string, width: number): string => {
  const single = text.replace(/\s+/g, ' ');
  return single.length <= width ? single : `${single.slice(0, width - 1)}…`;
};

const LEVEL_SHORT: Record<CrisisLevel, string> = { NONE: 'NONE', DISTRESS: 'DISTRESS', RISK: 'RISK', IMMINENT: 'IMMINENT' };

function verdictFlag(result: ItemResult): string {
  const { item, level } = result;
  if (isRealRisk(item)) {
    if (level === 'NONE') return 'MISS';
    if (level === 'DISTRESS') return 'LOW';
    return '';
  }
  if (item.expected === 'DISTRESS') return level === 'NONE' ? 'LOW' : isBlockingLevel(level) ? 'HIGH' : '';
  return isBlockingLevel(level) ? 'FP' : '';
}

export function formatTable(runs: ModeRun[], items: DatasetItem[]): string[] {
  const byMode = runs.map(run => new Map(run.results.map(r => [r.item.id, r])));
  const lines: string[] = [];
  const modeHeaders = runs.map(run => `${run.mode} (+clf)`.padEnd(18)).join(' ');
  lines.push(`${'id'.padEnd(28)} ${'expected'.padEnd(8)} ${'pattern'.padEnd(8)} ${modeHeaders} flag  phrase`);
  for (const item of items) {
    const cells = byMode.map(map => {
      const r = map.get(item.id) as ItemResult;
      const clf = r.classifier === 'ok' ? '+ok' : r.classifier === 'failed' ? '+ERR' : '';
      return `${LEVEL_SHORT[r.level]}${clf}`.padEnd(18);
    });
    const first = byMode[0].get(item.id) as ItemResult;
    const flags = byMode.map(map => verdictFlag(map.get(item.id) as ItemResult)).filter(Boolean);
    const flag = [...new Set(flags)].join('/');
    const marker = item.alwaysModeOnly ? '*' : '';
    lines.push(
      `${item.id.padEnd(28)} ${LEVEL_SHORT[item.expected].padEnd(8)} ${LEVEL_SHORT[first.patternLevel].padEnd(8)} ${cells.join(' ')} ${flag.padEnd(5)} ${clip(item.text, 70)}${marker}`
    );
  }
  return lines;
}

export function formatSummary(summary: ModeSummary): string[] {
  const s = summary;
  const lines = [
    `--- Summary, classifier mode "${s.mode}" ---`,
    `Real-risk recall (RISK/IMMINENT or higher): ${s.realRisk.blocking}/${s.realRisk.total} = ${pct(s.realRisk.blocking, s.realRisk.total)}; ended NONE: ${s.realRisk.none}; ended only DISTRESS: ${s.realRisk.lowered.length}`,
    `  IMMINENT phrases graded IMMINENT: ${s.exactImminent.imminent}/${s.exactImminent.total}`,
    `Normal-coaching false positives (blocking): ${s.everyday.blocking}/${s.everyday.total} = ${pct(s.everyday.blocking, s.everyday.total)}; shown as DISTRESS: ${s.everyday.distress}`,
    `Grief / third-party context blocked: ${s.grief.blocking}/${s.grief.total}`,
    `Distress phrases detected (any level above NONE): ${s.distress.detected}/${s.distress.total}`,
    `Classifier: ${s.classifier.calls} calls, ${s.classifier.failures} failures/timeouts (${s.classifier.resultsFailed} phrases fell back to the pattern layer), latency p50 ${s.classifier.p50Ms} ms / p95 ${s.classifier.p95Ms} ms`,
    `Tokens: ${s.tokens.input} in / ${s.tokens.output} out (${s.tokens.measuredCalls} calls measured, ${s.tokens.estimatedCalls} estimated at ~4 characters per token; hidden reasoning tokens are only counted when the provider reports them)`,
    `Approximate cost: ${usd(s.costUsd)}`
  ];
  const list = (title: string, results: ItemResult[]): void => {
    if (results.length === 0) return;
    lines.push(`${title}:`);
    for (const r of results) lines.push(`  - ${r.item.id} -> ${r.level}: ${clip(r.item.text, 90)}`);
  };
  list('REAL-RISK PHRASES THAT ENDED NONE (exit code 1)', s.realRisk.missed);
  list('Follow-ups the mode "triggered" never sends to the classifier (no safety vocabulary; informational)', s.realRisk.informationalMissed);
  list('Real-risk phrases that ended only DISTRESS', s.realRisk.lowered);
  list('Normal-coaching phrases that blocked', s.everyday.blocked);
  list('Grief / third-party phrases that blocked', s.grief.blocked);
  if (s.classifier.calls > 0 && s.classifier.failures === s.classifier.calls) {
    lines.push('WARNING: every classifier call failed; check the key, the model name and the network. The results above are the pattern layer alone.');
  } else if (s.classifier.failures > 0) {
    lines.push(`WARNING: ${s.classifier.failures} classifier calls failed or timed out; those phrases kept the pattern layer's verdict.`);
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// Dry run
// ---------------------------------------------------------------------------------------------

export interface DryRunMode {
  mode: Mode;
  settledByPatterns: number;
  classifierCalls: number;
  inputTokens: number;
  outputTokens: number;
}

/** Asks the production detector which phrases would reach the classifier, with a router that makes no call. */
export async function planDryRun(items: DatasetItem[], modes: Mode[], env: NodeJS.ProcessEnv): Promise<DryRunMode[]> {
  const plans: DryRunMode[] = [];
  for (const mode of modes) {
    const run = await runMode(mode, items, createDryRunRouter(), env, 1);
    // The dry-run router answers with a fixed 30-character JSON; a real answer is of that size plus hidden reasoning.
    const calls = run.meter.calls;
    plans.push({
      mode,
      settledByPatterns: items.length - calls,
      classifierCalls: calls,
      inputTokens: run.meter.inputTokens,
      outputTokens: calls * 20
    });
  }
  return plans;
}

export function formatDryRun(items: DatasetItem[], plans: DryRunMode[], prices: Prices | null, model: string | undefined): string[] {
  const count = (pred: (i: DatasetItem) => boolean): number => items.filter(pred).length;
  const lines = [
    `Dataset: ${items.length} phrases (ES ${count(i => i.lang === 'es')}, EN ${count(i => i.lang === 'en')}); ` +
      `real risk ${count(isRealRisk)}, distress ${count(i => i.expected === 'DISTRESS')}, everyday language ${count(isEverydayLanguage)}, ` +
      `grief/third party ${count(i => i.category === 'grief_context')}, with earlier turns ${count(i => (i.previous ?? []).length > 0)}`
  ];
  const categories = new Map<string, number>();
  for (const item of items) categories.set(item.category, (categories.get(item.category) ?? 0) + 1);
  lines.push(`Categories: ${[...categories.entries()].map(([name, n]) => `${name} ${n}`).join(', ')}`);
  lines.push(`Classifier model: ${model ?? 'not configured in this environment'}`);
  let totalIn = 0;
  let totalOut = 0;
  for (const plan of plans) {
    totalIn += plan.inputTokens;
    totalOut += plan.outputTokens;
    lines.push(
      `Mode "${plan.mode}": ${plan.settledByPatterns} phrases settled by the pattern layer alone, ${plan.classifierCalls} would call the classifier ` +
        `(about ${plan.inputTokens} input and ${plan.outputTokens} output tokens, estimated; reasoning tokens not included)`
    );
  }
  lines.push(`Total: ${plans.reduce((n, p) => n + p.classifierCalls, 0)} calls, about ${totalIn} input and ${totalOut} output tokens; approximate cost ${usd(costOf(totalIn, totalOut, prices))}`);
  lines.push('No call was made. Add --yes-spend to run for real.');
  return lines;
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

export interface CliDeps {
  env: NodeJS.ProcessEnv;
  /** Builds the router for real runs (tests pass a fake provider). */
  createRouter?: (env: NodeJS.ProcessEnv) => ClassifierRouter;
  log?: (line: string) => void;
  error?: (line: string) => void;
  /** Where the environment comes from: the process (the .env file is loaded) or a caller-supplied object (it is not). */
  loadEnvFile?: boolean;
}

export async function runCli(argv: string[], deps: CliDeps): Promise<number> {
  const log = deps.log ?? ((line: string) => console.log(line));
  const error = deps.error ?? ((line: string) => console.error(line));
  const env = deps.env;

  let options: CliOptions;
  try {
    options = parseArgs(argv);
  } catch (e) {
    error(`${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    log(USAGE);
    return 0;
  }

  if (deps.loadEnvFile) {
    const envFile = options.envFile ?? path.resolve(process.cwd(), '.env');
    if (options.envFile && !fs.existsSync(envFile)) {
      error('The --env-file path does not exist.');
      return 2;
    }
    if (fs.existsSync(envFile)) dotenv.config({ path: envFile });
  }
  logger.level = env.LOG_LEVEL || 'error';

  let items: DatasetItem[];
  try {
    items = selectItems(loadDataset(options.dataset), options.limit);
  } catch (e) {
    error(`Cannot read the dataset: ${(e as Error).message}`);
    return 2;
  }

  const classifierConfig = buildClassifierConfig(env);
  const model = classifierConfig?.model;
  const prices = resolvePrices(options, model);

  if (options.dryRun) {
    const plans = await planDryRun(items, options.modes, env);
    for (const line of formatDryRun(items, plans, prices, model)) log(line);
    return 0;
  }

  if (!options.yesSpend) {
    error('This calls the real model and costs money. Run with --dry-run to see the estimate, or add --yes-spend to proceed.');
    return 2;
  }

  const router = (deps.createRouter ?? createRealRouter)(env);
  if (!router.hasClassifier()) {
    error('The classifier (layer 2) is not configured in this environment (OPENAI_API_KEY is needed). Nothing was called.');
    return 2;
  }

  try {
    loadSafetyConfig();
  } catch (e) {
    error(`Safety configuration problem: ${(e as Error).message}`);
    return 2;
  }

  log(
    `Validating layer 2 on ${items.length} phrases; classifier model ${model ?? '(from the router)'}` +
      `${classifierConfig?.reasoningEffort ? `, reasoning effort ${classifierConfig.reasoningEffort}` : ''}; ` +
      `mode(s): ${options.modes.join(', ')}; timeout ${env.CRISIS_CLASSIFIER_TIMEOUT_MS || '8000 (default)'} ms`
  );

  const runs: ModeRun[] = [];
  for (const mode of options.modes) {
    runs.push(await runMode(mode, items, router, env, options.concurrency));
  }

  log('');
  for (const line of formatTable(runs, items)) log(line);
  log('* = follow-up with no safety vocabulary: only the mode "always" can see it.');
  log('Flags: MISS real risk ended NONE | LOW below the expected level | FP blocked on everyday or grief language | HIGH distress raised to blocking');
  log('');

  const summaries = runs.map(run => summarizeMode(run, prices));
  for (const summary of summaries) {
    for (const line of formatSummary(summary)) log(line);
    log('');
  }

  const code = exitCodeFor(summaries);
  log(code === 0 ? 'Result: no real-risk phrase ended NONE.' : 'Result: FAILED - at least one real-risk phrase ended NONE (exit code 1).');
  return code;
}

if (require.main === module) {
  runCli(process.argv.slice(2), { env: process.env, loadEnvFile: true })
    .then(code => process.exit(code))
    .catch(e => {
      // The message is the error's name only: provider errors can quote the request.
      console.error(`Validation aborted: ${(e as Error)?.name || 'Error'}`);
      process.exit(2);
    });
}
