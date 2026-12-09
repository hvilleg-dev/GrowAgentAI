import rateLimit, { MemoryStore } from 'express-rate-limit';
import type { Request, RequestHandler, Response } from 'express';
import { RateLimitError } from '@/errors/AppError';
import type { AuthRequest } from '@/middleware/auth.middleware';
import { runRegexLayer } from '@/services/crisis/regexLayer';
import { isBlockingLevel } from '@/services/crisis/types';
import { MAX_CHAT_MESSAGE_LENGTH } from '@/utils/validators';

/**
 * Request budgets for the API (the login/registration attempt limits live in `rateLimit.ts`).
 *
 * - ipPerMinute:   every request of one client address, authenticated or not (floods).
 * - userPerMinute: every authenticated request of one user, across sessions, chat, goals and feedback.
 * - chatPerMinute: messages one user can send to the coach per minute. Each one calls the model.
 * - chatPerDay:    messages one user can send in 24 hours (counts only requests that were accepted). The default is a
 *                  fair-use budget of 60; CHAT_MAX_PER_DAY changes it.
 *
 * The two chat budgets exist because each message calls the model. A message that the pattern layer of the
 * safety protocol recognises as RISK or IMMINENT is answered with a predefined reply and never calls the
 * model, so it is not counted by them: a person in crisis is never told to wait. The per-IP and per-user
 * per-minute budgets still apply to every request.
 *
 * Counters live in this process only, which fits the single-instance deployment; a restart clears
 * them. If the backend is ever scaled out, give each limiter a shared store.
 */
export interface ApiRateLimits {
  ipPerMinute: number;
  userPerMinute: number;
  chatPerMinute: number;
  chatPerDay: number;
}

export const DEFAULT_API_RATE_LIMITS: ApiRateLimits = {
  ipPerMinute: 300,
  userPerMinute: 120,
  chatPerMinute: 10,
  chatPerDay: 60
};

const ENV_NAMES: Record<keyof ApiRateLimits, string> = {
  ipPerMinute: 'RATE_LIMIT_IP_PER_MINUTE',
  userPerMinute: 'RATE_LIMIT_USER_PER_MINUTE',
  chatPerMinute: 'CHAT_MAX_PER_MINUTE',
  chatPerDay: 'CHAT_MAX_PER_DAY'
};

/**
 * Reads the budgets from the environment. A missing or invalid value (not a plain positive integer)
 * keeps the default: a typo must never switch a protection off. `overrides` wins over the environment.
 */
export function parseApiRateLimits(
  env: Record<string, string | undefined> = process.env,
  overrides: Partial<ApiRateLimits> = {}
): ApiRateLimits {
  const limits = { ...DEFAULT_API_RATE_LIMITS };
  for (const key of Object.keys(ENV_NAMES) as Array<keyof ApiRateLimits>) {
    const raw = env[ENV_NAMES[key]]?.trim();
    if (raw && /^[1-9]\d*$/.test(raw)) {
      limits[key] = Number(raw);
    }
  }
  return { ...limits, ...overrides };
}

export interface ApiRateLimiters {
  ip: RequestHandler;
  user: RequestHandler;
  chatPerMinute: RequestHandler;
  chatPerDay: RequestHandler;
}

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

const stores = new Set<MemoryStore>();

/** Clears every API limiter's counters. For tests. */
export function resetApiRateLimiters(): void {
  stores.forEach(store => void store.resetAll());
}

/** Same body as every other error of the API. Deliberately not logged: a flood must not flood the log. */
function tooManyRequests(_req: Request, res: Response): void {
  const retryAfter = Number(res.getHeader('Retry-After')) || 60;
  const error = new RateLimitError(retryAfter);
  res.status(error.statusCode).json({ error: error.message, code: error.code, retryAfter });
}

/** True when the message is an explicit RISK / IMMINENT phrase (deterministic, no model, no I/O). */
export function isSafetyMessage(req: Request): boolean {
  const message = (req.body as { message?: unknown } | undefined)?.message;
  if (typeof message !== 'string' || message.length === 0) return false;
  return isBlockingLevel(runRegexLayer(message.slice(0, MAX_CHAT_MESSAGE_LENGTH)).explicitLevel);
}

function limiter(options: { windowMs: number; limit: number; key?: (req: Request) => string; skip?: (req: Request) => boolean; skipFailedRequests?: boolean }): RequestHandler {
  const store = new MemoryStore();
  stores.add(store);
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    store,
    standardHeaders: 'draft-6',
    legacyHeaders: false,
    keyGenerator: options.key,
    skip: options.skip,
    skipFailedRequests: options.skipFailedRequests ?? false,
    handler: tooManyRequests
  });
}

/** One budget per authenticated user. Only meaningful after `authMiddleware` has verified the token. */
function userKey(req: Request): string {
  return (req as AuthRequest).userId ?? req.ip ?? 'unknown';
}

export function createApiRateLimiters(limits: ApiRateLimits): ApiRateLimiters {
  return {
    ip: limiter({
      windowMs: MINUTE,
      limit: limits.ipPerMinute,
      // Uptime checks must keep working however busy the API is.
      skip: req => req.path === '/health'
    }),
    user: limiter({ windowMs: MINUTE, limit: limits.userPerMinute, key: userKey }),
    chatPerMinute: limiter({ windowMs: MINUTE, limit: limits.chatPerMinute, key: userKey, skip: isSafetyMessage }),
    chatPerDay: limiter({ windowMs: DAY, limit: limits.chatPerDay, key: userKey, skip: isSafetyMessage, skipFailedRequests: true })
  };
}
