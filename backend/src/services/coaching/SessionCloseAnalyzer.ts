import fs from 'fs';
import path from 'path';
import { APP_ROOT } from '@/config/paths';
import { DEFAULT_TIME_ZONE, dateInTimeZone } from '@/config/timeZones';
import type { StructuredCompletion, StructuredCompletionRequest } from '@/types/providers';
import logger from '@/utils/logger';

/** What the analyzer needs from the provider layer (ProviderRouter implements it, like for the safety classifier). */
export interface StructuredAnalysisClient {
  classify(request: StructuredCompletionRequest): Promise<StructuredCompletion>;
}

export interface CommitmentProposal {
  action: string;
  /** YYYY-MM-DD, only when the person gave a date. */
  dueDate: string | null;
  successCriteria: string | null;
  obstacle: string | null;
  ifThenPlan: string | null;
}

/** What is worth saving from a finished session. Only proposals: the person decides what is kept. */
export interface SessionProposals {
  commitments: CommitmentProposal[];
  insight: string | null;
}

export type SessionAnalysisFailure = 'timeout' | 'provider_error' | 'invalid_answer';

export type SessionAnalysisResult =
  | { status: 'ok'; proposals: SessionProposals }
  | { status: 'error'; reason: SessionAnalysisFailure };

const nullableText = { anyOf: [{ type: 'string' }, { type: 'null' }] };

/** JSON Schema of the model's answer (strict structured output: every property required, no extras). */
export const SESSION_CLOSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['commitments', 'insight'],
  properties: {
    commitments: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['action', 'due_date', 'success_criteria', 'obstacle', 'if_then_plan'],
        properties: { action: { type: 'string' }, due_date: nullableText, success_criteria: nullableText, obstacle: nullableText, if_then_plan: nullableText }
      }
    },
    insight: nullableText
  }
} as const;

export const SESSION_CLOSE_SCHEMA_NAME = 'session_close_analysis';

/** At most this many commitments are proposed from one session: a few clear cards, not a list. */
export const MAX_COMMITMENT_PROPOSALS = 2;
const LIMITS = { action: 300, detail: 300, plan: 400, insight: 400 } as const;
const MAX_GOAL_CHARS = 300;
const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 500;
const MAX_TRANSCRIPT_CHARS = 12000;
const DEFAULT_TIMEOUT_MS = 20000;

export interface TranscriptMessage {
  role: 'person' | 'coach';
  content: string;
}

export interface SessionCloseInput {
  /** Oldest first. Only the last messages that fit are sent. */
  messages: TranscriptMessage[];
  goal?: string | null;
  /** Used to resolve relative dates. Defaults to now. */
  today?: Date;
  /** The person's time zone: "today" is their date, not the server's. */
  timeZone?: string;
}

/** Keeps user or model text from closing or forging the tags that delimit the data, and drops the private state marker. */
function sanitize(content: string, maxChars: number): string {
  return content
    .replace(/<GROW_STATE>[\s\S]*?<\/GROW_STATE>/gi, '')
    .replace(/<\/?\s*(?:today|goal|conversation)\s*>/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
}

/** The data block sent to the model. */
export function buildSessionPayload(input: SessionCloseInput): string {
  const lines = input.messages
    .map(m => ({ role: m.role, text: sanitize(m.content, MAX_MESSAGE_CHARS) }))
    .filter(m => m.text)
    .slice(-MAX_MESSAGES)
    .map(m => `${m.role}: ${m.text}`);
  // Keep the end of the session when it is too long: that is where commitments are made.
  let total = 0;
  const kept: string[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    total += lines[i].length + 1;
    if (total > MAX_TRANSCRIPT_CHARS) break;
    kept.unshift(lines[i]);
  }
  return [
    `<today>${dateInTimeZone(input.today ?? new Date(), input.timeZone ?? DEFAULT_TIME_ZONE)}</today>`,
    `<goal>${input.goal ? sanitize(input.goal, MAX_GOAL_CHARS) : '(none)'}</goal>`,
    '<conversation>',
    kept.join('\n') || '(empty)',
    '</conversation>'
  ].join('\n');
}

/** Trimmed text cut to a length (at a word where possible); empty or non-text becomes null. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/** A real calendar date as YYYY-MM-DD, from a date or a full ISO timestamp; anything else is null. */
function isoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(value.trim());
  if (!match) return null;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  const valid = date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d);
  return valid ? `${y}-${m}-${d}` : null;
}

