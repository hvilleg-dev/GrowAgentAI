import { Request, Response, NextFunction, RequestHandler } from 'express';
import { RateLimitError } from '@/errors/AppError';

/**
 * Small in-memory fixed-window rate limiter (no dependency).
 *
 * Counters live in this process only, which is correct for the current single-instance
 * deployment. If the backend is ever scaled out, move the counters to a shared store.
 *
 * By default only FAILED requests (status >= 400) consume the budget: a successful login
 * gives its attempt back, so legitimate users are never locked out by their own activity.
 * Keys should combine the client IP with the targeted account, so an attacker cannot lock
 * a victim out of their own account from a different address.
 */
export interface RateLimitOptions {
  /** Namespace for the counters (also useful in logs). */
  name: string;
  windowMs: number;
  /** Maximum counted requests per key and window. */
  max: number;
  key: (req: Request) => string;
  /** Count successful responses as well (e.g. registration). Default false. */
  countSuccessful?: boolean;
  now?: () => number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const registry = new Set<Map<string, Bucket>>();

/** Clears every limiter's counters. For tests. */
export function resetRateLimiters(): void {
  registry.forEach(buckets => buckets.clear());
}

export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  const { name, windowMs, max, key, countSuccessful = false } = options;
  const now = options.now ?? Date.now;
  const buckets = new Map<string, Bucket>();
  registry.add(buckets);

  const prune = setInterval(() => {
    const current = now();
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= current) buckets.delete(bucketKey);
    }
  }, Math.min(windowMs, 60_000));
  prune.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const bucketKey = `${name}:${key(req)}`;
    const current = now();

    let bucket = buckets.get(bucketKey);
    if (!bucket || bucket.resetAt <= current) {
      bucket = { count: 0, resetAt: current + windowMs };
      buckets.set(bucketKey, bucket);
    }

    if (bucket.count >= max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - current) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      next(new RateLimitError(retryAfter));
      return;
    }

    bucket.count += 1;

    if (!countSuccessful) {
      const counted = bucket;
      res.on('finish', () => {
        // Give the attempt back when it succeeded (and the window was not reset meanwhile).
        if (res.statusCode < 400 && buckets.get(bucketKey) === counted && counted.count > 0) {
          counted.count -= 1;
        }
      });
    }

    next();
  };
}

/** Client address as resolved by Express (honours the `trust proxy` setting). */
export function clientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}
