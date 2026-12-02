// Phase 2C Automated Tests:
// 1. Longitudinal 5-Axis Radar & Week-over-Week Delta Engine (shared/longitudinalReport.ts)
// 2. Cross-Week Habit Verification ("从练过到学会")
// 3. OTB 3D Blind-Spot Vision Drill Generator & Click Evaluator (shared/otbVisionDrill.ts)
// 4. Launch Intent support for launch=vision
// 5. GET /api/user/weekly/longitudinal endpoint (auth, deltas, cross-week proof, strict account isolation)
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { listenOnSafePort } from './listen.mjs';

const dataDir = await mkdtemp(path.join(tmpdir(), 'wizard-chess-p2c-'));
process.env.WIZARD_CHESS_DATA_DIR = dataDir;
process.env.NODE_ENV = 'production';
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;

const {
  LONGITUDINAL_AXIS_ORDER,
  computeWeeklyRadarPoint,
  computeLongitudinalRadarSeries,
  computeCrossWeekVerification,
} = await import('../shared/longitudinalReport.ts');
const {
  algebraicToRc,
  rcToAlgebraic,
  listVisionChallenges,
  generateVisionChallenge,
  evaluateVisionClick,
} = await import('../shared/otbVisionDrill.ts');
const { parseLaunchIntent } = await import('../shared/launchIntent.ts');
const { createServerApp } = await import('../server.ts');

let server;
let baseUrl;
let d1;

before(async () => {
  const created = await createServerApp({ rateLimit: { disabled: true } });
  d1 = created.d1;
  const listening = await listenOnSafePort(created.app);
  server = listening.server;
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  d1?.close();
  await rm(dataDir, { recursive: true, force: true });
});

const CSRF = { 'x-requested-with': 'WizardChess' };

async function api(pathname, { method = 'GET', body, token } = {}) {
  const headers = { ...CSRF };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // ignore non-JSON
  }
  return { status: res.status, json, text };
}

let seq = 0;
async function registerUser(overrides = {}) {
  seq += 1;
  const username = overrides.username ?? `p2c_user_${Date.now().toString(36)}_${seq}`;
  const password = overrides.password ?? 'StrongPass!123';
  const res = await api('/api/auth/register', {
    method: 'POST',
    body: {
      username,
      email: `${username}@example.com`,
      password,
      ...overrides,
    },
  });
  assert.equal(res.status, 201, `register failed: ${res.text}`);
  return { user: res.json.user, token: res.json.sessionToken };
}

