/**
 * Cloudflare Worker API for Wizard Chess 3D
 * Native Cloudflare D1 (env.DB) + Web Crypto PBKDF2 password hashing + SHA-256 session tokens.
 * Supports direct login/registration and optional Cloudflare Zero Trust Access header lookup.
 */
import { ChessComError, fetchRecentGames } from '../shared/chesscom.ts';
import { LichessError, fetchLichessRecentGames, validateLichessUsername } from '../shared/lichess.ts';
import { sendWebPush } from '../shared/webpush.ts';
import type { VapidKeys } from '../shared/webpush.ts';
import {
  isValidReviewGrade,
  sanitizeMistakeCardInput,
  scheduleNextReview,
  summarizeMistakeCards,
} from '../shared/srs.ts';
import type { MistakeCard } from '../shared/srs.ts';
import { generateWeeklyReport, ReportValidationError } from '../shared/weeklyReport.ts';
import type { Locale, PlanItem, RunStatus, WeeklyReport, WeeklyStore } from '../shared/weeklyReport.ts';
import { toSiteMatch } from '../shared/week.ts';
import { rowsToPgn } from '../shared/pgn.ts';
import { emailConfigFromEnv, sendEmail } from '../shared/email.ts';
import { buildWeeklyDigestEmail, shouldSendWeeklyEmail } from '../shared/weeklyEmail.ts';
import { RESET_TTL_MS, resetEmail, resetLink } from '../shared/passwordReset.ts';
import type { SiteMatchRow, StoredGame } from '../shared/week.ts';
import { previousWeekStartMs, weekStartMs } from '../shared/week.ts';
import { anyLlmConfigured, llmConfigFromEnv, llmProviderChain, LlmError } from '../shared/llm.ts';
import { runWeeklyCron } from '../shared/weeklyCron.ts';
import { createD1Backup } from '../shared/d1Backup.ts';
import {
  applyPreferencePatch,
  normalizePreferences,
  preferenceParams,
  UPSERT_PREFERENCES_SQL,
} from '../shared/preferences.ts';
import type { PreferenceRow } from '../shared/preferences.ts';
import {
  computeCrossWeekVerification,
  computeLongitudinalRadarSeries,
} from '../shared/longitudinalReport.ts';
import type {
  CrossWeekExternalGameRow,
  CrossWeekMistakeRow,
} from '../shared/longitudinalReport.ts';
import type { WeeklyFacts } from '../shared/week.ts';
import {
  fetchLichessBroadcastRound,
  fetchLichessTopBroadcasts,
  getCuratedMasterGameSummaries,
  isValidRoundId,
  type MasterBroadcastEvent,
  type MasterGameSummary,
} from '../shared/masterBroadcast.ts';
import {
  buildMasterCommentaryCacheKey,
  buildPositionFacts,
  generateAiMasterCommentary,
  generateLocalMasterCommentary,
  parseMasterCommentaryBody,
  type MasterMoveCommentary,
} from '../shared/masterCommentary.ts';
import {
  buildCoachExplainCacheKey,
  generateAiCoachExplanation,
  generateLocalCoachExplanation,
  parseCoachExplainBody,
  type CoachDeepExplanation,
} from '../shared/coachExplain.ts';

let workerMasterEventsCache: {
  expiresAt: number;
  liveEvents: MasterBroadcastEvent[];
  liveAvailable: boolean;
} | null = null;
const workerMasterRoundCache = new Map<string, { expiresAt: number; games: MasterGameSummary[] }>();

export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  // Cloudflare rate-limiting bindings (see wrangler.toml). Optional so local
  // runs and older deployments degrade to "unlimited" instead of failing shut.
  AUTH_RATE_LIMITER?: RateLimitBinding;
  API_RATE_LIMITER?: RateLimitBinding;
  // Report generation credentials (wrangler secret / .dev.vars). Absent means the
  // generate endpoint reports LLM_NOT_CONFIGURED and cron stays ingest-only.
  LLM_API_KEY?: string;
  LLM_BASE_URL?: string;
  LLM_MODEL?: string;
  LLM_TIMEOUT_MS?: string;
  // Optional per-language provider overrides (e.g. Gemini for English, DeepSeek
  // for Chinese). See llmConfigFromEnv for the resolution rules.
  LLM_API_KEY_ZH?: string;
  LLM_BASE_URL_ZH?: string;
  LLM_MODEL_ZH?: string;
  LLM_API_KEY_EN?: string;
  LLM_BASE_URL_EN?: string;
  LLM_MODEL_EN?: string;
  EMAIL_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_API_URL?: string;
  /** Canonical public origin for links inside cron-sent emails (defaults to https://chess.survivalos.app). */
  PUBLIC_ORIGIN?: string;
  /** Language for system-sent email when the user's preference is unknown. */
  DEFAULT_LOCALE?: string;
  /** Upper bound on players handled per cron invocation (default 10, hard cap 25). */
  WEEKLY_CRON_MAX_USERS?: string;
  /**
   * "on" enables the server-side engine pass (shared/engineEval.ts). It is CPU-bound and
   * needs Workers Paid; on the Free plan (10ms CPU) it stays off.
   */
  ENGINE_ANALYSIS?: string;
  // Web Push (VAPID). Absent means the notify path is skipped, not an error.
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  /** R2 bucket for the weekly D1 snapshot. Absent means the backup step is skipped. */
  BACKUPS?: R2BucketBinding;
}

