// chess.com game ingestion, shared verbatim by the Express server and the Cloudflare
// Worker. Deliberately pure: no node:* imports and no capture of global fetch, so the
// same file runs in workerd and in Node, and tests can inject a stub.
//
// API shape used here (public, no auth):
//   GET /pub/player/{user}/games/{YYYY}/{MM}  -> { games: [ ... ] }
// A monthly archive returns an empty list rather than 404 when the player simply
// played nothing that month, so 404 is a reliable "no such player" signal.

export const CHESSCOM_USER_AGENT =
  'SanctuaryChess/0.1 (+https://github.com/Chris-zheng/sanctuary_chess)';

const API_BASE = 'https://api.chess.com';

export type IngestErrorCode = 'not_found' | 'rate_limited' | 'upstream';

export class ChessComError extends Error {
  readonly code: IngestErrorCode;
  readonly status?: number;

  constructor(code: IngestErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'ChessComError';
    this.code = code;
    this.status = status;
  }
}

export interface FetchLikeResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

/** Structurally satisfied by global fetch in both runtimes, and by test stubs. */
export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<FetchLikeResponse>;

export interface NormalizedGame {
  externalId: string;
  /** epoch milliseconds (chess.com returns seconds) */
  endTime: number;
  timeClass: string;
  playerColor: 'white' | 'black';
  result: 'win' | 'loss' | 'draw';
  playerRating: number | null;
  opponentRating: number | null;
  pgn: string;
}

export interface FetchGamesResult {
  games: NormalizedGame[];
  months: string[];
  requestCount: number;
}

const USERNAME_PATTERN = /^[a-z0-9_-]{3,25}$/;

