// Week boundaries and the deterministic "facts" bundle the model is given.
//
// Everything here is pure so it can run in workerd and Node, and so the numbers a
// report is based on can be recomputed and diffed later.
//
// Scope note: this file computes *statistics*. Accuracy/blunder numbers come from
// shared/engineEval.ts, which runs a shallow server-side search and attaches its result
// as `facts.engine` (optional: absent when the week had no external games).

import type { EngineWeekFacts } from './engineEval.ts';

export interface StoredGame {
  source?: 'chesscom' | 'lichess';
  externalId: string;
  endTime: number;
  timeClass: string;
  playerColor: 'white' | 'black';
  result: 'win' | 'loss' | 'draw';
  playerRating: number | null;
  opponentRating: number | null;
  pgn: string;
}

// ---------------------------------------------------------------------------
// Timezone-aware week boundaries
// ---------------------------------------------------------------------------

/** Offset (ms) that `timeZone` is ahead of UTC at the given instant. */
export function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));

  const value = (type: string): number => {
    const part = parts.find((p) => p.type === type);
    return part ? Number(part.value) : 0;
  };

  // Some engines render midnight as "24" for hour.
  const hour = value('hour') % 24;
  const asUtc = Date.UTC(value('year'), value('month') - 1, value('day'), hour, value('minute'), value('second'));
  return asUtc - utcMs;
}

/** UTC instant of local midnight for the given local calendar date. */
function zonedMidnightUtc(year: number, month: number, day: number, timeZone: string): number {
  const guess = Date.UTC(year, month - 1, day, 0, 0, 0);
  const firstOffset = zoneOffsetMs(guess, timeZone);
  const candidate = guess - firstOffset;
  // One refinement pass handles DST transitions where the offset differs at the target.
  const secondOffset = zoneOffsetMs(candidate, timeZone);
  return secondOffset === firstOffset ? candidate : guess - secondOffset;
}

function localDateParts(utcMs: number, timeZone: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(utcMs));
  const value = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { year: value('year'), month: value('month'), day: value('day') };
}

/** Epoch ms of the Monday 00:00 (local) that starts the week containing `now`. */
export function weekStartMs(now: Date, timeZone: string): number {
  const { year, month, day } = localDateParts(now.getTime(), timeZone);

  // Day arithmetic on the UTC calendar, so a DST transition cannot add or drop an
  // hour from the offset computation below.
  const localCalendar = new Date(Date.UTC(year, month - 1, day));
  const daysSinceMonday = (localCalendar.getUTCDay() + 6) % 7;
  const monday = new Date(localCalendar.getTime() - daysSinceMonday * 86_400_000);

  return zonedMidnightUtc(
    monday.getUTCFullYear(),
    monday.getUTCMonth() + 1,
    monday.getUTCDate(),
    timeZone,
  );
}

/** Start of the week before the one containing `now`. */
export function previousWeekStartMs(now: Date, timeZone: string): number {
  return weekStartMs(new Date(weekStartMs(now, timeZone) - 86_400_000), timeZone);
}

// ---------------------------------------------------------------------------
// PGN helpers
// ---------------------------------------------------------------------------

function header(pgn: string, name: string): string | null {
  const match = pgn.match(new RegExp(`\\[${name}\\s+"([^"]*)"\\]`));
  return match ? match[1].trim() : null;
}

