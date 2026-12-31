// Unit tests for week boundaries, fact aggregation, prompt construction and report
// validation — all pure, no server and no network.
import assert from 'node:assert/strict';
import test from 'node:test';

const { weekStartMs, previousWeekStartMs, computeFacts, pgnMoves, openingLabel } = await import(
  '../shared/week.ts'
);
const { buildReportMessages, parseWeeklyReport, ReportValidationError } = await import(
  '../shared/weeklyReport.ts'
);

const WEEK_MS = 7 * 86_400_000;

function localParts(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms));
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return { weekday: get('weekday'), hour: get('hour'), minute: get('minute') };
}

function storedGame(overrides = {}) {
  return {
    externalId: `g-${Math.random().toString(36).slice(2, 8)}`,
    endTime: Date.parse('2026-11-24T12:00:00Z'),
    timeClass: 'blitz',
    playerColor: 'white',
    result: 'win',
    playerRating: 1500,
    opponentRating: 1490,
    pgn: '[Event "Live Chess"]\n[Opening "Italian Game"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Week boundaries
// ---------------------------------------------------------------------------

test('the week always starts on a local Monday at midnight', () => {
  for (const timeZone of ['UTC', 'Asia/Shanghai', 'America/New_York']) {
    const now = new Date('2026-11-29T10:23:45Z'); // a Sunday
    const start = weekStartMs(now, timeZone);
    const startDate = localParts(start, timeZone);

    assert.equal(startDate.weekday, 'Mon', `${timeZone}: week must start Monday`);
    assert.equal(startDate.hour, '00', `${timeZone}: must be local midnight`);
    assert.equal(startDate.minute, '00', `${timeZone}: must be local midnight`);
    assert.ok(start <= now.getTime(), `${timeZone}: week start must not be in the future`);
    assert.ok(now.getTime() < start + WEEK_MS, `${timeZone}: now must fall inside the week`);
  }
});

test('the Shanghai week starts on Sunday 16:00 UTC', () => {
  const start = weekStartMs(new Date('2026-11-29T10:00:00Z'), 'Asia/Shanghai');
  const asUtc = new Date(start);
  assert.equal(asUtc.getUTCDay(), 0, 'local Monday is the previous UTC Sunday');
  assert.equal(asUtc.getUTCHours(), 16);
});

test('a Monday is its own week start', () => {
  const mondayMorning = new Date('2026-11-23T03:00:00Z'); // Mon 11:00 Shanghai
  const laterSameWeek = new Date('2026-11-28T20:00:00Z'); // Sun 04:00 Shanghai
  const start = weekStartMs(mondayMorning, 'Asia/Shanghai');

  assert.equal(start, weekStartMs(laterSameWeek, 'Asia/Shanghai'));

  // The boundary instant maps to itself, so repeated calls are idempotent.
  assert.equal(weekStartMs(new Date(start), 'Asia/Shanghai'), start);
});

test('the previous week is exactly seven days earlier in a DST-free zone', () => {
  const now = new Date('2026-11-29T10:00:00Z');
  const current = weekStartMs(now, 'Asia/Shanghai');
  const previous = previousWeekStartMs(now, 'Asia/Shanghai');
  assert.equal(current - previous, WEEK_MS);
  assert.equal(localParts(previous, 'Asia/Shanghai').weekday, 'Mon');
});

// ---------------------------------------------------------------------------
// PGN helpers
// ---------------------------------------------------------------------------

test('extracts SAN moves and ignores headers, comments and move numbers', () => {
  const pgn = `[Event "Live Chess"]
[ECO "C50"]

1. e4 {[%clk 0:02:59]} 1... e5 2. Nf3 Nc6 3. Bc4 Bc5 $1 4. c3 1/2-1/2`;
  assert.deepEqual(pgnMoves(pgn, 5), ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
});

test('prefers the Opening header and falls back to the first plies', () => {
  assert.equal(openingLabel('[Opening "Italian Game"]\n\n1. e4 e5').label, 'Italian Game');
  assert.deepEqual(openingLabel('1. e4 e5 2. Nf3 Nc6').key.split(' '), ['e4', 'e5', 'Nf3', 'Nc6']);
  assert.equal(openingLabel('[ECO "B01"]\n\n1. e4 d5').label, 'ECO B01');
});

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

test('an empty week produces empty facts rather than nulls everywhere', () => {
  const facts = computeFacts([], 1_760_000_000_000, 'Asia/Shanghai');
  assert.equal(facts.totals.games, 0);
  assert.equal(facts.totals.winRate, null);
  assert.deepEqual(facts.openings, []);
  assert.deepEqual(facts.recentForm, []);
  assert.equal(facts.rating.delta, null);
});

test('aggregates totals, colours, time classes, openings and rating change', () => {
  const games = [
    storedGame({ result: 'win', playerColor: 'white', timeClass: 'blitz', playerRating: 1500, endTime: 1 }),
    storedGame({ result: 'loss', playerColor: 'black', timeClass: 'blitz', playerRating: 1495, endTime: 2 }),
    storedGame({
      result: 'draw',
      playerColor: 'white',
      timeClass: 'rapid',
      playerRating: 1502,
      endTime: 3,
      pgn: '[Opening "Sicilian Defense"]\n\n1. e4 c5',
    }),
  ];

  const facts = computeFacts(games, 1_760_000_000_000, 'Asia/Shanghai');

  assert.equal(facts.totals.games, 3);
  assert.equal(facts.totals.wins, 1);
  assert.equal(facts.totals.losses, 1);
  assert.equal(facts.totals.draws, 1);
  assert.equal(facts.totals.winRate, 1 / 3);

  assert.equal(facts.byColor.white.games, 2);
  assert.equal(facts.byColor.black.games, 1);

  assert.deepEqual(
    facts.byTimeClass.map((b) => [b.timeClass, b.games]),
    [['blitz', 2], ['rapid', 1]],
  );

  assert.equal(facts.openings.length, 2);
  assert.equal(facts.openings[0].games, 2, 'two games shared the Italian Game');

  assert.equal(facts.rating.first, 1500);
  assert.equal(facts.rating.last, 1502);
  assert.equal(facts.rating.delta, 2);

  assert.deepEqual(facts.recentForm, ['W', 'L', 'D']);
});

test('sample lines are taken from losses only, capped at two', () => {
  const facts = computeFacts(
    [
      storedGame({ result: 'loss', pgn: '[Opening "A"]\n\n1. d4 d5', endTime: 1 }),
      storedGame({ result: 'win', pgn: '[Opening "B"]\n\n1. e4 e5', endTime: 2 }),
      storedGame({ result: 'loss', pgn: '[Opening "C"]\n\n1. c4 e5', endTime: 3 }),
      storedGame({ result: 'loss', pgn: '[Opening "D"]\n\n1. Nf3 d5', endTime: 4 }),
    ],
    0,
    'UTC',
  );

  assert.equal(facts.sampleLines.length, 2);
  assert.deepEqual(facts.sampleLines.map((s) => s.label), ['C', 'D']);
  assert.deepEqual(facts.sampleLines[0].plies.slice(0, 2), ['c4', 'e5']);
});

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

test('the no-games case is called out explicitly in the prompt', () => {
  const facts = computeFacts([], 0, 'Asia/Shanghai');
  const zh = buildReportMessages(facts, 'zh');
  assert.match(zh.user, /本周没有对局/);
  assert.match(zh.system, /只能引用/);

  const en = buildReportMessages(facts, 'en');
  assert.match(en.user, /played no games this week/);
});

test('a week with games does not carry the no-games instruction', () => {
  const facts = computeFacts([storedGame()], 0, 'UTC');
  const messages = buildReportMessages(facts, 'zh');
  assert.doesNotMatch(messages.user, /本周没有对局/);
  assert.match(messages.user, /"totals"/);
});

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const validReport = {
  headline: 'Blitz is improving, endgames are not',
  summary: 'Two wins in three blitz games, but both losses came in longer games.',
  strengths: [{ title: 'Blitz conversion', evidence: '2/3 in blitz with White' }],
  weaknesses: [{ title: 'Long games', evidence: '0/1 in rapid, lost after 40 moves' }],
  trainingPlan: [
    { kind: 'puzzle', title: 'Tactics set', detail: '20 puzzles per day for 4 days focusing on pins' },
    { kind: 'drill', title: 'Rook endgames', detail: '3 Lucena drills, 15 minutes each', targetRef: 'lucena', targetValue: 3 },
  ],
  encouragement: 'Keep the blitz sharpness, it is working.',
};

test('accepts a well-formed report', () => {
  const report = parseWeeklyReport(validReport);
  assert.equal(report.headline, validReport.headline);
  assert.equal(report.trainingPlan.length, 2);
  assert.equal(report.trainingPlan[1].targetRef, 'lucena');
  assert.equal(report.version, 1);
});

test('truncates over-long strings and coerces unknown plan kinds', () => {
  const report = parseWeeklyReport({
    ...validReport,
    headline: 'x'.repeat(200),
    trainingPlan: [{ kind: 'interpretive-dance', title: 't', detail: 'd' }],
  });
  assert.equal(report.headline.length, 60);
  assert.equal(report.trainingPlan[0].kind, 'study');
});

test('rejects output that the UI could not render', () => {
  const cases = [
    [null, /JSON object/],
    [{ ...validReport, headline: '' }, /headline/],
    [{ ...validReport, trainingPlan: [] }, /trainingPlan/],
    [{ ...validReport, strengths: [{ title: 'only title' }] }, /evidence/],
  ];

  for (const [input, pattern] of cases) {
    assert.throws(
      () => parseWeeklyReport(input),
      (err) => err instanceof ReportValidationError && pattern.test(err.message),
      `expected rejection for ${JSON.stringify(input)?.slice(0, 60)}`,
    );
  }
});

// ---------------------------------------------------------------------------
// Site games (played in this app against the engine)
// ---------------------------------------------------------------------------

const siteMatches = [
  { id: 'm1', timestamp: 1, playerColor: 'w', result: 'win', aiElo: 1200, timeControl: '5+0', trainingMode: '经典', movesCount: 40 },
  { id: 'm2', timestamp: 2, playerColor: 'b', result: 'loss', aiElo: 1400, timeControl: '10+0', trainingMode: '经典', movesCount: 60 },
];

test('site games are reported separately and never inflate chess.com totals', () => {
  const facts = computeFacts([], 0, 'UTC', siteMatches);

  assert.equal(facts.totals.games, 0, 'chess.com totals must stay untouched');
  assert.equal(facts.site.games, 2);
  assert.equal(facts.site.wins, 1);
  assert.equal(facts.site.losses, 1);
  assert.equal(facts.site.winRate, 0.5);
  assert.equal(facts.site.byColor.white.games, 1);
  assert.equal(facts.site.byColor.black.games, 1);
  assert.equal(facts.site.byTimeControl.length, 2);
  assert.equal(facts.site.averageMoves, 50);
  assert.equal(facts.site.averageAiElo, 1300);
  assert.deepEqual(facts.site.recentForm, ['W', 'L']);
});

test('a week with only site games is not treated as a week without games', () => {
  const facts = computeFacts([], 0, 'Asia/Shanghai', siteMatches);
  const zh = buildReportMessages(facts, 'zh');
  const en = buildReportMessages(facts, 'en');

  assert.doesNotMatch(zh.user, /本周没有对局/);
  assert.match(zh.user, /facts\.site/);
  assert.match(zh.user, /绝不能相加/);
  assert.match(en.user, /facts\.site/);
  assert.match(en.user, /never add them together/);
});

test('saved replay snapshots are not counted as site draws', () => {
  const saved = {
    ...siteMatches[0],
    id: 'saved-1',
    timestamp: 3,
    result: 'draw',
    termination: 'saved',
  };
  const facts = computeFacts([], 0, 'UTC', [...siteMatches, saved]);

  assert.equal(facts.site.games, 2, 'only finished games count');
  assert.equal(facts.site.draws, 0);
  assert.equal(facts.site.averageMoves, 50);
  assert.deepEqual(facts.site.recentForm, ['W', 'L']);
});

test('the site guidance is absent when the player played nothing here', () => {
  const facts = computeFacts([storedGame()], 0, 'UTC');
  const zh = buildReportMessages(facts, 'zh');
  assert.doesNotMatch(zh.user, /这才是本周的数据/);
  assert.doesNotMatch(zh.user, /绝不能相加/);
  assert.match(zh.user, /"site":\{"games":0/, 'the block is still present, just empty');
});

// ---------------------------------------------------------------------------
// The training-days preference has to reach the model and be checked, otherwise
// the setting is decorative.
// ---------------------------------------------------------------------------

test('the requested number of training days is stated in the prompt', () => {
  const facts = computeFacts([storedGame()], 0, 'UTC');
  assert.match(buildReportMessages(facts, 'zh', 5).user, /每周训练 5 天/);
  assert.match(buildReportMessages(facts, 'en', 5).user, /trains 5 day/);
  assert.doesNotMatch(
    buildReportMessages(facts, 'zh').user,
    /每周训练/,
    'no instruction when the preference is unknown',
  );
});

test('a plan far from the requested size is rejected, a near miss is not', () => {
  const plan = (n) =>
    Array.from({ length: n }, (_, i) => ({ kind: 'puzzle', title: `set ${i}`, detail: '20 puzzles' }));

  // 4 on a 5-day request: accepted, because losing the whole report over one item is worse.
  assert.equal(parseWeeklyReport({ ...validReport, trainingPlan: plan(4) }, 5).trainingPlan.length, 4);
  assert.equal(parseWeeklyReport({ ...validReport, trainingPlan: plan(7) }, 5).trainingPlan.length, 7);

  for (const count of [2, 9]) {
    assert.throws(
      () => parseWeeklyReport({ ...validReport, trainingPlan: plan(count) }, 5),
      (err) => err instanceof ReportValidationError && /expected about 5/.test(err.message),
      `${count} items must not pass for a 5-day plan`,
    );
  }
});