// ---------------------------------------------------------------------------
// Month arithmetic (UTC throughout: chess.com end_time is a UTC epoch)
// ---------------------------------------------------------------------------

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** 'YYYY-MM' for the UTC month containing `date`. */
export function monthKeyOf(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}`;
}

function shiftMonth(key: string, delta: number): string {
  const [year, month] = key.split('-').map(Number);
  const zeroBased = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(zeroBased / 12);
  const nextMonth = (zeroBased % 12) + 1;
  return `${nextYear}-${pad2(nextMonth)}`;
}

/** Path segment for a monthly archive: '2024-03' -> '2024/03'. */
export function monthPath(key: string): string {
  const [year, month] = key.split('-');
  return `${year}/${month}`;
}

/**
 * Chooses which monthly archives to fetch.
 *
 * First sync takes a small fixed window (chess.com does not offer a "since" query).
 * Later syncs start at the month of the most recent stored game so the window is
 * usually one or two months. Both ends are clamped so a stale or clock-skewed
 * timestamp can never produce an unbounded request loop.
 */
export function planMonthsToFetch(params: {
  now: Date;
  lastSyncedEndTimeMs: number | null;
  initialMonths?: number;
  maxMonths?: number;
}): string[] {
  const initialMonths = Math.max(1, params.initialMonths ?? 2);
  const maxMonths = Math.max(1, params.maxMonths ?? 12);

  const nowKey = monthKeyOf(params.now);
  const earliestAllowed = shiftMonth(nowKey, -(maxMonths - 1));

  let startKey =
    params.lastSyncedEndTimeMs === null || !Number.isFinite(params.lastSyncedEndTimeMs)
      ? shiftMonth(nowKey, -(initialMonths - 1))
      : monthKeyOf(new Date(params.lastSyncedEndTimeMs));

  if (startKey < earliestAllowed) startKey = earliestAllowed;
  if (startKey > nowKey) startKey = nowKey;

  const months: string[] = [];
  for (let key = startKey; key <= nowKey; key = shiftMonth(key, 1)) {
    months.push(key);
  }
  return months;
}

// ---------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function ratingOf(side: unknown): number | null {
  const rating = Number((side as { rating?: unknown } | null)?.rating);
  return Number.isFinite(rating) && rating > 0 ? rating : null;
}

/**
 * Maps one chess.com game object to our row shape, or null when the game should be
 * skipped. chess.com reports results per side ('win', 'checkmated', 'agreed',
 * 'timeout', 'insufficient', ...), so the outcome is derived by comparing both
 * sides rather than pattern-matching a long enum: exactly one side reports 'win'
 * in decisive games, and neither does in draws.
 */
export function normalizeGame(raw: unknown, username: string): NormalizedGame | null {
  if (!raw || typeof raw !== 'object') return null;
  const game = raw as Record<string, any>;

  // Variants (chess960, bughouse, ...) would pollute single-game analysis; skip them.
  if (game.rules !== undefined && game.rules !== 'chess') return null;

  const externalId = nonEmptyString(game.uuid) ?? nonEmptyString(game.url);
  if (!externalId) return null;

  const endTimeSeconds = Number(game.end_time);
  if (!Number.isFinite(endTimeSeconds) || endTimeSeconds <= 0) return null;

  const pgn = nonEmptyString(game.pgn);
  if (!pgn) return null;

  const wanted = username.trim().toLowerCase();
  const whiteName = String(game.white?.username ?? '').toLowerCase();
  const blackName = String(game.black?.username ?? '').toLowerCase();

  let playerColor: 'white' | 'black';
  if (whiteName === wanted) playerColor = 'white';
  else if (blackName === wanted) playerColor = 'black';
  else return null; // game does not involve this player (shared archive / renamed account)

  const mine = playerColor === 'white' ? game.white : game.black;
  const theirs = playerColor === 'white' ? game.black : game.white;

  const myResult = String(mine?.result ?? '').toLowerCase();
  const theirResult = String(theirs?.result ?? '').toLowerCase();
  const result: NormalizedGame['result'] =
    myResult === 'win' ? 'win' : theirResult === 'win' ? 'loss' : 'draw';

  return {
    externalId,
    endTime: Math.round(endTimeSeconds * 1000),
    timeClass: nonEmptyString(game.time_class) ?? 'unknown',
    playerColor,
    result,
    playerRating: ratingOf(mine),
    opponentRating: ratingOf(theirs),
    pgn,
  };
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

function gamesUrl(username: string, month: string): string {
  return `${API_BASE}/pub/player/${encodeURIComponent(username)}/games/${monthPath(month)}`;
}

export async function fetchRecentGames(
  fetchImpl: FetchLike,
  username: string,
  options: {
    now: Date;
    lastSyncedEndTimeMs: number | null;
    initialMonths?: number;
    maxMonths?: number;
  },
): Promise<FetchGamesResult> {
  const normalizedUsername = username.trim().toLowerCase();
  if (!USERNAME_PATTERN.test(normalizedUsername)) {
    throw new ChessComError('not_found', 'invalid chess.com username');
  }

  const months = planMonthsToFetch({
    now: options.now,
    lastSyncedEndTimeMs: options.lastSyncedEndTimeMs,
    initialMonths: options.initialMonths,
    maxMonths: options.maxMonths,
  });

  const byId = new Map<string, NormalizedGame>();
  let requestCount = 0;

  for (const month of months) {
    let response: FetchLikeResponse;
    try {
      response = await fetchImpl(gamesUrl(normalizedUsername, month), {
        headers: {
          Accept: 'application/json',
          'User-Agent': CHESSCOM_USER_AGENT,
        },
      });
    } catch (err) {
      throw new ChessComError(
        'upstream',
        `network error fetching ${month}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    requestCount += 1;

    if (response.status === 404) {
      throw new ChessComError('not_found', `chess.com has no player "${normalizedUsername}"`, 404);
    }
    if (response.status === 429) {
      throw new ChessComError('rate_limited', 'chess.com rate limit reached', 429);
    }
    if (!response.ok) {
      throw new ChessComError('upstream', `chess.com responded ${response.status}`, response.status);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ChessComError('upstream', `invalid JSON for ${month}`, response.status);
    }

    const rawGames = (payload as { games?: unknown } | null)?.games;
    if (!Array.isArray(rawGames)) continue;

    for (const raw of rawGames) {
      const game = normalizeGame(raw, normalizedUsername);
      if (game && !byId.has(game.externalId)) {
        byId.set(game.externalId, game);
      }
    }
  }

  const games = [...byId.values()].sort((a, b) => a.endTime - b.endTime);
  return { games, months, requestCount };
}