/** SAN move tokens from a PGN, comments/annotations stripped. */
export function pgnMoves(pgn: string, limit = 16): string[] {
  const body = pgn
    .replace(/\[[^\]]*\]/g, ' ') // headers
    .replace(/\{[^}]*\}/g, ' ') // comments (including %clk annotations)
    .replace(/;[^\n]*/g, ' ') // line comments
    .replace(/\$\d+/g, ' ') // NAGs
    .replace(/\d+\.(?:\.\.)?/g, ' ') // move numbers
    .replace(/\b(?:1-0|0-1|1\/2-1\/2|\*)\b/g, ' ')
    .replace(/[()]/g, ' ');

  return body
    .split(/\s+/)
    .filter((token) => /^[a-hKQRBNO][^\s]*$/.test(token) || /^O-O(-O)?[+#]?$/.test(token))
    .slice(0, limit);
}

/**
 * A stable label for the opening played. chess.com usually ships an `Opening`
 * header; when it does not, the first four plies are used as the key so identical
 * openings still group together.
 */
export function openingLabel(pgn: string): { key: string; label: string } {
  const named = header(pgn, 'Opening');
  const eco = header(pgn, 'ECO');
  const plies = pgnMoves(pgn, 4);
  const key = named ?? eco ?? plies.join(' ') ?? 'unknown';
  return { key: key || 'unknown', label: named ?? (eco ? `ECO ${eco}` : plies.join(' ') || 'unknown') };
}

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

export interface RecordBucket {
  games: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number | null;
}

export interface ClockFacts {
  gamesWithClock: number;
  avgSecondsPerMove: number | null;
  impulsiveMoves: number;
  impulsiveRate: number | null;
  timeTroubleGames: number;
  timeTroubleLossRate: number | null;
}

export interface MistakeWeekSummary {
  harvestedCount: number;
  byPhase: { opening: number; middlegame: number; endgame: number };
  avgWinLossPct: number | null;
  dueCount: number;
  reviewedThisWeek: number;
}

export interface WeeklyFacts {
  version: 2;
  weekStart: number;
  weekEnd: number;
  timezone: string;
  totals: RecordBucket;
  bySource: { chesscom: RecordBucket; lichess: RecordBucket };
  byTimeClass: Array<RecordBucket & { timeClass: string }>;
  byColor: { white: RecordBucket; black: RecordBucket };
  rating: { first: number | null; last: number | null; delta: number | null; avgOpponent: number | null };
  openings: Array<RecordBucket & { key: string; label: string }>;
  /** 'W' | 'L' | 'D', oldest to newest, capped to the last 10. */
  recentForm: string[];
  /** First plies of up to 2 recent losses, so the model can name a real line. */
  sampleLines: Array<{ label: string; plies: string[] }>;
  /** Behavioral clock-management metrics reconstructed from PGN [%clk] comments. */
  clockStats: ClockFacts;
  /** Client-audited blunder vault telemetry (harvested turning points & SRS progress). */
  mistakes: MistakeWeekSummary;
  /**
   * Games played on this site against the built-in engine, which are a different
   * population from external rated games: no rating, no real opponent, and a much
   * smaller sample. Kept separate so the model never adds the two together.
   */
  site: SiteFacts;
  /**
   * Server-side shallow engine analysis of the week's external games.
   * Absent when the week had no external games or the feature was not enabled.
   */
  engine?: EngineWeekFacts;
}

/** One finished game played in this app (see match_records). */
export interface SiteMatch {
  id: string;
  timestamp: number;
  playerColor: 'w' | 'b';
  result: 'win' | 'loss' | 'draw';
  aiElo: number | null;
  timeControl: string;
  trainingMode: string;
  movesCount: number;
  /** 'saved' marks a mid-game replay snapshot kept for study, not a finished game. */
  termination?: string;
}

export interface SiteFacts {
  games: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number | null;
  byColor: { white: RecordBucket; black: RecordBucket };
  byTimeControl: Array<RecordBucket & { timeControl: string }>;
  averageMoves: number | null;
  averageAiElo: number | null;
  recentForm: string[];
}

function emptyBucket(): RecordBucket {
  return { games: 0, wins: 0, losses: 0, draws: 0, winRate: null };
}

export function emptyClockFacts(): ClockFacts {
  return {
    gamesWithClock: 0,
    avgSecondsPerMove: null,
    impulsiveMoves: 0,
    impulsiveRate: null,
    timeTroubleGames: 0,
    timeTroubleLossRate: null,
  };
}

export function emptyMistakeSummary(): MistakeWeekSummary {
  return {
    harvestedCount: 0,
    byPhase: { opening: 0, middlegame: 0, endgame: 0 },
    avgWinLossPct: null,
    dueCount: 0,
    reviewedThisWeek: 0,
  };
}

function finalize(bucket: RecordBucket): RecordBucket {
  bucket.winRate = bucket.games > 0 ? bucket.wins / bucket.games : null;
  return bucket;
}

function addResult(bucket: RecordBucket, result: StoredGame['result']): void {
  bucket.games += 1;
  if (result === 'win') bucket.wins += 1;
  else if (result === 'loss') bucket.losses += 1;
  else bucket.draws += 1;
}

/** Parses `[%clk H:MM:SS]` or `[%clk H:MM:SS.d]` annotations in ply order. */
export function extractPgnClocksSeconds(pgn: string): number[] {
  const clocks: number[] = [];
  const regex = /\[%clk\s+(\d+):(\d{2}):(\d{2}(?:\.\d+)?)\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(pgn)) !== null) {
    const h = Number(match[1]);
    const m = Number(match[2]);
    const s = Number(match[3]);
    if (Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s)) {
      clocks.push(h * 3600 + m * 60 + s);
    }
  }
  return clocks;
}