/** Just the R2 surface the backup uses. */
interface R2BucketBinding {
  put(
    key: string,
    value: string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  list(options?: { prefix?: string }): Promise<{ objects: { key: string }[] }>;
  delete(key: string): Promise<unknown>;
}

/** Minimal shape of the Workers execution context (no workers-types here). */
interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

interface RateLimitBinding {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

const SESSION_COOKIE_NAME = 'wc_cf_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Pushes "your weekly report is ready" to every device the user registered.
 *
 * Best effort by design: a push failure must never fail the report that already exists.
 * Dead endpoints (410/404) are deleted so the next send skips them.
 */
async function notifyWeeklyReport(
  env: Env,
  userId: string,
  payload: { title: string; body: string; url: string },
): Promise<void> {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return;

  const keys: VapidKeys = {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT || 'mailto:admin@survivalos.app',
  };

  const rows = await env.DB.prepare(
    'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?',
  )
    .bind(userId)
    .all<{ id: string; endpoint: string; p256dh: string; auth: string }>();

  for (const row of rows.results ?? []) {
    try {
      const result = await sendWebPush(
        fetch,
        { endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth },
        payload,
        keys,
      );
      if (result.gone) {
        await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(row.id).run();
      } else if (result.ok) {
        await env.DB.prepare('UPDATE push_subscriptions SET last_success_at = ? WHERE id = ?')
          .bind(Date.now(), row.id)
          .run();
      } else {
        console.warn(`[push] ${result.status} for subscription ${row.id}`);
      }
    } catch (err) {
      console.warn(
        `[push] failed for subscription ${row.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

function hexFromBytes(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// Explicit ArrayBuffer (not ArrayBufferLike) so the result is accepted as a
// BufferSource by WebCrypto under TypeScript's generic Uint8Array.
function bytesFromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return hexFromBytes(new Uint8Array(digest));
}

async function hashPasswordWebCrypto(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2_sha256$100000$${hexFromBytes(salt)}$${hexFromBytes(new Uint8Array(derived))}`;
}

async function verifyPasswordWebCrypto(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = parseInt(parts[1], 10);
  const salt = bytesFromHex(parts[2]);
  const expected = bytesFromHex(parts[3]);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    expected.length * 8
  );
  return constantTimeEqual(new Uint8Array(derived), expected);
}

function jsonResp(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(extraHeaders || {}),
    },
  });
}

function parseSessionToken(req: Request): string | null {
  const auth = req.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ')) {
    const t = auth.slice(7).trim();
    if (t.length >= 24) return t;
  }
  const cookie = req.headers.get('Cookie') || '';
  for (const part of cookie.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === SESSION_COOKIE_NAME) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

function verifyMutationCsrf(req: Request): boolean {
  if (req.headers.get('X-Requested-With') === 'WizardChess') return true;
  const origin = req.headers.get('Origin');
  const host = req.headers.get('Host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function buildSessionCookie(token: string, maxAgeSec: number): string {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`;
}

async function getAuthenticatedUser(req: Request, env: Env) {
  const token = parseSessionToken(req);
  if (token) {
    const tokenHash = await sha256Hex(token);
    const now = Date.now();
    const row = await env.DB.prepare(
      `SELECT u.id, u.username, u.email, u.chesscom_username, u.lichess_username, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
      .bind(tokenHash, now)
      .first<any>();
    if (row) {
      return {
        id: String(row.id),
        username: String(row.username),
        email: String(row.email),
        chessComUsername: String(row.chesscom_username || ''),
        lichessUsername: String(row.lichess_username || ''),
        createdAt: Number(row.created_at || 0),
        tokenHash,
      };
    }
  }
  return null;
}

function mapMistakeCardRow(row: Record<string, unknown>): MistakeCard {
  return {
    id: String(row.id),
    source: row.source === 'chesscom' || row.source === 'lichess' ? row.source : 'site',
    sourceGameId: String(row.source_game_id || ''),
    ply: Number(row.ply || 1),
    fen: String(row.fen || ''),
    playerColor: row.player_color === 'b' ? 'b' : 'w',
    playedUci: String(row.played_uci || ''),
    bestUci: String(row.best_uci || ''),
    playedSan: String(row.played_san || ''),
    bestSan: String(row.best_san || ''),
    evalBeforeCp:
      row.eval_before_cp === null || row.eval_before_cp === undefined ? null : Number(row.eval_before_cp),
    evalAfterCp:
      row.eval_after_cp === null || row.eval_after_cp === undefined ? null : Number(row.eval_after_cp),
    winLossPct: Number(row.win_loss_pct || 0),
    phase: row.phase === 'opening' || row.phase === 'endgame' ? row.phase : 'middlegame',
    openingName: String(row.opening_name || ''),
    aiElo: Number(row.ai_elo || 1400),
    note: String(row.note || ''),
    easeFactor: Number(row.ease_factor ?? 2.5),
    intervalDays: Number(row.interval_days ?? 0),
    repetitions: Number(row.repetitions ?? 0),
    lapses: Number(row.lapses ?? 0),
    nextReviewAt: Number(row.next_review_at || 0),
    lastReviewedAt:
      row.last_reviewed_at === null || row.last_reviewed_at === undefined
        ? null
        : Number(row.last_reviewed_at),
    createdAt: Number(row.created_at || 0),
  };
}

function rateLimitedResponse(retryAfterSec = 60): Response {
  return jsonResp({ error: 'RATE_LIMITED', retryAfterSec }, 429, {
    'Retry-After': String(retryAfterSec),
  });
}

/**
 * Returns true when the request must be rejected. A limiter failure is treated as
 * "allowed": at this scale, taking auth down because a binding hiccuped is worse
 * than briefly not limiting.
 */
async function rateLimitExceeded(
  binding: RateLimitBinding | undefined,
  key: string,
): Promise<boolean> {
  if (!binding) {
    console.error(`[rate-limit] binding missing for key=${key}`);
    return false;
  }
  try {
    const { success } = await binding.limit({ key });
    return success === false;
  } catch (err) {
    // Fail open for availability, but never silently: a broken limiter must be
    // visible in `wrangler tail`, otherwise rate limiting can be off in production
    // without anyone noticing.
    console.error(
      `[rate-limit] binding call failed for key=${key}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
  }
}

/**
 * Deterministic counter for credential endpoints.
 *
 * The platform binding above is documented as approximate and eventually
 * consistent, and in production a 30-request burst still returned success=true for
 * every call — so it cannot be the only defence for login/registration. This one
 * does an atomic UPSERT in D1 and reads the value back, which is exact at the cost
 * of two queries per attempt (acceptable: auth traffic is tiny).
 */
async function dbRateLimited(
  env: Env,
  bucket: string,
  limit: number,
  windowMs: number,
): Promise<boolean> {
  const windowStart = Math.floor(Date.now() / windowMs) * windowMs;
  try {
    await env.DB.prepare(
      `INSERT INTO rate_limit_counters (bucket, window_start, count)
       VALUES (?, ?, 1)
       ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1`,
    )
      .bind(bucket, windowStart)
      .run();

    const row = await env.DB.prepare(
      'SELECT count FROM rate_limit_counters WHERE bucket = ? AND window_start = ?',
    )
      .bind(bucket, windowStart)
      .first<{ count: number }>();

    // Opportunistic cleanup so the table cannot grow forever.
    if (Math.random() < 0.01) {
      await env.DB.prepare('DELETE FROM rate_limit_counters WHERE window_start < ?')
        .bind(windowStart - 86_400_000)
        .run();
    }

    return Number(row?.count ?? 0) > limit;
  } catch (err) {
    // Same fail-open policy as the binding, but loud.
    console.error(
      `[rate-limit] db counter failed for ${bucket}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
  }
}

/**
 * Caps how many players one cron invocation handles. Sequential generation is
 * fine at this scale, but an unbounded loop would eventually outlive the cron
 * budget; the cap keeps a bad day bounded and the rest rolls into the next run.
 */
function cronUserLimit(raw: string | undefined): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return 10;
  return Math.min(25, Math.max(1, Math.trunc(parsed)));
}

/** The subset of env that LLM configuration reads, in one place. */
/**
 * Server-side engine analysis is CPU-bound (tens of ms per position at the shallowest
 * useful depth) and the Worker may be on the Free plan (10ms CPU per invocation), where
 * running it would turn every report into a 1102. It is therefore opt-in via a var.
 */
function engineOptions(env: Env): Record<string, never> | undefined {
  const flag = String(env.ENGINE_ANALYSIS ?? '').trim().toLowerCase();
  return flag === 'on' || flag === '1' || flag === 'true' ? {} : undefined;
}

function llmEnv(env: Env): Record<string, string | undefined> {
  return {
    LLM_API_KEY: env.LLM_API_KEY,
    LLM_BASE_URL: env.LLM_BASE_URL,
    LLM_MODEL: env.LLM_MODEL,
    LLM_TIMEOUT_MS: env.LLM_TIMEOUT_MS,
    LLM_API_KEY_ZH: env.LLM_API_KEY_ZH,
    LLM_BASE_URL_ZH: env.LLM_BASE_URL_ZH,
    LLM_MODEL_ZH: env.LLM_MODEL_ZH,
    LLM_API_KEY_EN: env.LLM_API_KEY_EN,
    LLM_BASE_URL_EN: env.LLM_BASE_URL_EN,
    LLM_MODEL_EN: env.LLM_MODEL_EN,
  };
}

interface IngestSummary {
  months: string[];
  requests: number;
  fetched: number;
  inserted: number;
  skipped: number;
}

/**
 * Imports one player's recent chess.com games into `external_games`.
 *
 * Idempotent by construction: the table is keyed on (source, external_id) and the
 * insert uses ON CONFLICT DO NOTHING, so a repeated or overlapping run adds nothing.
 * Inserted counts come from a before/after COUNT rather than per-statement metadata,
 * because D1's per-statement result shape differs from the local node:sqlite one.
 */
async function ingestChessComGames(
  env: Env,
  userId: string,
  username: string,
): Promise<IngestSummary> {
  const stats = await env.DB.prepare(
    `SELECT COUNT(*) AS n, MAX(end_time) AS last
       FROM external_games
      WHERE user_id = ? AND source = 'chesscom'`,
  )
    .bind(userId)
    .first<{ n: number; last: number | null }>();

  const before = Number(stats?.n ?? 0);

  const result = await fetchRecentGames(fetch, username, {
    now: new Date(),
    lastSyncedEndTimeMs: stats?.last ?? null,
  });

  const ingestedAt = Date.now();
  for (const game of result.games) {
    await env.DB.prepare(
      `INSERT INTO external_games
         (source, external_id, user_id, end_time, time_class, player_color, result,
          player_rating, opponent_rating, pgn, ingested_at)
       VALUES ('chesscom', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(source, external_id) DO NOTHING`,
    )
      .bind(
        game.externalId,
        userId,
        game.endTime,
        game.timeClass,
        game.playerColor,
        game.result,
        game.playerRating,
        game.opponentRating,
        game.pgn,
        ingestedAt,
      )
      .run();
  }

  const afterRow = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM external_games WHERE user_id = ? AND source = 'chesscom'`,
  )
    .bind(userId)
    .first<{ n: number }>();

  const inserted = Number(afterRow?.n ?? 0) - before;

  return {
    months: result.months,
    requests: result.requestCount,
    fetched: result.games.length,
    inserted,
    skipped: result.games.length - inserted,
  };
}

async function ingestLichessGames(
  env: Env,
  userId: string,
  username: string,
): Promise<{ requests: number; fetched: number; inserted: number; skipped: number; sinceMs: number }> {
  const stats = await env.DB.prepare(
    `SELECT COUNT(*) AS n, MAX(end_time) AS last
       FROM external_games
      WHERE user_id = ? AND source = 'lichess'`,
  )
    .bind(userId)
    .first<{ n: number; last: number | null }>();

  const before = Number(stats?.n ?? 0);

  const result = await fetchLichessRecentGames(fetch, username, {
    now: new Date(),
    lastSyncedEndTimeMs: stats?.last ?? null,
  });

  const ingestedAt = Date.now();
  for (const game of result.games) {
    await env.DB.prepare(
      `INSERT INTO external_games
         (source, external_id, user_id, end_time, time_class, player_color, result,
          player_rating, opponent_rating, pgn, ingested_at)
       VALUES ('lichess', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(source, external_id) DO NOTHING`,
    )
      .bind(
        game.externalId,
        userId,
        game.endTime,
        game.timeClass,
        game.playerColor,
        game.result,
        game.playerRating,
        game.opponentRating,
        game.pgn,
        ingestedAt,
      )
      .run();
  }

  const afterRow = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM external_games WHERE user_id = ? AND source = 'lichess'`,
  )
    .bind(userId)
    .first<{ n: number }>();

  const inserted = Number(afterRow?.n ?? 0) - before;
  return {
    requests: result.requestCount,
    fetched: result.games.length,
    inserted,
    skipped: result.games.length - inserted,
    sinceMs: result.sinceMs,
  };
}

interface GameRow {
  source?: string;
  external_id: string;
  end_time: number;
  time_class: string;
  player_color: string;
  result: string;
  player_rating: number | null;
  opponent_rating: number | null;
  pgn: string;
}

function toStoredGame(row: GameRow): StoredGame {
  return {
    source: row.source === 'lichess' ? 'lichess' : 'chesscom',
    externalId: String(row.external_id),
    endTime: Number(row.end_time),
    timeClass: String(row.time_class),
    playerColor: row.player_color === 'black' ? 'black' : 'white',
    result: row.result === 'win' ? 'win' : row.result === 'loss' ? 'loss' : 'draw',
    playerRating: row.player_rating === null ? null : Number(row.player_rating),
    opponentRating: row.opponent_rating === null ? null : Number(row.opponent_rating),
    pgn: String(row.pgn),
  };
}

/**
 * D1-binding implementation of the weekly-report store. Mirrors
 * server/weeklyStore.ts; the orchestration, prompting and validation are shared.
 */
function createWorkerWeeklyStore(db: D1Database): WeeklyStore {
  return {
    async loadGames(userId, fromMs, toMs) {
      const rows = await db
        .prepare(
          `SELECT source, external_id, end_time, time_class, player_color, result,
                  player_rating, opponent_rating, pgn
             FROM external_games
            WHERE user_id = ? AND source IN ('chesscom', 'lichess')
              AND end_time >= ? AND end_time < ?
            ORDER BY end_time ASC`,
        )
        .bind(userId, fromMs, toMs)
        .all<GameRow>();
      return rows.results.map(toStoredGame);
    },

    async loadSiteMatches(userId, fromMs, toMs) {
      const rows = await db
        .prepare(
          `SELECT id, timestamp, player_color, result, ai_elo, payload_json
             FROM match_records
            WHERE user_id = ? AND timestamp >= ? AND timestamp < ?
            ORDER BY timestamp ASC`,
        )
        .bind(userId, fromMs, toMs)
        .all<SiteMatchRow>();
      return rows.results.map(toSiteMatch);
    },

    async loadMistakeSummary(userId, fromMs, toMs) {
      const rows = await db
        .prepare(
          `SELECT phase, win_loss_pct, created_at, next_review_at, last_reviewed_at
             FROM mistake_cards
            WHERE user_id = ?`,
        )
        .bind(userId)
        .all<{
          phase: string;
          win_loss_pct: number;
          created_at: number;
          next_review_at: number;
          last_reviewed_at: number | null;
        }>();
      const byPhase = { opening: 0, middlegame: 0, endgame: 0 };
      let harvestedCount = 0;
      let winLossSum = 0;
      let dueCount = 0;
      let reviewedThisWeek = 0;
      const now = Date.now();
      for (const r of rows.results) {
        const created = Number(r.created_at || 0);
        if (created >= fromMs && created < toMs) {
          harvestedCount += 1;
          winLossSum += Number(r.win_loss_pct || 0);
          if (r.phase === 'opening' || r.phase === 'middlegame' || r.phase === 'endgame') {
            byPhase[r.phase] += 1;
          }
        }
        if (Number(r.next_review_at || 0) <= now) dueCount += 1;
        const reviewed = r.last_reviewed_at === null ? null : Number(r.last_reviewed_at);
        if (reviewed !== null && reviewed >= fromMs && reviewed < toMs) reviewedThisWeek += 1;
      }
      return {
        harvestedCount,
        byPhase,
        avgWinLossPct: harvestedCount > 0 ? Number((winLossSum / harvestedCount).toFixed(1)) : null,
        dueCount,
        reviewedThisWeek,
      };
    },

    async saveReport(input) {
      const now = Date.now();
      await db
        .prepare(
          `INSERT INTO weekly_reports
             (id, user_id, week_start, source, facts_json, report_json, model, prompt_version,
              tokens_in, tokens_out, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, week_start) DO UPDATE SET
             source = excluded.source,
             facts_json = excluded.facts_json,
             report_json = excluded.report_json,
             model = excluded.model,
             prompt_version = excluded.prompt_version,
             tokens_in = excluded.tokens_in,
             tokens_out = excluded.tokens_out`,
        )
        .bind(
          crypto.randomUUID(),
          input.userId,
          input.weekStart,
          input.source,
          JSON.stringify(input.facts),
          JSON.stringify(input.report),
          input.model,
          input.promptVersion,
          input.tokensIn,
          input.tokensOut,
          now,
        )
        .run();

      const row = await db
        .prepare('SELECT id FROM weekly_reports WHERE user_id = ? AND week_start = ?')
        .bind(input.userId, input.weekStart)
        .first<{ id: string }>();
      return { reportId: String(row?.id ?? '') };
    },

    async savePlanItems(reportId, userId, weekStart, items: PlanItem[]) {
      await db
        .prepare('DELETE FROM weekly_plan_items WHERE user_id = ? AND week_start = ?')
        .bind(userId, weekStart)
        .run();

      for (const [position, item] of items.entries()) {
        await db
          .prepare(
            `INSERT INTO weekly_plan_items
               (id, report_id, user_id, week_start, position, kind, title, detail, target_ref, target_value)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            reportId,
            userId,
            weekStart,
            position,
            item.kind,
            item.title,
            item.detail,
            item.targetRef,
            item.targetValue,
          )
          .run();
      }
    },

    async markRun(userId, weekStart, status: RunStatus, error) {
      const now = Date.now();
      const bump = status === 'failed' ? 1 : 0;
      await db
        .prepare(
          `INSERT INTO weekly_runs (user_id, week_start, status, attempts, last_error, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, week_start) DO UPDATE SET
             status = excluded.status,
             attempts = weekly_runs.attempts + ?,
             last_error = excluded.last_error,
             updated_at = excluded.updated_at`,
        )
        .bind(userId, weekStart, status, bump, error ?? null, now, now, bump)
        .run();
    },
  };
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response('Not Found', { status: 404 });
    }

