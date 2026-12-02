// Lichess public game ingestion, shared verbatim by Express and Cloudflare Worker.
// Pure module: zero node:* imports and injectable fetch so tests can stub responses.
//
// Public API (no OAuth required for public games):
//   GET https://lichess.org/api/games/user/{username}
//     ?max=100&pgnInJson=true&clocks=true&opening=true&perfType=bullet,blitz,rapid,classical&rated=true
//   Accept: application/x-ndjson
import type { IngestErrorCode, NormalizedGame } from './chesscom.ts';

export const LICHESS_USER_AGENT =
  'SanctuaryChess/0.1 (+https://github.com/Chris-zheng/sanctuary_chess)';

const LICHESS_API_BASE = 'https://lichess.org';
const LICHESS_USERNAME_PATTERN = /^[a-z0-9][a-z0-9_-]{1,29}$/i;

export class LichessError extends Error {
  readonly code: IngestErrorCode;
  readonly status?: number;

  constructor(code: IngestErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'LichessError';
    this.code = code;
    this.status = status;
  }
}

export interface LichessFetchResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export type LichessFetchLike = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<LichessFetchResponse>;

export interface FetchLichessResult {
  games: NormalizedGame[];
  sinceMs: number;
  requestCount: number;
}

export function validateLichessUsername(raw: string): string | null {
  const cleaned = raw.trim();
  if (!LICHESS_USERNAME_PATTERN.test(cleaned)) return null;
  return cleaned.toLowerCase();
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function ratingOf(side: unknown): number | null {
  const rating = Number((side as { rating?: unknown } | null)?.rating);
  return Number.isFinite(rating) && rating > 0 ? Math.trunc(rating) : null;
}

function normalizeTimeClass(rawSpeed: unknown): string {
  const s = String(rawSpeed ?? '').trim().toLowerCase();
  if (s === 'ultrabullet' || s === 'bullet') return 'bullet';
  if (s === 'blitz') return 'blitz';
  if (s === 'rapid') return 'rapid';
  if (s === 'classical') return 'classical';
  if (s === 'correspondence') return 'daily';
  return s || 'unknown';
}

function ensurePgnHeaders(
  rawPgn: string,
  openingName: string | null,
  openingEco: string | null,
): string {
  let pgn = rawPgn.trim();
  const additions: string[] = [];
  if (openingName && !/\[Opening\s+"/.test(pgn)) {
    const safeName = openingName.replace(/"/g, "'");
    additions.push(`[Opening "${safeName}"]`);
  }
  if (openingEco && !/\[ECO\s+"/.test(pgn)) {
    const safeEco = openingEco.replace(/"/g, '');
    additions.push(`[ECO "${safeEco}"]`);
  }
  if (additions.length === 0) return pgn;
  return `${additions.join('\n')}\n${pgn}`;
}

/**
 * Normalizes one Lichess NDJSON game object into our shared `NormalizedGame` shape,
 * or returns null for non-standard variants, aborted games, or malformed records.
 */
export function normalizeLichessGame(raw: unknown, username: string): NormalizedGame | null {
  if (!raw || typeof raw !== 'object') return null;
  const game = raw as Record<string, any>;

  // Only standard chess belongs in classical opening/rating analytics.
  if (game.variant !== undefined && game.variant !== 'standard') return null;

  const status = String(game.status ?? '').toLowerCase();
  if (status === 'aborted' || status === 'nostart' || status === 'started' || status === 'created') {
    return null;
  }

  const externalId = nonEmptyString(game.id);
  if (!externalId) return null;

  const endTime = Number(game.lastMoveAt ?? game.createdAt);
  if (!Number.isFinite(endTime) || endTime <= 0) return null;

  const wanted = username.trim().toLowerCase();
  const whiteId = String(game.players?.white?.user?.id ?? game.players?.white?.user?.name ?? '').toLowerCase();
  const blackId = String(game.players?.black?.user?.id ?? game.players?.black?.user?.name ?? '').toLowerCase();

  let playerColor: 'white' | 'black';
  if (whiteId === wanted) playerColor = 'white';
  else if (blackId === wanted) playerColor = 'black';
  else return null;

  const mine = playerColor === 'white' ? game.players?.white : game.players?.black;
  const theirs = playerColor === 'white' ? game.players?.black : game.players?.white;

  const winner = typeof game.winner === 'string' ? game.winner.toLowerCase() : null;
  const result: NormalizedGame['result'] =
    winner === playerColor ? 'win' : winner === 'white' || winner === 'black' ? 'loss' : 'draw';

  const rawPgn = nonEmptyString(game.pgn);
  const rawMoves = nonEmptyString(game.moves);
  const basePgn = rawPgn ?? rawMoves;
  if (!basePgn) return null;

  const openingName = nonEmptyString(game.opening?.name);
  const openingEco = nonEmptyString(game.opening?.eco);
  const pgn = ensurePgnHeaders(basePgn, openingName, openingEco);

  return {
    externalId,
    endTime: Math.round(endTime),
    timeClass: normalizeTimeClass(game.speed ?? game.perf),
    playerColor,
    result,
    playerRating: ratingOf(mine),
    opponentRating: ratingOf(theirs),
    pgn,
  };
}

/** Parses an NDJSON response body from Lichess into normalized games. */
export function parseLichessNdjson(body: string, username: string): NormalizedGame[] {
  const byId = new Map<string, NormalizedGame>();
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const normalized = normalizeLichessGame(parsed, username);
    if (normalized && !byId.has(normalized.externalId)) {
      byId.set(normalized.externalId, normalized);
    }
  }
  return [...byId.values()].sort((a, b) => a.endTime - b.endTime);
}

/**
 * Fetches recent public standard games for a Lichess user.
 * Uses `since` for incremental syncs, or a 60-day lookback on first sync.
 */
export async function fetchLichessRecentGames(
  fetchImpl: LichessFetchLike,
  username: string,
  options: {
    now: Date;
    lastSyncedEndTimeMs: number | null;
    initialDays?: number;
    maxGames?: number;
  },
): Promise<FetchLichessResult> {
  const normalizedUsername = validateLichessUsername(username);
  if (!normalizedUsername) {
    throw new LichessError('not_found', 'invalid lichess username');
  }

  const initialDays = Math.max(7, Math.min(180, options.initialDays ?? 60));
  const maxGames = Math.max(10, Math.min(200, options.maxGames ?? 100));
  const nowMs = options.now.getTime();
  const minWindowStart = nowMs - initialDays * 86_400_000;

  const sinceMs =
    options.lastSyncedEndTimeMs !== null && Number.isFinite(options.lastSyncedEndTimeMs)
      ? Math.max(minWindowStart, Math.min(nowMs, Math.trunc(options.lastSyncedEndTimeMs) + 1))
      : minWindowStart;

  const params = new URLSearchParams({
    since: String(sinceMs),
    max: String(maxGames),
    pgnInJson: 'true',
    clocks: 'true',
    opening: 'true',
    perfType: 'bullet,blitz,rapid,classical',
    rated: 'true',
  });

  const url = `${LICHESS_API_BASE}/api/games/user/${encodeURIComponent(normalizedUsername)}?${params.toString()}`;

  let response: LichessFetchResponse;
  try {
    response = await fetchImpl(url, {
      headers: {
        Accept: 'application/x-ndjson',
        'User-Agent': LICHESS_USER_AGENT,
      },
    });
  } catch (err) {
    throw new LichessError(
      'upstream',
      `network error fetching lichess games: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (response.status === 404) {
    throw new LichessError('not_found', `lichess has no player "${normalizedUsername}"`, 404);
  }
  if (response.status === 429) {
    throw new LichessError('rate_limited', 'lichess rate limit reached', 429);
  }
  if (!response.ok) {
    throw new LichessError('upstream', `lichess responded ${response.status}`, response.status);
  }

  let body: string;
  try {
    body = await response.text();
  } catch {
    throw new LichessError('upstream', 'failed reading lichess NDJSON stream', response.status);
  }

  const games = parseLichessNdjson(body, normalizedUsername);
  return {
    games,
    sinceMs,
    requestCount: 1,
  };
}