function parseTimeControlBase(pgn: string): { baseSec: number | null; incSec: number } {
  const tc = header(pgn, 'TimeControl');
  if (!tc) return { baseSec: null, incSec: 0 };
  const parts = tc.split('+');
  const base = Number(parts[0]);
  const inc = parts.length > 1 ? Number(parts[1]) : 0;
  return {
    baseSec: Number.isFinite(base) && base > 0 ? base : null,
    incSec: Number.isFinite(inc) && inc >= 0 ? inc : 0,
  };
}

/**
 * Extracts longitudinal clock discipline metrics from Chess.com / Lichess PGNs:
 * - impulsive moves (< 3s after move 7 in non-bullet games)
 * - time-trouble games (clock drops below 20% of base or < 30s) and their loss rate
 */
export function extractClockMetrics(games: StoredGame[]): ClockFacts {
  let gamesWithClock = 0;
  let totalSpentSec = 0;
  let measuredMoves = 0;
  let impulsiveMoves = 0;
  let nonBulletPostOpeningMoves = 0;
  let timeTroubleGames = 0;
  let timeTroubleLosses = 0;

  for (const game of games) {
    const clocks = extractPgnClocksSeconds(game.pgn);
    if (clocks.length < 4) continue;
    gamesWithClock += 1;

    const { baseSec, incSec } = parseTimeControlBase(game.pgn);
    const isWhite = game.playerColor === 'white';
    const playerClocks: number[] = [];
    for (let i = isWhite ? 0 : 1; i < clocks.length; i += 2) {
      playerClocks.push(clocks[i]);
    }
    if (playerClocks.length < 2) continue;

    const inferredBase = baseSec ?? playerClocks[0];
    const troubleThreshold = Math.min(30, Math.max(10, inferredBase * 0.2));
    const isBullet = game.timeClass === 'bullet';

    let hitTrouble = false;
    for (let mIdx = 0; mIdx < playerClocks.length; mIdx += 1) {
      const remaining = playerClocks[mIdx];
      if (mIdx >= 5 && remaining <= troubleThreshold) {
        hitTrouble = true;
      }
      if (mIdx === 0) continue;
      const spent = Math.max(0, playerClocks[mIdx - 1] + incSec - remaining);
      // Skip first 5 moves (opening theory/pre-moves) when averaging thinking time.
      if (mIdx >= 5) {
        totalSpentSec += spent;
        measuredMoves += 1;
      }
      if (!isBullet && mIdx >= 7) {
        nonBulletPostOpeningMoves += 1;
        if (spent < 3) {
          impulsiveMoves += 1;
        }
      }
    }

    if (hitTrouble) {
      timeTroubleGames += 1;
      if (game.result === 'loss') {
        timeTroubleLosses += 1;
      }
    }
  }

  return {
    gamesWithClock,
    avgSecondsPerMove: measuredMoves > 0 ? Number((totalSpentSec / measuredMoves).toFixed(1)) : null,
    impulsiveMoves,
    impulsiveRate:
      nonBulletPostOpeningMoves > 0
        ? Number((impulsiveMoves / nonBulletPostOpeningMoves).toFixed(3))
        : null,
    timeTroubleGames,
    timeTroubleLossRate:
      timeTroubleGames > 0 ? Number((timeTroubleLosses / timeTroubleGames).toFixed(3)) : null,
  };
}

export function emptySiteFacts(): SiteFacts {
  return {
    games: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    winRate: null,
    byColor: { white: emptyBucket(), black: emptyBucket() },
    byTimeControl: [],
    averageMoves: null,
    averageAiElo: null,
    recentForm: [],
  };
}