function makeWeeklyFacts(weekStart, overrides = {}) {
  return {
    weekStart,
    weekEnd: weekStart + 7 * 86_400_000,
    totals: { games: 10, wins: 5, losses: 4, draws: 1, winRate: 0.55 },
    byTimeClass: [{ timeClass: 'rapid', games: 10, wins: 5, losses: 4, draws: 1, winRate: 0.55 }],
    byColor: {
      white: { games: 5, wins: 3, losses: 2, draws: 0, winRate: 0.6 },
      black: { games: 5, wins: 2, losses: 2, draws: 1, winRate: 0.5 },
    },
    rating: { first: 1320, last: 1345, delta: 25, avgOpponent: 1330 },
    openings: [
      { key: 'italian', label: 'Italian Game', games: 5, wins: 3, losses: 1, draws: 1, winRate: 0.7 },
      { key: 'sicilian', label: 'Sicilian Defense', games: 5, wins: 2, losses: 3, draws: 0, winRate: 0.4 },
    ],
    recentForm: ['W', 'L', 'W', 'D', 'W'],
    clockStats: {
      gamesWithClock: 8,
      avgSecondsPerMove: 14.5,
      impulsiveMoves: 12,
      impulsiveRate: 0.14,
      timeTroubleGames: 2,
      timeTroubleLossRate: 0.5,
    },
    mistakes: {
      harvestedCount: 4,
      byPhase: { opening: 1, middlegame: 2, endgame: 1 },
      avgWinLossPct: 16,
      dueCount: 3,
      reviewedThisWeek: 5,
    },
    site: {
      games: 4,
      wins: 3,
      losses: 1,
      draws: 0,
      winRate: 0.75,
      byColor: {
        white: { games: 2, wins: 2, losses: 0, draws: 0, winRate: 1 },
        black: { games: 2, wins: 1, losses: 1, draws: 0, winRate: 0.5 },
      },
      byTimeControl: [],
      averageMoves: 44,
      averageAiElo: 1400,
      recentForm: ['W', 'W', 'L', 'W'],
    },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Longitudinal 5-Axis Competency Radar & Deltas
// ---------------------------------------------------------------------------

test('computeWeeklyRadarPoint returns strictly null axes when a week has zero data', () => {
  const emptyFacts = makeWeeklyFacts(1_700_000_000_000, {
    totals: { games: 0, wins: 0, losses: 0, draws: 0, winRate: null },
    openings: [],
    clockStats: {
      gamesWithClock: 0,
      avgSecondsPerMove: null,
      impulsiveMoves: 0,
      impulsiveRate: null,
      timeTroubleGames: 0,
      timeTroubleLossRate: null,
    },
    mistakes: {
      harvestedCount: 0,
      byPhase: { opening: 0, middlegame: 0, endgame: 0 },
      avgWinLossPct: null,
      dueCount: 0,
      reviewedThisWeek: 0,
    },
    site: {
      games: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      winRate: null,
      byColor: {
        white: { games: 0, wins: 0, losses: 0, draws: 0, winRate: null },
        black: { games: 0, wins: 0, losses: 0, draws: 0, winRate: null },
      },
      byTimeControl: [],
      averageMoves: null,
      averageAiElo: null,
      recentForm: [],
    },
  });

  const pt = computeWeeklyRadarPoint(emptyFacts);
  assert.equal(pt.overall, null);
  for (const axis of LONGITUDINAL_AXIS_ORDER) {
    assert.equal(pt.scores[axis], null, `axis ${axis} must not be fabricated`);
  }
});

test('computeLongitudinalRadarSeries sorts weeks chronologically and computes positive WoW deltas', () => {
  const w1 = 1_700_000_000_000;
  const w2 = w1 + 7 * 86_400_000;

  const week1 = makeWeeklyFacts(w1, {
    totals: { games: 10, wins: 3, losses: 7, draws: 0, winRate: 0.3 },
    rating: { first: 1320, last: 1290, delta: -30, avgOpponent: 1310 },
    clockStats: {
      gamesWithClock: 8,
      avgSecondsPerMove: 8,
      impulsiveMoves: 45,
      impulsiveRate: 0.45,
      timeTroubleGames: 5,
      timeTroubleLossRate: 0.8,
    },
    mistakes: {
      harvestedCount: 8,
      byPhase: { opening: 3, middlegame: 4, endgame: 1 },
      avgWinLossPct: 24,
      dueCount: 6,
      reviewedThisWeek: 0,
    },
  });

  const week2 = makeWeeklyFacts(w2, {
    totals: { games: 10, wins: 7, losses: 2, draws: 1, winRate: 0.75 },
    rating: { first: 1290, last: 1340, delta: 50, avgOpponent: 1320 },
    clockStats: {
      gamesWithClock: 8,
      avgSecondsPerMove: 17,
      impulsiveMoves: 8,
      impulsiveRate: 0.08,
      timeTroubleGames: 1,
      timeTroubleLossRate: 0,
    },
    mistakes: {
      harvestedCount: 2,
      byPhase: { opening: 0, middlegame: 1, endgame: 1 },
      avgWinLossPct: 12,
      dueCount: 1,
      reviewedThisWeek: 8,
    },
  });

  // Pass reversed order to verify sorting
  const { weeks, summary } = computeLongitudinalRadarSeries([
    { weekStart: w2, facts: week2 },
    { weekStart: w1, facts: week1 },
  ]);

  assert.equal(weeks.length, 2);
  assert.equal(weeks[0].weekStart, w1);
  assert.equal(weeks[1].weekStart, w2);
  assert.equal(summary.latestWeekStart, w2);
  assert.equal(summary.previousWeekStart, w1);
  assert.ok(summary.overallDelta !== null && summary.overallDelta > 10, 'improved week should have positive overall delta');

  const timeAxis = summary.axes.find((a) => a.id === 'timeDiscipline');
  assert.ok(timeAxis && timeAxis.delta !== null && timeAxis.delta > 15, 'timeDiscipline should jump sharply');
});

// ---------------------------------------------------------------------------
// 2. Cross-Week Habit Verification ("从练过到学会")
// ---------------------------------------------------------------------------

function shortOpeningLossPgn() {
  return '[Event "Live"]\n[Opening "Sicilian Defense"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Bg5 e6 7. f4 Qb6 8. Qd2 Qxb2 9. Rb1 Qa3 10. f5 Nc6 0-1';
}

function middlegameLossPgn() {
  return '[Event "Live"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O O-O 7. Bb3 a6 8. Nbd2 Ba7 9. h3 h6 10. Re1 Re8 11. Nf1 Be6 12. Ng3 Qd7 13. Nh4 d5 14. Qf3 Rad8 15. Nhf5 dxe4 16. dxe4 Bxb3 17. axb3 Qe6 18. Bxh6 gxh6 0-1';
}

function cleanWinPgn() {
  return '[Event "Live"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7 11. Nbd2 Bb7 12. Bc2 Re8 13. Nf1 Bf8 14. Ng3 g6 15. a4 c5 16. d5 c4 17. Bg5 h6 18. Be3 Nc5 19. Qd2 Kh7 1-0';
}

test('computeCrossWeekVerification detects improved recurrence when recent 10 games drop drilled phase blunders', () => {
  const now = Date.now();
  const DAY = 86_400_000;

  // Player drilled middlegame mistake cards ~16 days ago
  const mistakes = Array.from({ length: 6 }, (_, i) => ({
    id: `m-base-${i}`,
    phase: 'middlegame',
    openingName: 'Italian Game',
    source: 'chesscom',
    sourceGameId: `base-${i}`,
    winLossPct: 22,
    repetitions: 3,
    lastReviewedAt: now - 5 * DAY,
    createdAt: now - (16 + i) * DAY,
  }));

  // 10 recent games: 9 wins + only 1 middlegame loss; 10 baseline games: 6 middlegame losses
  const recentGames = Array.from({ length: 10 }, (_, i) => ({
    externalId: `rec-${i}`,
    source: 'chesscom',
    endTime: now - (i + 1) * DAY,
    result: i === 0 ? 'loss' : 'win',
    pgn: i === 0 ? middlegameLossPgn() : cleanWinPgn(),
  }));
  const baselineGames = Array.from({ length: 10 }, (_, i) => ({
    externalId: `base-${i}`,
    source: 'chesscom',
    endTime: now - (15 + i) * DAY,
    result: i < 6 ? 'loss' : 'win',
    pgn: i < 6 ? middlegameLossPgn() : cleanWinPgn(),
  }));

  const v = computeCrossWeekVerification({
    mistakes,
    externalGames: [...recentGames, ...baselineGames],
    nowMs: now,
  });

  assert.equal(v.verdict, 'improved');
  assert.equal(v.focusPhase, 'middlegame');
  assert.equal(v.drilledCardsCount, 6);
  assert.ok(v.deltaPctPoints !== null && v.deltaPctPoints <= -30);
  assert.ok(v.headlineZh.includes('下降'));
});

test('computeCrossWeekVerification returns insufficient_data when fewer than 3 recent games exist', () => {
  const v = computeCrossWeekVerification({
    mistakes: [],
    externalGames: [
      { externalId: 'g1', source: 'lichess', endTime: Date.now(), result: 'loss', pgn: shortOpeningLossPgn() },
    ],
  });
  assert.equal(v.verdict, 'insufficient_data');
  assert.equal(v.baselineRecurrenceRate, null);
  assert.equal(v.recentRecurrenceRate, null);
});

// ---------------------------------------------------------------------------
// 3. OTB 3D Blind-Spot Vision Drill (Knight & Long Diagonal)
// ---------------------------------------------------------------------------

test('otbVisionDrill generates geometrically valid knight_fork and diagonal_sniper challenges', () => {
  const knights = listVisionChallenges('knight');
  const diagonals = listVisionChallenges('diagonal');
  assert.ok(knights.length >= 4, 'should provide multiple knight blind-spot drills');
  assert.ok(diagonals.length >= 4, 'should provide multiple diagonal sniper drills');

  for (const ch of [...knights, ...diagonals]) {
    assert.ok(ch.targetSquares.length >= 1, `challenge ${ch.id} must have >=1 target square`);
    assert.ok(algebraicToRc(ch.focalSquare) !== null);
    for (const sq of ch.targetSquares) {
      const rc = algebraicToRc(sq);
      assert.ok(rc !== null);
      assert.equal(rcToAlgebraic(rc.r, rc.c), sq);
    }
  }

  // Verify the royal fork seed kn_royal_c7 specifically finds c7 (forks e8 King & a8 Rook!)
  const royal = knights.find((c) => c.id === 'kn_royal_c7');
  assert.ok(royal, 'kn_royal_c7 should exist');
  assert.ok(royal.targetSquares.includes('c7'), `expected c7 in ${royal.targetSquares.join(',')}`);
});

test('evaluateVisionClick handles hit, duplicate, miss, and completion accurately', () => {
  const ch = generateVisionChallenge('knight', 0);
  assert.ok(ch.targetSquares.length >= 1);

  // Pick a guaranteed miss (a1 or focal square)
  const focalRc = algebraicToRc(ch.focalSquare);
  const missRes = evaluateVisionClick(ch, [], focalRc.r, focalRc.c);
  assert.equal(missRes.status, 'miss');
  assert.equal(missRes.completed, false);

  // Click through all target squares
  let found = [];
  for (let i = 0; i < ch.targetSquares.length; i++) {
    const rc = algebraicToRc(ch.targetSquares[i]);
    const res = evaluateVisionClick(ch, found, rc.r, rc.c);
    assert.equal(res.status, 'hit');
    found = res.foundSquares;
    if (i < ch.targetSquares.length - 1) {
      assert.equal(res.completed, false);
    } else {
      assert.equal(res.completed, true);
      assert.equal(res.remaining, 0);
    }
  }

  // Re-clicking an already found square returns duplicate
  const dupRc = algebraicToRc(ch.targetSquares[0]);
  const dupRes = evaluateVisionClick(ch, found, dupRc.r, dupRc.c);
  assert.equal(dupRes.status, 'duplicate');
});

test('parseLaunchIntent accepts launch=vision for OTB 3D Vision Drill deep-link', () => {
  const intent = parseLaunchIntent('?launch=vision&title=OTB%203D%20盲区视觉小练习');
  assert.ok(intent);
  assert.equal(intent.kind, 'vision');
  assert.equal(intent.title, 'OTB 3D 盲区视觉小练习');
});

// ---------------------------------------------------------------------------
// 4. GET /api/user/weekly/longitudinal API + Strict Account Isolation
// ---------------------------------------------------------------------------

test('GET /api/user/weekly/longitudinal requires auth, computes user radar + proof, and isolates accounts', async () => {
  const anon = await api('/api/user/weekly/longitudinal');
  assert.equal(anon.status, 401);

  const userA = await registerUser({ username: 'p2c_alpha' });
  const userB = await registerUser({ username: 'p2c_beta' });

  const now = Date.now();
  const DAY = 86_400_000;
  const w1 = now - 21 * DAY;
  const w2 = now - 14 * DAY;

  // Seed 2 weekly reports for User A directly into D1
  await d1.query(
    `INSERT INTO weekly_reports (user_id, week_start, created_at, source, facts_json, report_json, model)
     VALUES (?, ?, ?, 'manual', ?, ?, 'test-model'), (?, ?, ?, 'manual', ?, ?, 'test-model')`,
    [
      userA.user.id,
      w1,
      w1 + DAY,
      JSON.stringify(makeWeeklyFacts(w1, { totals: { games: 8, wins: 3, losses: 5, draws: 0, winRate: 0.375 } })),
      JSON.stringify({ headline: 'W1' }),
      userA.user.id,
      w2,
      w2 + DAY,
      JSON.stringify(makeWeeklyFacts(w2, { totals: { games: 8, wins: 6, losses: 2, draws: 0, winRate: 0.75 } })),
      JSON.stringify({ headline: 'W2' }),
    ]
  );

  // Seed 4 middlegame mistake cards & 8 external games for User A
  for (let i = 0; i < 4; i++) {
    await d1.query(
      `INSERT INTO mistake_cards
        (id, user_id, source, source_game_id, ply, fen, player_color, played_uci, best_uci,
         played_san, best_san, eval_before_cp, eval_after_cp, win_loss_pct, phase,
         opening_name, ai_elo, note, ease_factor, interval_days, repetitions, lapses,
         next_review_at, last_reviewed_at, created_at)
       VALUES (?, ?, 'chesscom', ?, 24, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
               'w', 'e2e4', 'd2d4', 'e4', 'd4', 40, -180, 22, 'middlegame', 'Italian Game',
               1400, '', 2.5, 6, 2, 0, ?, ?, ?)`,
      [`mc-a-${i}`, userA.user.id, `ext-base-${i}`, now + DAY, now - 4 * DAY, now - (17 + i) * DAY]
    );
  }

  for (let i = 0; i < 6; i++) {
    await d1.query(
      `INSERT INTO external_games
        (source, external_id, user_id, end_time, time_class, player_color, result,
         player_rating, opponent_rating, pgn, ingested_at)
       VALUES ('chesscom', ?, ?, ?, 'rapid', 'w', 'win', 1350, 1340, ?, ?)`,
      [`ext-rec-${i}`, userA.user.id, now - (i + 1) * DAY, cleanWinPgn(), now]
    );
  }
  for (let i = 0; i < 6; i++) {
    await d1.query(
      `INSERT INTO external_games
        (source, external_id, user_id, end_time, time_class, player_color, result,
         player_rating, opponent_rating, pgn, ingested_at)
       VALUES ('chesscom', ?, ?, ?, 'rapid', 'w', 'loss', 1310, 1320, ?, ?)`,
      [`ext-base-${i}`, userA.user.id, now - (16 + i) * DAY, middlegameLossPgn(), now]
    );
  }

  const resA = await api('/api/user/weekly/longitudinal', { token: userA.token });
  assert.equal(resA.status, 200, resA.text);
  assert.equal(resA.json.weeks.length, 2);
  assert.equal(resA.json.summary.latestWeekStart, w2);
  assert.equal(resA.json.summary.previousWeekStart, w1);
  assert.equal(resA.json.verification.verdict, 'improved');
  assert.equal(resA.json.verification.focusPhase, 'middlegame');

  // Strict account isolation: User B must see 0 weeks & insufficient_data (zero leakage from User A)
  const resB = await api('/api/user/weekly/longitudinal', { token: userB.token });
  assert.equal(resB.status, 200, resB.text);
  assert.equal(resB.json.weeks.length, 0);
  assert.equal(resB.json.summary.overallCurrent, null);
  assert.equal(resB.json.verification.verdict, 'insufficient_data');
});
