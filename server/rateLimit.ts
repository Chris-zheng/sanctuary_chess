// In-process rate limiting for the Express runtime (local development and
// self-hosting). The Cloudflare Worker uses the platform rate-limit binding
// instead — see cloudflare/worker.ts — so neither runtime needs a database write
// or an extra dependency for this.
//
// Scope: the deployment is small (<10 users) but the URL is public, so the goal is
// to blunt scripted credential stuffing and runaway clients, not to be a full WAF.
// Buckets are per-process, so a multi-instance deployment would multiply the
// effective limit; that is acceptable here and noted in the README.
import type { NextFunction, Request, Response } from 'express';

export interface RateLimitRule {
  max: number;
  windowMs: number;
}

export interface RateLimitOptions {
  /** Bypass every limiter (tests). */
  disabled?: boolean;
  /** Every request under /api/auth. */
  auth: RateLimitRule;
  /** Login attempts keyed by the submitted identifier, independent of IP. */
  loginIdentifier: RateLimitRule;
  /** Every request under /api/user. */
  api: RateLimitRule;
}

export const DEFAULT_RATE_LIMITS: RateLimitOptions = {
  disabled: false,
  auth: { max: 10, windowMs: 60_000 },
  // Tight, because a single account being sprayed from many IPs is the case a
  // per-IP limit misses. Trade-off: an attacker can lock a known account out for
  // the window. With this user count that is a better failure mode than allowing
  // unlimited guesses.
  loginIdentifier: { max: 5, windowMs: 15 * 60_000 },
  api: { max: 120, windowMs: 60_000 },
};

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

/** Reads overrides from the environment; anything unset keeps the default. */
export function rateLimitOptionsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): RateLimitOptions {
  return {
    disabled: env.WIZARD_CHESS_DISABLE_RATE_LIMIT === '1',
    auth: {
      max: positiveInt(env.RATE_LIMIT_AUTH_MAX, DEFAULT_RATE_LIMITS.auth.max),
      windowMs: DEFAULT_RATE_LIMITS.auth.windowMs,
    },
    loginIdentifier: {
      max: positiveInt(env.RATE_LIMIT_LOGIN_MAX, DEFAULT_RATE_LIMITS.loginIdentifier.max),
      windowMs: DEFAULT_RATE_LIMITS.loginIdentifier.windowMs,
    },
    api: {
      max: positiveInt(env.RATE_LIMIT_API_MAX, DEFAULT_RATE_LIMITS.api.max),
      windowMs: DEFAULT_RATE_LIMITS.api.windowMs,
    },
  };
}

interface Bucket {
  count: number;
  resetAt: number;
}

interface CheckResult {
  allowed: boolean;
  retryAfterSec: number;
}

function createBucketCounter(rule: RateLimitRule) {
  const buckets = new Map<string, Bucket>();
  let nextSweepAt = Date.now() + rule.windowMs;

  return function check(key: string): CheckResult {
    const now = Date.now();

    // Opportunistic expiry keeps memory bounded without a timer.
    if (now >= nextSweepAt) {
      for (const [bucketKey, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(bucketKey);
      }
      nextSweepAt = now + rule.windowMs;
    }

    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + rule.windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }

    bucket.count += 1;
    if (bucket.count > rule.max) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
      };
    }
    return { allowed: true, retryAfterSec: 0 };
  };
}

/**
 * Express normalises `req.ip` to the proxied client when `trust proxy` is set.
 * IPv4-mapped IPv6 (`::ffff:127.0.0.1`) is collapsed so one client cannot occupy
 * two buckets.
 */
export function clientKey(req: Request): string {
  const raw = req.ip || req.socket?.remoteAddress || 'unknown';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function buildMiddleware(
  check: (key: string) => CheckResult,
  keyOf: (req: Request) => string,
  disabled: boolean,
) {
  return function rateLimit(req: Request, res: Response, next: NextFunction): void {
    if (disabled) {
      next();
      return;
    }

    const result = check(keyOf(req));
    if (result.allowed) {
      next();
      return;
    }

    res.setHeader('Retry-After', String(result.retryAfterSec));
    res.status(429).json({ error: 'RATE_LIMITED', retryAfterSec: result.retryAfterSec });
  };
}

export interface RateLimiters {
  auth: (req: Request, res: Response, next: NextFunction) => void;
  loginIdentifier: (req: Request, res: Response, next: NextFunction) => void;
  api: (req: Request, res: Response, next: NextFunction) => void;
}

export function createRateLimiters(options: Partial<RateLimitOptions> = {}): RateLimiters {
  const merged: RateLimitOptions = {
    disabled: options.disabled ?? DEFAULT_RATE_LIMITS.disabled,
    auth: { ...DEFAULT_RATE_LIMITS.auth, ...options.auth },
    loginIdentifier: { ...DEFAULT_RATE_LIMITS.loginIdentifier, ...options.loginIdentifier },
    api: { ...DEFAULT_RATE_LIMITS.api, ...options.api },
  };
  const disabled = Boolean(merged.disabled);

  const authCheck = createBucketCounter(merged.auth);
  const loginCheck = createBucketCounter(merged.loginIdentifier);
  const apiCheck = createBucketCounter(merged.api);

  return {
    auth: buildMiddleware(authCheck, clientKey, disabled),
    loginIdentifier: buildMiddleware(
      loginCheck,
      (req) => {
        const identifier = String((req.body as { identifier?: unknown } | undefined)?.identifier ?? '')
          .trim()
          .toLowerCase();
        return identifier ? `id:${identifier}` : 'id:unknown';
      },
      disabled,
    ),
    api: buildMiddleware(apiCheck, clientKey, disabled),
  };
}