export function emptyFacts(weekStart: number, timezone: string): WeeklyFacts {
  return {
    version: 2,
    weekStart,
    weekEnd: weekStart + 7 * 86_400_000,
    timezone,
    totals: emptyBucket(),
    bySource: { chesscom: emptyBucket(), lichess: emptyBucket() },
    byTimeClass: [],
    byColor: { white: emptyBucket(), black: emptyBucket() },
    rating: { first: null, last: null, delta: null, avgOpponent: null },
    openings: [],
    recentForm: [],
    sampleLines: [],
    clockStats: emptyClockFacts(),
    mistakes: emptyMistakeSummary(),
    site: emptySiteFacts(),
  };
}

/**
 * Aggregates one week into the fact bundle. Input order does not matter.
 *
 * `games` are imported external games (Chess.com + Lichess, the `totals` block);
 * `siteMatches` are games played inside this app, reported separately because they
 * are a different population — no rating, an engine opponent, and typically far fewer.
 */
export function computeFacts(
  games: StoredGame[],
  weekStart: number,
  timezone: string,
  siteMatches: SiteMatch[] = [],
  mistakeSummary?: MistakeWeekSummary,
): WeeklyFacts {
  const facts = emptyFacts(weekStart, timezone);
  const ordered = [...games].sort((a, b) => a.endTime - b.endTime);

  const timeClasses = new Map<string, RecordBucket>();
  const openings = new Map<string, RecordBucket & { key: string; label: string }>();
  const opponents: number[] = [];
  const ratings: number[] = [];

  for (const game of ordered) {
    addResult(facts.totals, game.result);
    addResult(facts.byColor[game.playerColor], game.result);
    addResult(facts.bySource[game.source === 'lichess' ? 'lichess' : 'chesscom'], game.result);

    if (!timeClasses.has(game.timeClass)) timeClasses.set(game.timeClass, emptyBucket());
    addResult(timeClasses.get(game.timeClass)!, game.result);

    const opening = openingLabel(game.pgn);
    if (!openings.has(opening.key)) {
      openings.set(opening.key, { ...emptyBucket(), key: opening.key, label: opening.label });
    }
    addResult(openings.get(opening.key)!, game.result);

    if (game.opponentRating !== null) opponents.push(game.opponentRating);
    if (game.playerRating !== null) ratings.push(game.playerRating);
  }

  finalize(facts.totals);
  finalize(facts.bySource.chesscom);
  finalize(facts.bySource.lichess);
  finalize(facts.byColor.white);
  finalize(facts.byColor.black);
  facts.byTimeClass = [...timeClasses.entries()]
    .map(([timeClass, bucket]) => ({ timeClass, ...finalize(bucket) }))
    .sort((a, b) => b.games - a.games);
  facts.openings = [...openings.values()]
    .map((bucket) => ({ ...bucket, ...finalize(bucket) }))
    .sort((a, b) => b.games - a.games || a.label.localeCompare(b.label))
    .slice(0, 6);

  facts.rating = {
    first: ratings.length ? ratings[0] : null,
    last: ratings.length ? ratings[ratings.length - 1] : null,
    delta: ratings.length > 1 ? ratings[ratings.length - 1] - ratings[0] : null,
    avgOpponent: opponents.length
      ? Math.round(opponents.reduce((sum, v) => sum + v, 0) / opponents.length)
      : null,
  };

  facts.recentForm = ordered
    .slice(-10)
    .map((g) => (g.result === 'win' ? 'W' : g.result === 'loss' ? 'L' : 'D'));

  facts.sampleLines = ordered
    .filter((g) => g.result === 'loss')
    .slice(-2)
    .map((g) => {
      const { label } = openingLabel(g.pgn);
      return { label, plies: pgnMoves(g.pgn, 12) };
    });

  facts.clockStats = extractClockMetrics(ordered);
  facts.mistakes = mistakeSummary ?? emptyMistakeSummary();
  facts.site = computeSiteFacts(siteMatches);

  return facts;
}