/**
 * Validates the model's JSON. Anything that is not the expected shape throws, so the analyzer reports an invalid
 * answer instead of trusting it. Free texts are cleaned and capped, duplicates dropped, proposals limited.
 */
export function parseSessionProposals(raw: string): SessionProposals {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    // The parser's message can quote the model's output, so it is not propagated.
    throw new Error('Session analysis is not valid JSON');
  }
  const record = data as Record<string, unknown> | null;
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('Session analysis is not an object');
  if (!Array.isArray(record.commitments)) throw new Error('Session analysis has no commitments list');

  const commitments: CommitmentProposal[] = [];
  for (const item of record.commitments) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Record<string, unknown>;
    const action = text(candidate.action, LIMITS.action);
    // Without an action there is nothing to confirm.
    if (!action || commitments.some(c => c.action.toLowerCase() === action.toLowerCase())) continue;
    commitments.push({
      action,
      dueDate: isoDate(candidate.due_date),
      successCriteria: text(candidate.success_criteria, LIMITS.detail),
      obstacle: text(candidate.obstacle, LIMITS.detail),
      ifThenPlan: text(candidate.if_then_plan, LIMITS.plan)
    });
    if (commitments.length === MAX_COMMITMENT_PROPOSALS) break;
  }
  return { commitments, insight: text(record.insight, LIMITS.insight) };
}

/** Finds `config/session_close_prompt.md` the same way the safety files are found. */
export function loadSessionClosePrompt(env: NodeJS.ProcessEnv = process.env): string {
  const dirs = [
    env.SAFETY_CONFIG_PATH,
    path.resolve(APP_ROOT, '..', 'config'),
    path.resolve(process.cwd(), 'config'),
    path.resolve(process.cwd(), 'backend/config')
  ].filter((d): d is string => Boolean(d));
  for (const dir of dirs) {
    const file = path.join(dir, 'session_close_prompt.md');
    if (fs.existsSync(file)) {
      const prompt = fs.readFileSync(file, 'utf-8');
      if (!prompt.trim()) throw new Error('The session close prompt is empty');
      return prompt;
    }
  }
  throw new Error('session_close_prompt.md not found in any config directory');
}

/** Name and HTTP status only: provider messages can quote the text that was sent. */
function describeError(error: unknown): { error: string; status?: number } {
  const e = error as { name?: string; status?: number; statusCode?: number } | null;
  const status = e?.status ?? e?.statusCode;
  return { error: e?.name || 'Error', ...(typeof status === 'number' ? { status } : {}) };
}

export interface SessionCloseAnalyzerOptions {
  /** Abandoned after this long; the session is then recorded as not analysed. */
  timeoutMs?: number;
  systemPrompt?: string;
}

/**
 * Reads a finished session and proposes the commitments the person voiced and a realisation they expressed.
 *
 * It runs after the session is closed and must never delay or break that: `analyze` never throws, it reports a
 * failure as a result, and it never logs the text of the conversation. What it returns is only a proposal.
 */
export class SessionCloseAnalyzer {
  private readonly timeoutMs: number;
  private readonly systemPrompt: string;

  constructor(private readonly client: StructuredAnalysisClient, options: SessionCloseAnalyzerOptions = {}) {
    this.timeoutMs = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
    this.systemPrompt = options.systemPrompt ?? loadSessionClosePrompt();
  }

  async analyze(input: SessionCloseInput): Promise<SessionAnalysisResult> {
    let completion: StructuredCompletion;
    try {
      completion = await this.withTimeout(
        this.client.classify({
          system: this.systemPrompt,
          user: buildSessionPayload(input),
          schemaName: SESSION_CLOSE_SCHEMA_NAME,
          schema: SESSION_CLOSE_SCHEMA as unknown as Record<string, unknown>
        })
      );
    } catch (error) {
      const timedOut = error instanceof Error && error.message === 'Session analysis timed out';
      logger.warn('session_analysis_failed', { reason: timedOut ? 'timeout' : 'provider_error', ...describeError(error) });
      return { status: 'error', reason: timedOut ? 'timeout' : 'provider_error' };
    }

    try {
      return { status: 'ok', proposals: parseSessionProposals(completion.content) };
    } catch (error) {
      logger.warn('session_analysis_failed', { reason: 'invalid_answer', ...describeError(error) });
      return { status: 'error', reason: 'invalid_answer' };
    }
  }

  private async withTimeout<T>(work: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Session analysis timed out')), this.timeoutMs);
    });
    try {
      return await Promise.race([work, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