    const method = request.method.toUpperCase();

    // Rate limiting runs before CSRF, and only for mutations: reads are cheap and a
    // page load legitimately hits /api/auth/me several times.
    if (method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE') {
      const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';

      if (url.pathname.startsWith('/api/auth/')) {
        // Two independent checks: the platform binding (cheap, may fail open) and a
        // deterministic D1 counter. The binding alone was observed to allow a
        // 30-request burst in production, which is useless against credential
        // stuffing.
        if (await rateLimitExceeded(env.AUTH_RATE_LIMITER, `ip:${clientIp}`)) {
          return rateLimitedResponse();
        }
        if (await dbRateLimited(env, `auth:ip:${clientIp}`, 10, 60_000)) {
          return rateLimitedResponse();
        }
        if (url.pathname === '/api/auth/login') {
          // Per-identifier bucket, so one account cannot be sprayed from many IPs.
          // clone() because the handler below still reads the original body.
          const body = (await request
            .clone()
            .json()
            .catch(() => null)) as { identifier?: unknown } | null;
          const identifier = String(body?.identifier ?? '')
            .trim()
            .toLowerCase();
          if (await rateLimitExceeded(env.AUTH_RATE_LIMITER, `id:${identifier || 'unknown'}`)) {
            return rateLimitedResponse(900);
          }
          if (await dbRateLimited(env, `login:id:${identifier || 'unknown'}`, 5, 900_000)) {
            return rateLimitedResponse(900);
          }
        }
      } else if (
        (url.pathname.startsWith('/api/user/') ||
          url.pathname.startsWith('/api/masters/') ||
          url.pathname.startsWith('/api/coach/')) &&
        (await rateLimitExceeded(env.API_RATE_LIMITER, `ip:${clientIp}`))
      ) {
        return rateLimitedResponse();
      }
    }

    if ((method === 'POST' || method === 'PATCH' || method === 'DELETE') && !verifyMutationCsrf(request)) {
      return jsonResp({ error: 'CSRF_CHECK_FAILED' }, 403);
    }

    if (url.pathname === '/api/health' && method === 'GET') {
      try {
        await env.DB.prepare('SELECT 1 AS ok').first();
        let schemaVersion: string | null = null;
        try {
          const mig = await env.DB.prepare(
            'SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1',
          ).first<{ version?: string }>();
          if (mig?.version) schemaVersion = String(mig.version);
        } catch {
          // Tolerate databases initialized prior to schema_migrations.
        }
        const emailCfg = emailConfigFromEnv({
          EMAIL_API_KEY: env.EMAIL_API_KEY,
          EMAIL_FROM: env.EMAIL_FROM,
          EMAIL_API_URL: env.EMAIL_API_URL,
        });
        return jsonResp({
          ok: true,
          provider: 'cloudflare_d1',
          timestamp: Date.now(),
          llmConfigured: anyLlmConfigured(llmEnv(env)),
          emailConfigured: Boolean(emailCfg),
          schemaVersion,
        });
      } catch {
        return jsonResp({ ok: false, error: 'DB_UNAVAILABLE' }, 503);
      }
    }

    if (url.pathname === '/api/auth/me' && method === 'GET') {
      const user = await getAuthenticatedUser(request, env);
      return jsonResp({
        authenticated: Boolean(user),
        provider: 'cloudflare_d1',
        user: user
          ? {
              id: user.id,
              username: user.username,
              email: user.email,
              chessComUsername: user.chessComUsername,
              lichessUsername: user.lichessUsername,
              createdAt: user.createdAt,
            }
          : null,
      });
    }

    if (url.pathname === '/api/auth/register' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const username = String(body?.username || '').trim();
      const email = String(body?.email || '').trim().toLowerCase();
      const password = String(body?.password || '');
      const chessComUsername = String(body?.chessComUsername || '').trim().toLowerCase().slice(0, 32);
      const rawLichess = String(body?.lichessUsername || '').trim().slice(0, 32);
      const lichessUsername = rawLichess ? validateLichessUsername(rawLichess) : '';

      if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) return jsonResp({ error: 'INVALID_USERNAME' }, 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) {
        return jsonResp({ error: 'INVALID_EMAIL' }, 400);
      }
      if (password.length < 8 || password.length > 128) return jsonResp({ error: 'WEAK_PASSWORD' }, 400);
      if (chessComUsername && !/^[a-z0-9_-]{3,25}$/.test(chessComUsername)) {
        return jsonResp({ error: 'INVALID_CHESSCOM_USERNAME' }, 400);
      }
      if (rawLichess && !lichessUsername) {
        return jsonResp({ error: 'INVALID_LICHESS_USERNAME' }, 400);
      }

      const existing = await env.DB.prepare(
        'SELECT id FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?) LIMIT 1'
      )
        .bind(username, email)
        .first();
      if (existing) return jsonResp({ error: 'ACCOUNT_EXISTS' }, 409);

      const now = Date.now();
      const userId = crypto.randomUUID();
      const passwordHash = await hashPasswordWebCrypto(password);
      await env.DB.prepare(
        'INSERT INTO users (id, username, email, password_hash, chesscom_username, lichess_username, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
        .bind(userId, username, email, passwordHash, chessComUsername, lichessUsername || '', now, now)
        .run();

      const rawToken = hexFromBytes(crypto.getRandomValues(new Uint8Array(32)));
      const tokenHash = await sha256Hex(rawToken);
      await env.DB.prepare(
        'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
      )
        .bind(tokenHash, userId, now + SESSION_TTL_MS, now)
        .run();

      return jsonResp(
        {
          provider: 'cloudflare_d1',
          sessionToken: rawToken,
          user: {
            id: userId,
            username,
            email,
            chessComUsername,
            lichessUsername: lichessUsername || '',
            createdAt: now,
          },
        },
        201,
        { 'Set-Cookie': buildSessionCookie(rawToken, Math.floor(SESSION_TTL_MS / 1000)) }
      );
    }

    if (url.pathname === '/api/auth/login' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const identifier = String(body?.identifier || '').trim();
      const password = String(body?.password || '');
      if (!identifier || !password) return jsonResp({ error: 'INVALID_CREDENTIALS' }, 400);

      const row = await env.DB.prepare(
        'SELECT id, username, email, password_hash, chesscom_username, lichess_username, created_at FROM users WHERE lower(email) = lower(?) OR lower(username) = lower(?) LIMIT 1'
      )
        .bind(identifier, identifier)
        .first<any>();

      if (!row || !(await verifyPasswordWebCrypto(password, String(row.password_hash)))) {
        return jsonResp({ error: 'INVALID_CREDENTIALS' }, 401);
      }

      const now = Date.now();
      const rawToken = hexFromBytes(crypto.getRandomValues(new Uint8Array(32)));
      const tokenHash = await sha256Hex(rawToken);
      await env.DB.prepare(
        'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
      )
        .bind(tokenHash, String(row.id), now + SESSION_TTL_MS, now)
        .run();

      return jsonResp(
        {
          provider: 'cloudflare_d1',
          sessionToken: rawToken,
          user: {
            id: String(row.id),
            username: String(row.username),
            email: String(row.email),
            chessComUsername: String(row.chesscom_username || ''),
            lichessUsername: String(row.lichess_username || ''),
            createdAt: Number(row.created_at || 0),
          },
        },
        200,
        { 'Set-Cookie': buildSessionCookie(rawToken, Math.floor(SESSION_TTL_MS / 1000)) }
      );
    }

    if (url.pathname === '/api/auth/logout' && method === 'POST') {
      const user = await getAuthenticatedUser(request, env);
      if (user) {
        await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(user.tokenHash).run();
      }
      return jsonResp({ ok: true }, 200, { 'Set-Cookie': buildSessionCookie('', 0) });
    }

