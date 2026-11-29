// Week boundaries and the deterministic "facts" bundle the model is given.
//
// Everything here is pure so it can run in workerd and Node, and so the numbers a
// report is based on can be recomputed and diffed later.
//
// Scope note: this computes *statistics*, not engine evaluation. There is no
// Stockfish in the server path yet, so no accuracy/blunder numbers are produced and
// the prompt is told not to invent them.

export interface StoredGame {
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

export interface WeeklyFacts {
  version: 1;
  weekStart: number;
  weekEnd: number;
  timezone: string;
  totals: RecordBucket;
  byTimeClass: Array<RecordBucket & { timeClass: string }>;
  byColor: { white: RecordBucket; black: RecordBucket };
  rating: { first: number | null; last: number | null; delta: number | null; avgOpponent: number | null };
  openings: Array<RecordBucket & { key: string; label: string }>;
  /** 'W' | 'L' | 'D', oldest to newest, capped to the last 10. */
  recentForm: string[];
  /** First plies of up to 2 recent losses, so the model can name a real line. */
  sampleLines: Array<{ label: string; plies: string[] }>;
}

function emptyBucket(): RecordBucket {
  return { games: 0, wins: 0, losses: 0, draws: 0, winRate: null };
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

export function emptyFacts(weekStart: number, timezone: string): WeeklyFacts {
  return {
    version: 1,
    weekStart,
    weekEnd: weekStart + 7 * 86_400_000,
    timezone,
    totals: emptyBucket(),
    byTimeClass: [],
    byColor: { white: emptyBucket(), black: emptyBucket() },
    rating: { first: null, last: null, delta: null, avgOpponent: null },
    openings: [],
    recentForm: [],
    sampleLines: [],
  };
}

/** Aggregates one week of games into the fact bundle. Input order does not matter. */
export function computeFacts(games: StoredGame[], weekStart: number, timezone: string): WeeklyFacts {
  const facts = emptyFacts(weekStart, timezone);
  const ordered = [...games].sort((a, b) => a.endTime - b.endTime);

  const timeClasses = new Map<string, RecordBucket>();
  const openings = new Map<string, RecordBucket & { key: string; label: string }>();
  const opponents: number[] = [];
  const ratings: number[] = [];

  for (const game of ordered) {
    addResult(facts.totals, game.result);
    addResult(facts.byColor[game.playerColor], game.result);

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

  return facts;
}