function computeSiteFacts(matches: SiteMatch[]): SiteFacts {
  const facts = emptySiteFacts();
  if (matches.length === 0) return facts;

  // A saved replay is a position snapshot kept for study, not a finished game. It
  // must not show up as a draw in the weekly report.
  const finished = matches.filter((match) => match.termination !== 'saved');
  if (finished.length === 0) return facts;

  const ordered = [...finished].sort((a, b) => a.timestamp - b.timestamp);
  const byTimeControl = new Map<string, RecordBucket>();
  const moves: number[] = [];
  const elos: number[] = [];

  for (const match of ordered) {
    const result = match.result;

    facts.games += 1;
    if (result === 'win') facts.wins += 1;
    else if (result === 'loss') facts.losses += 1;
    else facts.draws += 1;

    const colorBucket = match.playerColor === 'b' ? facts.byColor.black : facts.byColor.white;
    addResult(colorBucket, result);

    if (!byTimeControl.has(match.timeControl)) byTimeControl.set(match.timeControl, emptyBucket());
    addResult(byTimeControl.get(match.timeControl)!, result);

    if (Number.isFinite(match.movesCount) && match.movesCount > 0) moves.push(match.movesCount);
    if (match.aiElo !== null && Number.isFinite(match.aiElo)) elos.push(match.aiElo);
  }

  facts.winRate = facts.games > 0 ? facts.wins / facts.games : null;
  finalize(facts.byColor.white);
  finalize(facts.byColor.black);
  facts.byTimeControl = [...byTimeControl.entries()]
    .map(([timeControl, bucket]) => ({ timeControl, ...finalize(bucket) }))
    .sort((a, b) => b.games - a.games);

  facts.averageMoves = moves.length
    ? Math.round(moves.reduce((sum, value) => sum + value, 0) / moves.length)
    : null;
  facts.averageAiElo = elos.length
    ? Math.round(elos.reduce((sum, value) => sum + value, 0) / elos.length)
    : null;

  facts.recentForm = ordered
    .slice(-10)
    .map((match) => (match.result === 'win' ? 'W' : match.result === 'loss' ? 'L' : 'D'));

  return facts;
}

/** `match_records` row shape, identical in D1 and node:sqlite. */
export interface SiteMatchRow {
  id: string;
  timestamp: number;
  player_color: string;
  result: string;
  ai_elo: number | null;
  payload_json: string;
}

/**
 * The record payload is JSON, so descriptive fields (time control, move count,
 * the moves themselves) live inside it. Missing or malformed payloads degrade to
 * defaults instead of dropping the game, because the result and timestamp columns
 * are still valid.
 */
export interface SiteMatchPayload {
  timeControl: string;
  trainingMode: string;
  termination: string;
  movesCount: number;
  uciMoves: string[];
  /** Per-ply move quality taken from a stored analysis, when the game has one. */
  qualities: (string | null)[];
}

export function parseSiteMatchPayload(raw: string): SiteMatchPayload {
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(String(raw)) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  const movesCount = Number(payload.movesCount);
  const moves = Array.isArray(payload.uciMoves)
    ? payload.uciMoves.filter((move): move is string => typeof move === 'string')
    : [];

  // The client stores the whole analysis inside the record. It is optional: a game
  // exported before being analysed simply has no annotations.
  const analysis = payload.analysis as { moves?: unknown } | undefined;
  const analysisMoves = Array.isArray(analysis?.moves)
    ? (analysis.moves as { ply?: unknown; quality?: unknown }[])
    : [];
  const qualityByPly = new Map<number, string>();
  for (const item of analysisMoves) {
    if (typeof item?.ply === 'number' && typeof item?.quality === 'string') {
      qualityByPly.set(item.ply, item.quality);
    }
  }
  const qualities = moves.map((_, index) => qualityByPly.get(index + 1) ?? null);

  return {
    timeControl: typeof payload.timeControlLabel === 'string' ? payload.timeControlLabel : 'unknown',
    trainingMode: typeof payload.trainingModeName === 'string' ? payload.trainingModeName : '',
    termination: typeof payload.termination === 'string' ? payload.termination : '',
    movesCount: Number.isFinite(movesCount) && movesCount > 0 ? movesCount : moves.length,
    uciMoves: moves,
    qualities,
  };
}

export function toSiteMatch(row: SiteMatchRow): SiteMatch {
  const payload = parseSiteMatchPayload(row.payload_json);

  return {
    id: String(row.id),
    timestamp: Number(row.timestamp),
    playerColor: row.player_color === 'b' ? 'b' : 'w',
    result: row.result === 'win' ? 'win' : row.result === 'loss' ? 'loss' : 'draw',
    aiElo: row.ai_elo === null ? null : Number(row.ai_elo),
    timeControl: payload.timeControl,
    trainingMode: payload.trainingMode,
    movesCount: payload.movesCount,
    termination: payload.termination,
  };
}