    if (url.pathname === '/api/auth/forgot' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
      const email = String(body?.email ?? '').trim().toLowerCase();

      const mail = emailConfigFromEnv({
        EMAIL_API_KEY: env.EMAIL_API_KEY,
        EMAIL_FROM: env.EMAIL_FROM,
        EMAIL_API_URL: env.EMAIL_API_URL,
      });
      // Without a provider nobody can receive the link, so say so plainly instead
      // of pretending an email went out.
      if (!mail) return jsonResp({ error: 'EMAIL_NOT_CONFIGURED' }, 503);

      const now = Date.now();
      const user = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        ? await env.DB.prepare('SELECT id, email FROM users WHERE lower(email) = lower(?)')
            .bind(email)
            .first<{ id: string; email: string }>()
        : null;

      if (user) {
        const rawToken = hexFromBytes(crypto.getRandomValues(new Uint8Array(32)));
        const tokenHash = await sha256Hex(rawToken);
        await env.DB.prepare(
          'INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, used_at, created_at) VALUES (?, ?, ?, NULL, ?)',
        )
          .bind(tokenHash, user.id, now + RESET_TTL_MS, now)
          .run();

        const link = resetLink(new URL(request.url).origin, rawToken);
        const message = resetEmail(env.DEFAULT_LOCALE === 'en' ? 'en' : 'zh', link);
        try {
          await sendEmail(fetch, mail, { to: user.email, ...message });
        } catch (err) {
          // Never leak delivery details to the caller; log for the operator.
          console.error(`[forgot] send failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // Same response whether or not the address exists: no account enumeration.
      return jsonResp({ ok: true }, 202);
    }

    if (url.pathname === '/api/auth/reset' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as
        | { token?: unknown; password?: unknown }
        | null;
      const token = String(body?.token ?? '').trim();
      const password = String(body?.password ?? '');
      if (!token || password.length < 8 || password.length > 128) {
        return jsonResp({ error: 'INVALID_RESET' }, 400);
      }

      const tokenHash = await sha256Hex(token);
      const row = await env.DB.prepare(
        'SELECT user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?',
      )
        .bind(tokenHash)
        .first<{ user_id: string; expires_at: number; used_at: number | null }>();

      if (!row || row.used_at !== null || Number(row.expires_at) < Date.now()) {
        return jsonResp({ error: 'INVALID_RESET' }, 400);
      }

      const now = Date.now();
      const passwordHash = await hashPasswordWebCrypto(password);
      await env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
        .bind(passwordHash, now, row.user_id)
        .run();
      await env.DB.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE token_hash = ?')
        .bind(now, tokenHash)
        .run();
      // A reset must not leave old sessions alive.
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.user_id).run();

      return jsonResp({ ok: true });
    }

    // All /api/user/* routes require verified authentication
    const authUser = await getAuthenticatedUser(request, env);
    if (!authUser) {
      return jsonResp({ error: 'UNAUTHORIZED' }, 401);
    }

    if (url.pathname === '/api/user/sync' && method === 'GET') {
      const matchRows = await env.DB.prepare(
        'SELECT payload_json FROM match_records WHERE user_id = ? ORDER BY timestamp DESC LIMIT 50'
      )
        .bind(authUser.id)
        .all<any>();
      const badgeRows = await env.DB.prepare(
        'SELECT badge_id, unlocked_at, elo FROM unlocked_badges WHERE user_id = ? ORDER BY unlocked_at ASC'
      )
        .bind(authUser.id)
        .all<any>();
      const coachRow = await env.DB.prepare(
        'SELECT report_json FROM coach_reports WHERE user_id = ? LIMIT 1'
      )
        .bind(authUser.id)
        .first<any>();

      const matches = (matchRows.results || [])
        .map((r) => {
          try {
            return JSON.parse(String(r.payload_json));
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      const badges = (badgeRows.results || []).map((b) => ({
        id: String(b.badge_id),
        unlockedAt: Number(b.unlocked_at),
        elo: Number(b.elo),
      }));
      let coachReport = null;
      if (coachRow?.report_json) {
        try {
          const parsed = JSON.parse(String(coachRow.report_json));
          const parsedUser =
            typeof parsed?.username === 'string' ? parsed.username.trim().toLowerCase() : '';
          const boundUser = String(authUser.chessComUsername || '').trim().toLowerCase();
          if (parsed && (!boundUser || !parsedUser || parsedUser === boundUser)) {
            coachReport = { ...parsed, ownerUserId: authUser.id };
          }
        } catch {
          coachReport = null;
        }
      }
      return jsonResp({
        provider: 'cloudflare_d1',
        user: {
          id: authUser.id,
          username: authUser.username,
          email: authUser.email,
          chessComUsername: authUser.chessComUsername,
          lichessUsername: authUser.lichessUsername,
          createdAt: authUser.createdAt,
        },
        matches,
        badges,
        coachReport,
      });
    }

    if (url.pathname === '/api/user/matches' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as any;
      const list = Array.isArray(body?.matches) ? body.matches.slice(0, 50) : body?.match ? [body.match] : [];
      for (const m of list) {
        if (!m || typeof m.id !== 'string') continue;
        const ownedMatch = { ...m, ownerUserId: authUser.id };
        await env.DB.prepare(
          `INSERT INTO match_records (id, user_id, timestamp, result, player_color, ai_elo, payload_json)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, id) DO UPDATE SET
             timestamp = excluded.timestamp,
             result = excluded.result,
             player_color = excluded.player_color,
             ai_elo = excluded.ai_elo,
             payload_json = excluded.payload_json`
        )
          .bind(
            String(m.id).slice(0, 80),
            authUser.id,
            Number(m.timestamp || Date.now()),
            String(m.result || 'draw').slice(0, 16),
            String(m.playerColor || 'w').slice(0, 4),
            Number(m.aiElo || 1200),
            JSON.stringify(ownedMatch)
          )
          .run();
      }
      return jsonResp({ ok: true, count: list.length });
    }

    if (url.pathname === '/api/user/matches' && method === 'DELETE') {
      await env.DB.prepare('DELETE FROM match_records WHERE user_id = ?').bind(authUser.id).run();
      return jsonResp({ ok: true });
    }

    if (url.pathname === '/api/user/matches/pgn' && method === 'GET') {
      const from = Number(url.searchParams.get('from'));
      const to = Number(url.searchParams.get('to'));
      // Bounded window: the export is a per-week download, not a full archive dump.
      if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 40 * 86_400_000) {
        return jsonResp({ error: 'INVALID_RANGE' }, 400);
      }

      const rows = await env.DB.prepare(
        `SELECT id, timestamp, player_color, result, ai_elo, payload_json
           FROM match_records
          WHERE user_id = ? AND timestamp >= ? AND timestamp < ?
          ORDER BY timestamp ASC`,
      )
        .bind(authUser.id, from, to)
        .all<SiteMatchRow>();

      const pgn = rowsToPgn(rows.results);
      if (!pgn) return jsonResp({ error: 'NO_EXPORTABLE_GAMES' }, 404);

      const day = new Date(from).toISOString().slice(0, 10);
      return new Response(pgn, {
        headers: {
          'content-type': 'application/x-chess-pgn; charset=utf-8',
          'content-disposition': `attachment; filename="survivalos-chess-${day}.pgn"`,
          'cache-control': 'no-store',
        },
      });
    }

    if (url.pathname === '/api/user/badges' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as any;
      const list = Array.isArray(body?.badges) ? body.badges.slice(0, 32) : [];
      for (const b of list) {
        if (!b || typeof b.id !== 'string') continue;
        await env.DB.prepare(
          `INSERT INTO unlocked_badges (user_id, badge_id, unlocked_at, elo)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, badge_id) DO NOTHING`
        )
          .bind(authUser.id, String(b.id).slice(0, 64), Number(b.unlockedAt || Date.now()), Number(b.elo || 1200))
          .run();
      }
      return jsonResp({ ok: true });
    }

    if (url.pathname === '/api/user/coach-report' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as any;
      const report = body?.report;
      const chessComUsername =
        report && typeof report.username === 'string'
          ? report.username.trim().toLowerCase().slice(0, 32)
          : '';
      if (!report || !/^[a-z0-9_-]{3,25}$/.test(chessComUsername)) {
        return jsonResp({ error: 'INVALID_REPORT' }, 400);
      }
      const now = Date.now();
      const boundReport = {
        ...report,
        username: chessComUsername,
        ownerUserId: authUser.id,
      };
      await env.DB.prepare(
        `INSERT INTO coach_reports (user_id, chesscom_username, updated_at, report_json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           chesscom_username = excluded.chesscom_username,
           updated_at = excluded.updated_at,
           report_json = excluded.report_json`
      )
        .bind(authUser.id, chessComUsername, now, JSON.stringify(boundReport))
        .run();
      if (authUser.chessComUsername.trim().toLowerCase() !== chessComUsername) {
        await env.DB.prepare('UPDATE users SET chesscom_username = ?, updated_at = ? WHERE id = ?')
          .bind(chessComUsername, now, authUser.id)
          .run();
      }
      return jsonResp({ ok: true, chessComUsername });
    }

    if (url.pathname === '/api/user/coach-report' && method === 'DELETE') {
      await env.DB.prepare('DELETE FROM coach_reports WHERE user_id = ?').bind(authUser.id).run();
      return jsonResp({ ok: true });
    }

    if (url.pathname === '/api/user/profile' && method === 'PATCH') {
      const body = (await request.json().catch(() => null)) as {
        chessComUsername?: unknown;
        lichessUsername?: unknown;
      } | null;

      const hasChessCom = body?.chessComUsername !== undefined;
      const hasLichess = body?.lichessUsername !== undefined;

      let chessComUsername = String(authUser.chessComUsername || '').trim().toLowerCase();
      if (hasChessCom) {
        chessComUsername = String(body?.chessComUsername || '').trim().toLowerCase().slice(0, 32);
        if (chessComUsername && !/^[a-z0-9_-]{3,25}$/.test(chessComUsername)) {
          return jsonResp({ error: 'INVALID_CHESSCOM_USERNAME' }, 400);
        }
      }

      let lichessUsername = String(authUser.lichessUsername || '').trim().toLowerCase();
      if (hasLichess) {
        const rawLichess = String(body?.lichessUsername || '').trim().slice(0, 32);
        if (!rawLichess) {
          lichessUsername = '';
        } else {
          const validated = validateLichessUsername(rawLichess);
          if (!validated) return jsonResp({ error: 'INVALID_LICHESS_USERNAME' }, 400);
          lichessUsername = validated;
        }
      }

      const prevChessCom = String(authUser.chessComUsername || '').trim().toLowerCase();
      await env.DB.prepare(
        'UPDATE users SET chesscom_username = ?, lichess_username = ?, updated_at = ? WHERE id = ?'
      )
        .bind(chessComUsername, lichessUsername, Date.now(), authUser.id)
        .run();

      let coachReportCleared = false;
      if (hasChessCom) {
        if (!chessComUsername) {
          await env.DB.prepare('DELETE FROM coach_reports WHERE user_id = ?').bind(authUser.id).run();
          coachReportCleared = true;
        } else if (prevChessCom !== chessComUsername) {
          await env.DB.prepare(
            'DELETE FROM coach_reports WHERE user_id = ? AND lower(chesscom_username) != lower(?)'
          )
            .bind(authUser.id, chessComUsername)
            .run();
          coachReportCleared = true;
        }
      }

      return jsonResp({ ok: true, chessComUsername, lichessUsername, coachReportCleared });
    }

    if (url.pathname === '/api/user/preferences' && method === 'GET') {
      const row = await env.DB.prepare('SELECT * FROM user_preferences WHERE user_id = ?')
        .bind(authUser.id)
        .first<PreferenceRow & { updated_at?: number }>();
      const prefs = normalizePreferences(row);
      return jsonResp({
        ...prefs,
        updatedAt: row?.updated_at ? Number(row.updated_at) : null,
      });
    }

    if (url.pathname === '/api/user/preferences' && method === 'PATCH') {
      const body = await request.json().catch(() => null);
      const existing = await env.DB.prepare('SELECT * FROM user_preferences WHERE user_id = ?')
        .bind(authUser.id)
        .first<PreferenceRow>();
      const result = applyPreferencePatch(body, existing);
      if (!result.ok) return jsonResp({ error: result.error }, 400);

      const now = Date.now();
      await env.DB.prepare(UPSERT_PREFERENCES_SQL)
        .bind(...preferenceParams(authUser.id, result.value, now))
        .run();

      return jsonResp({
        ok: true,
        ...result.value,
        updatedAt: now,
      });
    }

    if (url.pathname === '/api/user/chesscom/sync' && method === 'POST') {
      const authUser = await getAuthenticatedUser(request, env);
      if (!authUser) return jsonResp({ error: 'UNAUTHORIZED' }, 401);

      const username = authUser.chessComUsername.trim().toLowerCase();
      if (!username) return jsonResp({ error: 'CHESSCOM_USERNAME_MISSING' }, 400);

      try {
        const summary = await ingestChessComGames(env, authUser.id, username);
        return jsonResp({ ok: true, username, ...summary });
      } catch (err) {
        if (err instanceof ChessComError) {
          if (err.code === 'not_found') return jsonResp({ error: 'CHESSCOM_USER_NOT_FOUND' }, 404);
          if (err.code === 'rate_limited') return jsonResp({ error: 'CHESSCOM_RATE_LIMITED' }, 429);
          return jsonResp({ error: 'CHESSCOM_UPSTREAM_ERROR' }, 502);
        }
        return jsonResp({ error: 'CHESSCOM_SYNC_FAILED' }, 500);
      }
    }

    if (url.pathname === '/api/user/lichess/sync' && method === 'POST') {
      const username = authUser.lichessUsername.trim().toLowerCase();
      if (!username) return jsonResp({ error: 'LICHESS_USERNAME_MISSING' }, 400);

      try {
        const summary = await ingestLichessGames(env, authUser.id, username);
        return jsonResp({ ok: true, username, ...summary });
      } catch (err) {
        if (err instanceof LichessError) {
          if (err.code === 'not_found') return jsonResp({ error: 'LICHESS_USER_NOT_FOUND' }, 404);
          if (err.code === 'rate_limited') return jsonResp({ error: 'LICHESS_RATE_LIMITED' }, 429);
          return jsonResp({ error: 'LICHESS_UPSTREAM_ERROR' }, 502);
        }
        return jsonResp({ error: 'LICHESS_SYNC_FAILED' }, 500);
      }
    }

    if (url.pathname === '/api/user/external-games' && method === 'GET') {
      const rawSource = String(url.searchParams.get('source') || '').trim().toLowerCase();
      const rawLimit = Number(url.searchParams.get('limit'));
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(50, Math.trunc(rawLimit)))
        : 24;
      const filterBySource = rawSource === 'chesscom' || rawSource === 'lichess';
      const stmt = filterBySource
        ? env.DB.prepare(
            `SELECT source, external_id, end_time, time_class, player_color, result,
                    player_rating, opponent_rating, pgn
               FROM external_games
              WHERE user_id = ? AND source = ?
              ORDER BY end_time DESC
              LIMIT ?`,
          ).bind(authUser.id, rawSource, limit)
        : env.DB.prepare(
            `SELECT source, external_id, end_time, time_class, player_color, result,
                    player_rating, opponent_rating, pgn
               FROM external_games
              WHERE user_id = ? AND source IN ('chesscom', 'lichess')
              ORDER BY end_time DESC
              LIMIT ?`,
          ).bind(authUser.id, limit);
      const rows = await stmt.all<any>();
      return jsonResp({
        games: rows.results.map((r: any) => ({
          source: r.source === 'lichess' ? 'lichess' : 'chesscom',
          externalId: String(r.external_id),
          endTime: Number(r.end_time),
          timeClass: String(r.time_class),
          playerColor: r.player_color === 'black' ? 'black' : 'white',
          result: r.result === 'win' ? 'win' : r.result === 'loss' ? 'loss' : 'draw',
          playerRating: r.player_rating === null ? null : Number(r.player_rating),
          opponentRating: r.opponent_rating === null ? null : Number(r.opponent_rating),
          pgn: String(r.pgn),
        })),
      });
    }

    if (url.pathname === '/api/user/mistakes' && method === 'GET') {
      const rows = await env.DB.prepare(
        `SELECT id, source, source_game_id, ply, fen, player_color, played_uci, best_uci,
                played_san, best_san, eval_before_cp, eval_after_cp, win_loss_pct, phase,
                opening_name, ai_elo, note, ease_factor, interval_days, repetitions, lapses,
                next_review_at, last_reviewed_at, created_at
           FROM mistake_cards
          WHERE user_id = ?
          ORDER BY next_review_at ASC, created_at DESC
          LIMIT 200`,
      )
        .bind(authUser.id)
        .all<Record<string, unknown>>();
      const cards = rows.results.map(mapMistakeCardRow);
      return jsonResp({ cards, stats: summarizeMistakeCards(cards) });
    }

    if (url.pathname === '/api/user/mistakes' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as {
        cards?: unknown[];
        card?: unknown;
      } | null;
      const rawList = Array.isArray(body?.cards)
        ? body.cards.slice(0, 30)
        : body?.card
        ? [body.card]
        : [];
      if (rawList.length === 0) return jsonResp({ error: 'NO_VALID_CARDS' }, 400);

      const beforeRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM mistake_cards WHERE user_id = ?')
        .bind(authUser.id)
        .first<{ n: number }>();
      const before = Number(beforeRow?.n ?? 0);
      const now = Date.now();
      let validCount = 0;

      for (const raw of rawList) {
        const card = sanitizeMistakeCardInput(raw);
        if (!card) continue;
        validCount += 1;
        await env.DB.prepare(
          `INSERT INTO mistake_cards
             (id, user_id, source, source_game_id, ply, fen, player_color, played_uci, best_uci,
              played_san, best_san, eval_before_cp, eval_after_cp, win_loss_pct, phase,
              opening_name, ai_elo, note, ease_factor, interval_days, repetitions, lapses,
              next_review_at, last_reviewed_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 2.5, 0, 0, 0, ?, NULL, ?)
           ON CONFLICT(user_id, source, source_game_id, ply) DO NOTHING`,
        )
          .bind(
            crypto.randomUUID(),
            authUser.id,
            card.source,
            card.sourceGameId,
            card.ply,
            card.fen,
            card.playerColor,
            card.playedUci,
            card.bestUci,
            card.playedSan || '',
            card.bestSan || '',
            card.evalBeforeCp ?? null,
            card.evalAfterCp ?? null,
            card.winLossPct,
            card.phase,
            card.openingName || '',
            card.aiElo ?? 1400,
            card.note || '',
            now,
            now,
          )
          .run();
      }
      if (validCount === 0) return jsonResp({ error: 'NO_VALID_CARDS' }, 400);

      const rows = await env.DB.prepare(
        `SELECT id, source, source_game_id, ply, fen, player_color, played_uci, best_uci,
                played_san, best_san, eval_before_cp, eval_after_cp, win_loss_pct, phase,
                opening_name, ai_elo, note, ease_factor, interval_days, repetitions, lapses,
                next_review_at, last_reviewed_at, created_at
           FROM mistake_cards
          WHERE user_id = ?
          ORDER BY next_review_at ASC, created_at DESC
          LIMIT 200`,
      )
        .bind(authUser.id)
        .all<Record<string, unknown>>();
      const cards = rows.results.map(mapMistakeCardRow);
      const saved = Math.max(0, cards.length - before);
      return jsonResp({ ok: true, saved, cards, stats: summarizeMistakeCards(cards) }, 201);
    }

    if (url.pathname === '/api/user/mistakes/review' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as {
        cardId?: unknown;
        grade?: unknown;
      } | null;
      const cardId = String(body?.cardId ?? '').trim();
      const grade = body?.grade;
      if (!cardId || !isValidReviewGrade(grade)) {
        return jsonResp({ error: 'INVALID_REVIEW' }, 400);
      }

      const existing = await env.DB.prepare(
        `SELECT id, source, source_game_id, ply, fen, player_color, played_uci, best_uci,
                played_san, best_san, eval_before_cp, eval_after_cp, win_loss_pct, phase,
                opening_name, ai_elo, note, ease_factor, interval_days, repetitions, lapses,
                next_review_at, last_reviewed_at, created_at
           FROM mistake_cards
          WHERE id = ? AND user_id = ?`,
      )
        .bind(cardId, authUser.id)
        .first<Record<string, unknown>>();
      if (!existing) return jsonResp({ error: 'MISTAKE_NOT_FOUND' }, 404);

      const current = mapMistakeCardRow(existing);
      const next = scheduleNextReview(current, grade, Date.now());
      await env.DB.prepare(
        `UPDATE mistake_cards
            SET ease_factor = ?, interval_days = ?, repetitions = ?, lapses = ?,
                next_review_at = ?, last_reviewed_at = ?
          WHERE id = ? AND user_id = ?`,
      )
        .bind(
          next.easeFactor,
          next.intervalDays,
          next.repetitions,
          next.lapses,
          next.nextReviewAt,
          next.lastReviewedAt,
          cardId,
          authUser.id,
        )
        .run();

      return jsonResp({ ok: true, card: { ...current, ...next } });
    }

    if (url.pathname.startsWith('/api/user/mistakes/') && method === 'DELETE') {
      const cardId = decodeURIComponent(url.pathname.slice('/api/user/mistakes/'.length)).trim();
      if (!cardId || cardId.includes('/') || cardId.length > 80) {
        return jsonResp({ error: 'INVALID_MISTAKE_ID' }, 400);
      }
      const existing = await env.DB.prepare(
        'SELECT id FROM mistake_cards WHERE id = ? AND user_id = ?',
      )
        .bind(cardId, authUser.id)
        .first<{ id: string }>();
      if (!existing) return jsonResp({ error: 'MISTAKE_NOT_FOUND' }, 404);
      await env.DB.prepare('DELETE FROM mistake_cards WHERE id = ? AND user_id = ?')
        .bind(cardId, authUser.id)
        .run();
      return jsonResp({ ok: true, deleted: cardId });
    }

    if (url.pathname === '/api/user/export' && method === 'GET') {
      const [prefs, matchRows, badgeRows, externalRows, mistakeRows, reportRows] = await Promise.all([
        env.DB.prepare('SELECT * FROM user_preferences WHERE user_id = ?')
          .bind(authUser.id)
          .first<Record<string, unknown>>(),
        env.DB.prepare(
          'SELECT payload_json FROM match_records WHERE user_id = ? ORDER BY timestamp DESC LIMIT 500'
        )
          .bind(authUser.id)
          .all<{ payload_json: string }>(),
        env.DB.prepare(
          'SELECT badge_id, unlocked_at, elo FROM unlocked_badges WHERE user_id = ? ORDER BY unlocked_at DESC'
        )
          .bind(authUser.id)
          .all<{ badge_id: string; unlocked_at: number; elo: number }>(),
        env.DB.prepare(
          `SELECT source, external_id, end_time, time_class, player_color, result,
                  player_rating, opponent_rating, pgn, ingested_at
             FROM external_games
            WHERE user_id = ?
            ORDER BY end_time DESC
            LIMIT 500`
        )
          .bind(authUser.id)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT id, source, source_game_id, ply, fen, player_color, played_uci, best_uci,
                  played_san, best_san, eval_before_cp, eval_after_cp, win_loss_pct, phase,
                  opening_name, ai_elo, note, ease_factor, interval_days, repetitions, lapses,
                  next_review_at, last_reviewed_at, created_at
             FROM mistake_cards
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 500`
        )
          .bind(authUser.id)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT week_start, source, model, facts_json, report_json, created_at
             FROM weekly_reports
            WHERE user_id = ?
            ORDER BY week_start DESC
            LIMIT 52`
        )
          .bind(authUser.id)
          .all<{ week_start: number; source: string; model: string | null; facts_json: string; report_json: string; created_at: number }>(),
      ]);

      const safeJson = (raw: string) => {
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      };

      const safeFile = authUser.username.replace(/[^a-zA-Z0-9_-]/g, '_') || 'player';
      return jsonResp(
        {
          version: 1,
          exportedAt: Date.now(),
          user: {
            id: authUser.id,
            username: authUser.username,
            email: authUser.email,
            chessComUsername: authUser.chessComUsername,
            lichessUsername: authUser.lichessUsername,
            createdAt: authUser.createdAt,
          },
          preferences: prefs
            ? {
                timezone: String(prefs.timezone || 'Asia/Shanghai'),
                locale: prefs.locale === 'en' ? 'en' : 'zh',
                weeklyReportEnabled: Number(prefs.weekly_report_enabled ?? 1) !== 0,
                trainingDaysPerWeek: Number(prefs.training_days_per_week ?? 3),
              }
            : null,
          matches: matchRows.results.map((r) => safeJson(r.payload_json)).filter(Boolean),
          badges: badgeRows.results.map((r) => ({
            id: r.badge_id,
            unlockedAt: Number(r.unlocked_at),
            elo: Number(r.elo),
          })),
          externalGames: externalRows.results.map((r) => ({
            source: String(r.source),
            externalId: String(r.external_id),
            endTime: Number(r.end_time),
            timeClass: String(r.time_class),
            playerColor: String(r.player_color),
            result: String(r.result),
            playerRating: r.player_rating === null ? null : Number(r.player_rating),
            opponentRating: r.opponent_rating === null ? null : Number(r.opponent_rating),
            pgn: String(r.pgn),
          })),
          mistakes: mistakeRows.results.map(mapMistakeCardRow),
          weeklyReports: reportRows.results.map((r) => ({
            weekStart: Number(r.week_start),
            source: r.source,
            model: r.model,
            createdAt: Number(r.created_at),
            facts: safeJson(r.facts_json),
            report: safeJson(r.report_json),
          })),
        },
        200,
        {
          'Content-Disposition': `attachment; filename="survivalos-chess-export-${safeFile}.json"`,
        }
      );
    }

    if (url.pathname === '/api/user/account' && method === 'DELETE') {
      const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
      const password = String(body?.password ?? '');
      if (!password) return jsonResp({ error: 'PASSWORD_REQUIRED' }, 400);

      const row = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?')
        .bind(authUser.id)
        .first<{ password_hash: string }>();
      if (!row || !(await verifyPasswordWebCrypto(password, String(row.password_hash)))) {
        return jsonResp({ error: 'INVALID_PASSWORD' }, 403);
      }

      await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(authUser.id).run();
      return jsonResp({ ok: true, deleted: true }, 200, {
        'Set-Cookie': buildSessionCookie('', 0),
      });
    }

    // -------------------------------------------------------------------------
    // Web Push: subscription bookkeeping. Sending happens after a report is stored.
    // -------------------------------------------------------------------------
    if (url.pathname === '/api/user/push' && method === 'GET') {
      const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?')
        .bind(authUser.id)
        .first<{ n: number }>();
      return jsonResp({
        configured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
        publicKey: env.VAPID_PUBLIC_KEY || null,
        subscriptions: Number(row?.n ?? 0),
      });
    }

    if (url.pathname === '/api/user/push/subscribe' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as {
        endpoint?: unknown;
        p256dh?: unknown;
        auth?: unknown;
      } | null;

      const endpoint = String(body?.endpoint || '').trim();
      const p256dh = String(body?.p256dh || '').trim();
      const auth = String(body?.auth || '').trim();

      // Shape checks only: the browser produced these values, and a malformed one can
      // only make its own device unreachable.
      if (!/^https:\/\/[^\s]{8,900}$/.test(endpoint)) {
        return jsonResp({ error: 'INVALID_PUSH_ENDPOINT' }, 400);
      }
      if (!/^[A-Za-z0-9_-]{80,120}$/.test(p256dh) || !/^[A-Za-z0-9_-]{20,30}$/.test(auth)) {
        return jsonResp({ error: 'INVALID_PUSH_KEYS' }, 400);
      }

      const now = Date.now();
      const id = crypto.randomUUID();
      // One row per endpoint: re-subscribing on the same device must not duplicate sends.
      await env.DB.prepare(
        `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET
           user_id = excluded.user_id,
           p256dh = excluded.p256dh,
           auth = excluded.auth`,
      )
        .bind(id, authUser.id, endpoint, p256dh, auth, now)
        .run();

      return jsonResp({ ok: true });
    }

    if (url.pathname === '/api/user/push/unsubscribe' && method === 'POST') {
      const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null;
      const endpoint = String(body?.endpoint || '').trim();
      if (endpoint) {
        await env.DB.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?')
          .bind(authUser.id, endpoint)
          .run();
      }
      return jsonResp({ ok: true });
    }


    if (url.pathname === '/api/user/weekly/reports' && method === 'GET') {
      const authUser = await getAuthenticatedUser(request, env);
      if (!authUser) return jsonResp({ error: 'UNAUTHORIZED' }, 401);

      const rows = await env.DB.prepare(
        `SELECT week_start, created_at, report_json, model, source
           FROM weekly_reports
          WHERE user_id = ?
          ORDER BY week_start DESC
          LIMIT 12`,
      )
        .bind(authUser.id)
        .all<{ week_start: number; created_at: number; report_json: string; model: string | null; source: string }>();

      const reports = rows.results.map((row) => {
        let headline = '';
        try {
          headline = String(JSON.parse(String(row.report_json))?.headline ?? '');
        } catch {
          headline = '';
        }
        return {
          weekStart: Number(row.week_start),
          createdAt: Number(row.created_at),
          headline,
          model: row.model,
          source: String(row.source),
        };
      });

      const emailCfg = emailConfigFromEnv({
        EMAIL_API_KEY: env.EMAIL_API_KEY,
        EMAIL_FROM: env.EMAIL_FROM,
        EMAIL_API_URL: env.EMAIL_API_URL,
      });

      return jsonResp({
        reports,
        generationEnabled: anyLlmConfigured(llmEnv(env)),
        emailEnabled: Boolean(emailCfg),
      });
    }

    if (url.pathname === '/api/user/weekly/longitudinal' && method === 'GET') {
      const authUser = await getAuthenticatedUser(request, env);
      if (!authUser) return jsonResp({ error: 'UNAUTHORIZED' }, 401);

      const [reportRows, mistakeRows, externalRows] = await Promise.all([
        env.DB.prepare(
          `SELECT week_start, facts_json
             FROM weekly_reports
            WHERE user_id = ?
            ORDER BY week_start DESC
            LIMIT 12`,
        )
          .bind(authUser.id)
          .all<{ week_start: number; facts_json: string }>(),
        env.DB.prepare(
          `SELECT id, phase, opening_name, source, source_game_id, win_loss_pct,
                  repetitions, last_reviewed_at, created_at
             FROM mistake_cards
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 200`,
        )
          .bind(authUser.id)
          .all<any>(),
        env.DB.prepare(
          `SELECT external_id, source, end_time, result, pgn
             FROM external_games
            WHERE user_id = ?
            ORDER BY end_time DESC
            LIMIT 30`,
        )
          .bind(authUser.id)
          .all<any>(),
      ]);

      const parsedReports: Array<{ weekStart: number; facts: WeeklyFacts }> = [];
      for (const row of reportRows.results) {
        try {
          const facts = JSON.parse(String(row.facts_json)) as WeeklyFacts;
          if (facts && typeof facts === 'object') {
            parsedReports.push({
              weekStart: Number(row.week_start),
              facts: { ...facts, weekStart: Number(row.week_start) },
            });
          }
        } catch {
          // Skip malformed stored JSON gracefully
        }
      }

      const mistakes: CrossWeekMistakeRow[] = mistakeRows.results.map((r: any) => {
        const rawPhase = String(r.phase);
        const phase: 'opening' | 'middlegame' | 'endgame' =
          rawPhase === 'opening' || rawPhase === 'endgame' ? rawPhase : 'middlegame';
        const rawSource = String(r.source);
        const source: 'site' | 'chesscom' | 'lichess' =
          rawSource === 'chesscom' || rawSource === 'lichess' ? rawSource : 'site';
        return {
          id: String(r.id),
          phase,
          openingName: String(r.opening_name ?? ''),
          source,
          sourceGameId: String(r.source_game_id ?? ''),
          winLossPct: Number(r.win_loss_pct ?? 0),
          repetitions: Number(r.repetitions ?? 0),
          lastReviewedAt: r.last_reviewed_at === null ? null : Number(r.last_reviewed_at),
          createdAt: Number(r.created_at ?? 0),
        };
      });

      const externalGames: CrossWeekExternalGameRow[] = externalRows.results.map((g: any) => ({
        externalId: String(g.external_id),
        source: String(g.source) === 'lichess' ? 'lichess' : 'chesscom',
        endTime: Number(g.end_time ?? 0),
        result:
          String(g.result) === 'win'
            ? 'win'
            : String(g.result) === 'loss'
            ? 'loss'
            : 'draw',
        pgn: String(g.pgn ?? ''),
      }));

      const { weeks, summary } = computeLongitudinalRadarSeries(parsedReports);
      const verification = computeCrossWeekVerification({ mistakes, externalGames });

      return jsonResp({ weeks, summary, verification });
    }

    if (url.pathname === '/api/user/weekly/report' && method === 'GET') {
      const authUser = await getAuthenticatedUser(request, env);
      if (!authUser) return jsonResp({ error: 'UNAUTHORIZED' }, 401);

      const requested = Number(url.searchParams.get('weekStart'));
      const hasWeek = Number.isFinite(requested) && requested > 0;

      const row = hasWeek
        ? await env.DB.prepare(
            `SELECT week_start, created_at, source, facts_json, report_json, model
               FROM weekly_reports WHERE user_id = ? AND week_start = ?`,
          )
            .bind(authUser.id, Math.trunc(requested))
            .first<any>()
        : await env.DB.prepare(
            `SELECT week_start, created_at, source, facts_json, report_json, model
               FROM weekly_reports WHERE user_id = ?
               ORDER BY week_start DESC LIMIT 1`,
          )
            .bind(authUser.id)
            .first<any>();

      if (!row) return jsonResp({ error: 'REPORT_NOT_FOUND' }, 404);

      const items = await env.DB.prepare(
        `SELECT id, position, kind, title, detail, target_ref, target_value, status, completed_at
           FROM weekly_plan_items
          WHERE user_id = ? AND week_start = ?
          ORDER BY position ASC`,
      )
        .bind(authUser.id, Number(row.week_start))
        .all<any>();

      return jsonResp({
        weekStart: Number(row.week_start),
        createdAt: Number(row.created_at),
        source: String(row.source),
        model: row.model,
        facts: JSON.parse(String(row.facts_json)),
        report: JSON.parse(String(row.report_json)),
        planItems: items.results.map((item: any) => ({
          id: String(item.id),
          position: Number(item.position),
          kind: String(item.kind),
          title: String(item.title),
          detail: item.detail === null ? null : String(item.detail),
          targetRef: item.target_ref === null ? null : String(item.target_ref),
          targetValue: item.target_value === null ? null : Number(item.target_value),
          status: String(item.status),
          completedAt: item.completed_at === null ? null : Number(item.completed_at),
        })),
      });
    }

    if (url.pathname === '/api/user/weekly/plan' && method === 'PATCH') {
      const authUser = await getAuthenticatedUser(request, env);
      if (!authUser) return jsonResp({ error: 'UNAUTHORIZED' }, 401);

      const body = (await request.json().catch(() => null)) as { itemId?: unknown; status?: unknown } | null;
      const itemId = String(body?.itemId ?? '').trim();
      const status = String(body?.status ?? '').trim();

      if (!itemId || !['pending', 'done', 'skipped'].includes(status)) {
        return jsonResp({ error: 'INVALID_PLAN_UPDATE' }, 400);
      }

      const existing = await env.DB.prepare(
        'SELECT id FROM weekly_plan_items WHERE id = ? AND user_id = ?',
      )
        .bind(itemId, authUser.id)
        .first<{ id: string }>();
      if (!existing) return jsonResp({ error: 'PLAN_ITEM_NOT_FOUND' }, 404);

      await env.DB.prepare(
        'UPDATE weekly_plan_items SET status = ?, completed_at = ? WHERE id = ? AND user_id = ?',
      )
        .bind(status, status === 'done' ? Date.now() : null, itemId, authUser.id)
        .run();

      return jsonResp({ ok: true, status });
    }

    if (url.pathname === '/api/user/weekly/email' && method === 'POST') {
      const authUser = await getAuthenticatedUser(request, env);
      if (!authUser) return jsonResp({ error: 'UNAUTHORIZED' }, 401);

      const emailConfig = emailConfigFromEnv({
        EMAIL_API_KEY: env.EMAIL_API_KEY,
        EMAIL_FROM: env.EMAIL_FROM,
        EMAIL_API_URL: env.EMAIL_API_URL,
      });
      if (!emailConfig) return jsonResp({ error: 'EMAIL_NOT_CONFIGURED' }, 503);

      const body = (await request.json().catch(() => null)) as { weekStart?: unknown } | null;
      const requested = Number(body?.weekStart);
      const hasWeek = Number.isFinite(requested) && requested > 0;

      const [row, prefRow] = await Promise.all([
        (hasWeek
          ? env.DB.prepare(
              `SELECT week_start, facts_json, report_json
                 FROM weekly_reports WHERE user_id = ? AND week_start = ?`,
            ).bind(authUser.id, Math.trunc(requested))
          : env.DB.prepare(
              `SELECT week_start, facts_json, report_json
                 FROM weekly_reports WHERE user_id = ?
                 ORDER BY week_start DESC LIMIT 1`,
            ).bind(authUser.id)
        ).first<{ week_start: number; facts_json: string; report_json: string }>(),
        env.DB.prepare('SELECT * FROM user_preferences WHERE user_id = ?')
          .bind(authUser.id)
          .first<PreferenceRow>(),
      ]);

      if (!row) return jsonResp({ error: 'REPORT_NOT_FOUND' }, 404);

      const planRows = await env.DB.prepare(
        `SELECT id, kind, title, detail, target_ref, target_value
           FROM weekly_plan_items
          WHERE user_id = ? AND week_start = ?
          ORDER BY position ASC`,
      )
        .bind(authUser.id, Number(row.week_start))
        .all<{
          id: string;
          kind: string;
          title: string;
          detail: string | null;
          target_ref: string | null;
          target_value: number | null;
        }>();

      const prefs = normalizePreferences(prefRow);
      const origin = (env.PUBLIC_ORIGIN || '').trim() || url.origin;

      try {
        const message = buildWeeklyDigestEmail({
          to: authUser.email,
          username: authUser.username,
          weekStart: Number(row.week_start),
          locale: prefs.locale,
          facts: JSON.parse(String(row.facts_json)) as WeeklyFacts,
          report: JSON.parse(String(row.report_json)) as WeeklyReport,
          planItems: planRows.results.map((item) => ({
            id: String(item.id),
            kind: String(item.kind),
            title: String(item.title),
            detail: item.detail,
            targetRef: item.target_ref,
            targetValue: item.target_value === null ? null : Number(item.target_value),
          })),
          origin,
        });
        await sendEmail(fetch, emailConfig, message);
        return jsonResp({ ok: true, weekStart: Number(row.week_start), sentTo: authUser.email });
      } catch {
        return jsonResp({ error: 'EMAIL_SEND_FAILED' }, 502);
      }
    }

    if (url.pathname === '/api/user/weekly/generate' && method === 'POST') {
      const authUser = await getAuthenticatedUser(request, env);
      if (!authUser) return jsonResp({ error: 'UNAUTHORIZED' }, 401);

      const prefs = await env.DB.prepare(
        'SELECT * FROM user_preferences WHERE user_id = ?',
      )
        .bind(authUser.id)
        .first<PreferenceRow>();
      const normalizedPrefs = normalizePreferences(prefs);
      const timezone = normalizedPrefs.timezone;
      const locale: Locale = normalizedPrefs.locale;
      const trainingDaysPerWeek = normalizedPrefs.trainingDaysPerWeek;

      // Resolved after the locale is known: each report language may use a
      // different provider, and the other language's provider is the backup.
      const providers = llmProviderChain(llmEnv(env), locale, locale === 'zh' ? 'en' : 'zh');
      if (providers.length === 0) return jsonResp({ error: 'LLM_NOT_CONFIGURED' }, 503);

      const body = (await request.json().catch(() => null)) as { weekStart?: unknown } | null;
      const requested = Number(body?.weekStart);
      const now = new Date();
      const currentWeekStart = weekStartMs(now, timezone);
      const weekStart =
        Number.isFinite(requested) && requested > 0
          ? weekStartMs(new Date(requested), timezone)
          : previousWeekStartMs(now, timezone);

      if (weekStart >= currentWeekStart) {
        return jsonResp({ error: 'INVALID_WEEK_START' }, 400);
      }

      try {
        const result = await generateWeeklyReport({
          fetchImpl: fetch,
          providers,
          store: createWorkerWeeklyStore(env.DB),
          userId: authUser.id,
          weekStart,
          timezone,
          locale,
          trainingDaysPerWeek,
          // Server-side shallow engine pass — paid-plan only, see engineOptions().
          engine: engineOptions(env),
          // Pull Chess.com & Lichess games in when this week looks empty, so a user who binds
          // mid-week does not have to wait for the cron to get a real report.
          ensureGames: async () => {
            const chessComUser = String(authUser.chessComUsername || '')
              .trim()
              .toLowerCase();
            if (chessComUser) {
              try {
                await ingestChessComGames(env, authUser.id, chessComUser);
              } catch {
                // Keep going if Chess.com has a transient hiccup.
              }
            }
            const lichessUser = String(authUser.lichessUsername || '')
              .trim()
              .toLowerCase();
            if (lichessUser) {
              try {
                await ingestLichessGames(env, authUser.id, lichessUser);
              } catch {
                // Keep going if Lichess has a transient hiccup.
              }
            }
          },
        });

        // ctx.waitUntil, not fire-and-forget: once the response is returned the runtime may
        // cancel pending work, which silently dropped every push.
        ctx.waitUntil(
          notifyWeeklyReport(env, authUser.id, {
            title: '本周教练报告已生成',
            body: result.report.headline,
            url: '/report',
          }).catch(() => {}),
        );

        return jsonResp({
          ok: true,
          weekStart,
          timezone,
          locale,
          reportId: result.reportId,
          model: result.model,
          attempts: result.attempts,
          tokensIn: result.tokensIn,
          tokensOut: result.tokensOut,
          facts: result.facts,
          report: result.report,
        });
      } catch (err) {
        if (err instanceof LlmError) {
          return jsonResp({ error: 'LLM_REQUEST_FAILED', code: err.code }, 502);
        }
        if (err instanceof ReportValidationError) {
          return jsonResp({ error: 'REPORT_INVALID', issues: err.issues }, 502);
        }
        return jsonResp({ error: 'WEEKLY_GENERATE_FAILED' }, 500);
      }
    }

    // --- Phase 4B: Top-GM Live Broadcasts & AI Move Commentary ---
    if (url.pathname === '/api/masters/events' && method === 'GET') {
      const curatedGames = getCuratedMasterGameSummaries();
      const now = Date.now();
      const llmConfigured = anyLlmConfigured(llmEnv(env));

      if (workerMasterEventsCache && workerMasterEventsCache.expiresAt > now) {
        return jsonResp({
          liveEvents: workerMasterEventsCache.liveEvents,
          curatedGames,
          liveAvailable: workerMasterEventsCache.liveAvailable,
          fetchedAt: now,
          llmConfigured,
        });
      }

      let liveEvents: MasterBroadcastEvent[] = [];
      let liveAvailable = false;
      try {
        liveEvents = await fetchLichessTopBroadcasts(fetch, 10);
        liveAvailable = liveEvents.length > 0;
        workerMasterEventsCache = { expiresAt: now + 60_000, liveEvents, liveAvailable };
      } catch {
        workerMasterEventsCache = { expiresAt: now + 15_000, liveEvents: [], liveAvailable: false };
      }

      return jsonResp({
        liveEvents,
        curatedGames,
        liveAvailable,
        fetchedAt: now,
        llmConfigured,
      });
    }

    if (url.pathname.startsWith('/api/masters/round/') && method === 'GET') {
      const roundId = decodeURIComponent(url.pathname.slice('/api/masters/round/'.length)).trim();
      if (!isValidRoundId(roundId)) {
        return jsonResp({ error: 'INVALID_ROUND_ID' }, 400);
      }

      const now = Date.now();
      const hit = workerMasterRoundCache.get(roundId);
      if (hit && hit.expiresAt > now) {
        return jsonResp({ roundId, games: hit.games, fetchedAt: now, cached: true });
      }

      try {
        const eventFallback = url.searchParams.get('event')?.slice(0, 100) || undefined;
        const roundFallback = url.searchParams.get('round')?.slice(0, 60) || undefined;
        const games = await fetchLichessBroadcastRound(fetch, roundId, {
          eventFallback,
          roundFallback,
        });
        if (workerMasterRoundCache.size > 40) workerMasterRoundCache.clear();
        workerMasterRoundCache.set(roundId, { expiresAt: now + 45_000, games });
        return jsonResp({ roundId, games, fetchedAt: now, cached: false });
      } catch {
        return jsonResp({ error: 'BROADCAST_ROUND_FETCH_FAILED', roundId, games: [] }, 502);
      }
    }

    if (url.pathname === '/api/masters/comment' && method === 'POST') {
      const body = await request.json().catch(() => null);
      const parsed = parseMasterCommentaryBody(body);
      if (!parsed) {
        return jsonResp({ error: 'INVALID_COMMENTARY_REQUEST' }, 400);
      }

      const facts = buildPositionFacts(parsed);
      if (!facts) {
        return jsonResp({ error: 'INVALID_MOVE_CONTEXT' }, 400);
      }

      const cacheKey = buildMasterCommentaryCacheKey(parsed);
      const providers = llmProviderChain(
        llmEnv(env),
        parsed.locale,
        parsed.locale === 'zh' ? 'en' : 'zh',
      );
      const llmConfigured = providers.length > 0;

      try {
        const cachedRow = await env.DB.prepare(
          'SELECT payload_json, model FROM master_commentary_cache WHERE cache_key = ?',
        )
          .bind(cacheKey)
          .first<{ payload_json?: string; model?: string | null }>();
        if (cachedRow?.payload_json) {
          const stored = JSON.parse(String(cachedRow.payload_json)) as MasterMoveCommentary;
          return jsonResp({
            commentary: { ...stored, source: 'cache', model: cachedRow.model ?? stored.model ?? null },
            cached: true,
            llmConfigured,
          });
        }
      } catch {
        // Ignore transient cache lookup errors.
      }

      // A cache miss costs a paid LLM call and the endpoint is public, so bound
      // misses per IP. Cache hits stay unlimited: they are free.
      if (llmConfigured) {
        const commentIp = request.headers.get('CF-Connecting-IP') || 'unknown';
        if (await dbRateLimited(env, `masters-comment:ip:${commentIp}`, 20, 60_000)) {
          return rateLimitedResponse(60);
        }
      }

      if (llmConfigured) {
        try {
          const result = await generateAiMasterCommentary({
            fetchImpl: fetch,
            providers,
            req: parsed,
          });
          try {
            await env.DB.prepare(
              `INSERT INTO master_commentary_cache
                 (cache_key, game_key, ply, locale, payload_json, model, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(cache_key) DO UPDATE SET
                 payload_json = excluded.payload_json,
                 model = excluded.model,
                 created_at = excluded.created_at`,
            )
              .bind(
                cacheKey,
                parsed.gameKey,
                parsed.ply,
                parsed.locale,
                JSON.stringify(result.commentary),
                result.model,
                Date.now(),
              )
              .run();
          } catch {
            // Ignore non-fatal cache write failure.
          }
          return jsonResp({
            commentary: result.commentary,
            cached: false,
            llmConfigured: true,
          });
        } catch {
          // Fall through cleanly to local tactical commentary.
        }
      }

      return jsonResp({
        commentary: generateLocalMasterCommentary(parsed),
        cached: false,
        llmConfigured,
        fallback: true,
      });
    }

    if (url.pathname === '/api/coach/explain' && method === 'POST') {
      const body = await request.json().catch(() => null);
      const parsed = parseCoachExplainBody(body);
      if (!parsed) {
        return jsonResp({ error: 'INVALID_COACH_EXPLAIN_PAYLOAD' }, 400);
      }

      const cacheKey = buildCoachExplainCacheKey(parsed);
      const providers = llmProviderChain(
        llmEnv(env),
        parsed.locale,
        parsed.locale === 'zh' ? 'en' : 'zh',
      );
      const llmConfigured = providers.length > 0;

      // 1. Check D1 cache first (reuses master_commentary_cache with coach:v1: key prefix)
      try {
        const cachedRow = await env.DB.prepare(
          `SELECT payload_json, model FROM master_commentary_cache WHERE cache_key = ?`,
        )
          .bind(cacheKey)
          .first<{ payload_json?: string; model?: string | null }>();
        if (cachedRow?.payload_json) {
          const stored = JSON.parse(String(cachedRow.payload_json)) as CoachDeepExplanation;
          return jsonResp({
            explanation: { ...stored, source: 'cache', model: cachedRow.model ?? stored.model ?? null },
            cached: true,
            llmConfigured,
          });
        }
      } catch {
        // Ignore transient cache lookup errors.
      }

      // 2. Per-IP rate limit on cache misses that invoke paid LLM providers
      if (llmConfigured) {
        const coachIp = request.headers.get('CF-Connecting-IP') || 'unknown';
        if (await dbRateLimited(env, `coach-explain:ip:${coachIp}`, 25, 60_000)) {
          return jsonResp({
            explanation: generateLocalCoachExplanation(parsed),
            cached: false,
            llmConfigured,
            rateLimited: true,
            fallback: true,
          });
        }
      }

      // 3. Call LLM with chess.js-verified tactical facts; persist to D1 cache
      if (llmConfigured) {
        try {
          const result = await generateAiCoachExplanation({
            fetchImpl: fetch,
            providers,
            req: parsed,
          });
          try {
            await env.DB.prepare(
              `INSERT INTO master_commentary_cache
                 (cache_key, game_key, ply, locale, payload_json, model, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(cache_key) DO UPDATE SET
                 payload_json = excluded.payload_json,
                 model = excluded.model,
                 created_at = excluded.created_at`,
            )
              .bind(
                cacheKey,
                'coach_explain',
                0,
                parsed.locale,
                JSON.stringify(result.explanation),
                result.model,
                Date.now(),
              )
              .run();
          } catch {
            // Ignore non-fatal cache write failure.
          }
          return jsonResp({
            explanation: result.explanation,
            cached: false,
            llmConfigured: true,
          });
        } catch {
          // Fall through cleanly to local tactical explanation.
        }
      }

      return jsonResp({
        explanation: generateLocalCoachExplanation(parsed),
        cached: false,
        llmConfigured,
        fallback: true,
      });
    }

    return jsonResp({ error: 'NOT_FOUND' }, 404);
  },

  /**
   * Weekly fan-out: import games for every enabled player, one at a time.
   *
   * Ingestion only — analysis is a separate job. Keeping them apart means a slow or
   * failing model call can never stop data from accumulating, and this handler stays
   * far inside the cron CPU budget (a couple of HTTP requests per user).
   */
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    // Provider choice is per player: Chinese and English reports may be served by
    // different models.
    const generationEnabled = anyLlmConfigured(llmEnv(env));

    const summary = await runWeeklyCron(
      {
        listUsers: async (limit) => {
          const rows = await env.DB.prepare(
            `SELECT u.id, u.email, u.chesscom_username, u.lichess_username,
                    p.timezone, p.locale, p.weekly_email_enabled, p.training_days_per_week
               FROM users u
               LEFT JOIN user_preferences p ON p.user_id = u.id
              WHERE (u.chesscom_username != '' OR COALESCE(u.lichess_username, '') != '')
                AND COALESCE(p.weekly_report_enabled, 1) = 1
              ORDER BY u.created_at ASC
              LIMIT ?`,
          )
            .bind(limit)
            .all<{
              id: string;
              email: string | null;
              chesscom_username: string | null;
              lichess_username: string | null;
              timezone: string | null;
              locale: string | null;
              weekly_email_enabled: number | null;
              training_days_per_week: number | null;
            }>();

          return rows.results.map((row) => {
            const prefs = normalizePreferences(row);
            return {
              id: String(row.id),
              email: String(row.email || '').trim().toLowerCase(),
              username: String(row.chesscom_username || '').trim().toLowerCase(),
              lichessUsername: String(row.lichess_username || '').trim().toLowerCase(),
              timezone: prefs.timezone,
              locale: prefs.locale,
              trainingDaysPerWeek: prefs.trainingDaysPerWeek,
              weeklyEmailEnabled: prefs.weeklyEmailEnabled,
            };
          });
        },

        getRun: async (userId, weekStart) => {
          const row = await env.DB.prepare(
            'SELECT status, updated_at FROM weekly_runs WHERE user_id = ? AND week_start = ?',
          )
            .bind(userId, weekStart)
            .first<{ status: string; updated_at: number }>();
          return row ? { status: String(row.status), updatedAt: Number(row.updated_at) } : null;
        },

        hasReport: async (userId, weekStart) => {
          const row = await env.DB.prepare(
            'SELECT id FROM weekly_reports WHERE user_id = ? AND week_start = ?',
          )
            .bind(userId, weekStart)
            .first<{ id: string }>();
          return Boolean(row);
        },

        ingest: async (user) => {
          if (user.username) {
            const result = await ingestChessComGames(env, user.id, user.username);
            console.log(
              `[weekly-ingest:chesscom] user=${user.id} fetched=${result.fetched} inserted=${result.inserted} months=${result.months.join(',')}`,
            );
          }
          if (user.lichessUsername) {
            const result = await ingestLichessGames(env, user.id, user.lichessUsername);
            console.log(
              `[weekly-ingest:lichess] user=${user.id} fetched=${result.fetched} inserted=${result.inserted}`,
            );
          }
        },

        generate: async (user, weekStart) => {
          const providers = llmProviderChain(llmEnv(env), user.locale, user.locale === 'zh' ? 'en' : 'zh');
          if (providers.length === 0) throw new Error(`model provider not configured for ${user.locale}`);
          const generated = await generateWeeklyReport({
            fetchImpl: fetch,
            providers,
            store: createWorkerWeeklyStore(env.DB),
            userId: user.id,
            weekStart,
            timezone: user.timezone,
            locale: user.locale,
            trainingDaysPerWeek: user.trainingDaysPerWeek,
            engine: engineOptions(env),
          });
          await notifyWeeklyReport(env, user.id, {
            title: '本周教练报告已生成',
            body: generated.report.headline,
            url: '/report',
          });
          return { facts: generated.facts, report: generated.report };
        },

        deliverEmail: async (user, weekStart, payload) => {
          const emailConfig = emailConfigFromEnv({
            EMAIL_API_KEY: env.EMAIL_API_KEY,
            EMAIL_FROM: env.EMAIL_FROM,
            EMAIL_API_URL: env.EMAIL_API_URL,
          });
          if (!emailConfig) return 'skipped';

          const decision = shouldSendWeeklyEmail({
            to: user.email,
            emailDigestEnabled: user.weeklyEmailEnabled !== false,
            facts: payload.facts,
          });
          if (!decision.send) {
            console.log(`[weekly-cron] email skipped user=${user.id} reason=${decision.reason}`);
            return 'skipped';
          }

          const planRows = await env.DB.prepare(
            `SELECT id, kind, title, detail, target_ref, target_value
               FROM weekly_plan_items
              WHERE user_id = ? AND week_start = ?
              ORDER BY position ASC`,
          )
            .bind(user.id, weekStart)
            .all<{
              id: string;
              kind: string;
              title: string;
              detail: string | null;
              target_ref: string | null;
              target_value: number | null;
            }>();

          const message = buildWeeklyDigestEmail({
            to: user.email!,
            username: user.username || user.lichessUsername,
            weekStart,
            locale: user.locale,
            facts: payload.facts,
            report: payload.report,
            planItems: planRows.results.map((item) => ({
              id: String(item.id),
              kind: String(item.kind),
              title: String(item.title),
              detail: item.detail,
              targetRef: item.target_ref,
              targetValue: item.target_value === null ? null : Number(item.target_value),
            })),
            origin: (env.PUBLIC_ORIGIN || '').trim() || 'https://chess.survivalos.app',
          });
          await sendEmail(fetch, emailConfig, message);
          return 'sent';
        },

        log: (message) => console.log(message),
        // A failed generation is not retried for a day, so a repeated cron (or a
        // manual re-run) cannot spend the model budget in a loop.
        retryAfterMs: 24 * 60 * 60 * 1000,
      },
      new Date(),
      { limit: cronUserLimit(env.WEEKLY_CRON_MAX_USERS), generationEnabled },
    );

    console.log(`[weekly-cron] summary ${JSON.stringify(summary)}`);

    // Weekly snapshot, after the cron so it includes this week's reports. Best effort:
    // a backup failure must not fail (or trigger a retry of) the report pipeline.
    if (env.BACKUPS) {
      try {
        const backup = await createD1Backup(env.DB, env.BACKUPS, new Date());
        console.log(`[backup] ${backup.key} rows=${backup.rows} bytes=${backup.bytes}`);
      } catch (err) {
        console.warn(
          `[backup] failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  },
};
