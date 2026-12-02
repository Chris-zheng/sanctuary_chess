// Unit tests for Phase 2B pure modules: Lichess NDJSON ingestion, SM-2 spaced
// repetition scheduling, PGN clock discipline telemetry, and dual-source facts.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const {
  validateLichessUsername,
  normalizeLichessGame,
  parseLichessNdjson,
  fetchLichessRecentGames,
  LichessError,
} = await import('../shared/lichess.ts');

const {
  DAY_MS,
  scheduleNextReview,
  isValidReviewGrade,
  isPlausibleFen,
  sanitizeMistakeCardInput,
  summarizeMistakeCards,
} = await import('../shared/srs.ts');

const {
  extractPgnClocksSeconds,
  extractClockMetrics,
  computeFacts,
} = await import('../shared/week.ts');

const SAMPLE_FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';

// ---------------------------------------------------------------------------
// Lichess ingestion
// ---------------------------------------------------------------------------

test('validateLichessUsername normalizes valid handles and rejects invalid ones', () => {
  assert.equal(validateLichessUsername(' DrNykterstein '), 'drnykterstein');
  assert.equal(validateLichessUsername('a_b-9'), 'a_b-9');
  assert.equal(validateLichessUsername('x'), null);
  assert.equal(validateLichessUsername('-bad'), null);
  assert.equal(validateLichessUsername('has space'), null);
});

test('parseLichessNdjson filters variants/aborted games and injects Opening/ECO headers', () => {
  const validGame = {
    id: 'abcd1234',
    variant: 'standard',
    speed: 'blitz',
    status: 'mate',
    lastMoveAt: 1_760_000_000_000,
    winner: 'white',
    opening: { eco: 'C50', name: 'Italian Game' },
    players: {
      white: { user: { id: 'magnus', name: 'Magnus' }, rating: 2850 },
      black: { user: { id: 'hikaru', name: 'Hikaru' }, rating: 2820 },
    },
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 1-0',
  };
  const chess960 = { ...validGame, id: 'var960', variant: 'chess960' };
  const aborted = { ...validGame, id: 'abort1', status: 'aborted' };
  const drawAsBlack = {
    id: 'efgh5678',
    variant: 'standard',
    speed: 'rapid',
    status: 'draw',
    createdAt: 1_759_900_000_000,
    opening: { eco: 'B20', name: 'Sicilian Defense' },
    players: {
      white: { user: { id: 'opponent' }, rating: 1600 },
      black: { user: { id: 'magnus' }, rating: 1620 },
    },
    moves: 'e4 c5 Nf3 d6',
  };

  const ndjson = [
    JSON.stringify(validGame),
    JSON.stringify(chess960),
    JSON.stringify(aborted),
    'not valid json',
    JSON.stringify(drawAsBlack),
    JSON.stringify(validGame), // duplicate id
  ].join('\n');

  const games = parseLichessNdjson(ndjson, 'Magnus');
  assert.equal(games.length, 2);
  // Sorted oldest to newest
  assert.equal(games[0].externalId, 'efgh5678');
  assert.equal(games[0].playerColor, 'black');
  assert.equal(games[0].result, 'draw');
  assert.equal(games[0].timeClass, 'rapid');
  assert.match(games[0].pgn, /\[Opening "Sicilian Defense"\]/);
  assert.match(games[0].pgn, /\[ECO "B20"\]/);

  assert.equal(games[1].externalId, 'abcd1234');
  assert.equal(games[1].playerColor, 'white');
  assert.equal(games[1].result, 'win');
  assert.equal(games[1].playerRating, 2850);
  assert.equal(games[1].opponentRating, 2820);
  assert.match(games[1].pgn, /\[Opening "Italian Game"\]/);
});

test('normalizeLichessGame returns null when target player is not in the game', () => {
  const res = normalizeLichessGame(
    {
      id: 'g1',
      variant: 'standard',
      status: 'resign',
      lastMoveAt: 1_760_000_000_000,
      players: {
        white: { user: { id: 'alice' } },
        black: { user: { id: 'bob' } },
      },
      pgn: '1. e4 e5',
    },
    'charlie',
  );
  assert.equal(res, null);
});

test('fetchLichessRecentGames builds incremental since URL and maps 404/429 errors', async () => {
  const now = new Date('2026-10-15T12:00:00Z');
  const lastSynced = now.getTime() - 2 * DAY_MS;
  let capturedUrl = '';
  let capturedHeaders = {};

  const fakeFetch = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = init?.headers ?? {};
    return {
      ok: true,
      status: 200,
      text: async () => '',
    };
  };

  const result = await fetchLichessRecentGames(fakeFetch, 'DrNykterstein', {
    now,
    lastSyncedEndTimeMs: lastSynced,
  });
  assert.equal(result.requestCount, 1);
  assert.equal(result.sinceMs, lastSynced + 1);
  assert.ok(capturedUrl.startsWith('https://lichess.org/api/games/user/drnykterstein?'));
  assert.match(capturedUrl, new RegExp(`since=${lastSynced + 1}`));
  assert.match(capturedUrl, /clocks=true/);
  assert.equal(capturedHeaders.Accept, 'application/x-ndjson');

  await assert.rejects(
    () =>
      fetchLichessRecentGames(
        async () => ({ ok: false, status: 404, text: async () => '' }),
        'nobody_here',
        { now, lastSyncedEndTimeMs: null },
      ),
    (err) => err instanceof LichessError && err.code === 'not_found' && err.status === 404,
  );

  await assert.rejects(
    () =>
      fetchLichessRecentGames(
        async () => ({ ok: false, status: 429, text: async () => '' }),
        'busy_user',
        { now, lastSyncedEndTimeMs: null },
      ),
    (err) => err instanceof LichessError && err.code === 'rate_limited' && err.status === 429,
  );
});

// ---------------------------------------------------------------------------
// SM-2 Spaced Repetition & Blunder Card Validator
// ---------------------------------------------------------------------------

test('scheduleNextReview follows SM-2 progression across good, easy, hard, and again', () => {
  const t0 = 1_760_000_000_000;
  const fresh = { easeFactor: 2.5, intervalDays: 0, repetitions: 0, lapses: 0 };

  const step1 = scheduleNextReview(fresh, 'good', t0);
  assert.equal(step1.repetitions, 1);
  assert.equal(step1.intervalDays, 1);
  assert.equal(step1.nextReviewAt, t0 + 1 * DAY_MS);

  const step2 = scheduleNextReview(step1, 'good', t0);
  assert.equal(step2.repetitions, 2);
  assert.equal(step2.intervalDays, 6);
  assert.equal(step2.nextReviewAt, t0 + 6 * DAY_MS);

  const step3 = scheduleNextReview(step2, 'good', t0);
  assert.equal(step3.repetitions, 3);
  assert.ok(step3.intervalDays >= 12 && step3.intervalDays <= 18);

  const failed = scheduleNextReview(step3, 'again', t0);
  assert.equal(failed.repetitions, 0);
  assert.equal(failed.intervalDays, 0);
  assert.equal(failed.lapses, 1);
  assert.equal(failed.nextReviewAt, t0 + 10 * 60_000);
  assert.ok(failed.easeFactor >= 1.3);

  const easyFresh = scheduleNextReview(fresh, 'easy', t0);
  assert.equal(easyFresh.intervalDays, 4);
  assert.ok(easyFresh.easeFactor > 2.5);

  // Ease factor clamps cleanly inside [1.3, 3.0]
  const minEf = scheduleNextReview({ easeFactor: 1.3, intervalDays: 1, repetitions: 1, lapses: 5 }, 'again', t0);
  assert.equal(minEf.easeFactor, 1.3);
  const maxEf = scheduleNextReview({ easeFactor: 3.0, intervalDays: 10, repetitions: 3, lapses: 0 }, 'easy', t0);
  assert.equal(maxEf.easeFactor, 3.0);

  assert.equal(isValidReviewGrade('good'), true);
  assert.equal(isValidReviewGrade('super'), false);
});

test('sanitizeMistakeCardInput accepts valid cards and rejects bad FEN/UCI/identical moves', () => {
  assert.equal(isPlausibleFen(SAMPLE_FEN), true);
  assert.equal(isPlausibleFen('not-a-fen'), false);
  assert.equal(isPlausibleFen('8/8/8/8/8/8/8 w - - 0 1'), false); // only 7 ranks

  const valid = sanitizeMistakeCardInput({
    source: 'lichess',
    sourceGameId: 'abc123',
    ply: 14,
    fen: SAMPLE_FEN,
    playerColor: 'w',
    playedUci: 'f1b5',
    bestUci: 'd2d4',
    playedSan: 'Bb5',
    bestSan: 'd4',
    winLossPct: 24.67,
    phase: 'opening',
    aiElo: 1455,
  });
  assert.ok(valid);
  assert.equal(valid.winLossPct, 24.7);
  assert.equal(valid.aiElo, 1500);

  // Identical played & best move rejected
  assert.equal(
    sanitizeMistakeCardInput({
      source: 'site',
      sourceGameId: 'm1',
      ply: 10,
      fen: SAMPLE_FEN,
      playerColor: 'w',
      playedUci: 'd2d4',
      bestUci: 'd2d4',
      winLossPct: 20,
      phase: 'middlegame',
    }),
    null,
  );

  // Invalid UCI rejected
  assert.equal(
    sanitizeMistakeCardInput({
      source: 'site',
      sourceGameId: 'm1',
      ply: 10,
      fen: SAMPLE_FEN,
      playerColor: 'w',
      playedUci: 'z9z9',
      bestUci: 'd2d4',
      winLossPct: 20,
      phase: 'middlegame',
    }),
    null,
  );

  // Bad source rejected
  assert.equal(
    sanitizeMistakeCardInput({
      source: 'unknown',
      sourceGameId: 'm1',
      ply: 10,
      fen: SAMPLE_FEN,
      playerColor: 'w',
      playedUci: 'f1b5',
      bestUci: 'd2d4',
      winLossPct: 20,
      phase: 'middlegame',
    }),
    null,
  );
});

test('summarizeMistakeCards counts due, mastered, phases, and sources', () => {
  const now = 1_760_000_000_000;
  const stats = summarizeMistakeCards(
    [
      {
        id: '1',
        source: 'site',
        sourceGameId: 'g1',
        ply: 8,
        fen: SAMPLE_FEN,
        playerColor: 'w',
        playedUci: 'f1b5',
        bestUci: 'd2d4',
        playedSan: '',
        bestSan: '',
        evalBeforeCp: 50,
        evalAfterCp: -200,
        winLossPct: 25,
        phase: 'opening',
        openingName: '',
        aiElo: 1400,
        note: '',
        easeFactor: 2.5,
        intervalDays: 0,
        repetitions: 0,
        lapses: 0,
        nextReviewAt: now - 1000,
        lastReviewedAt: null,
        createdAt: now - 5000,
      },
      {
        id: '2',
        source: 'lichess',
        sourceGameId: 'g2',
        ply: 42,
        fen: SAMPLE_FEN,
        playerColor: 'b',
        playedUci: 'a7a6',
        bestUci: 'd7d5',
        playedSan: '',
        bestSan: '',
        evalBeforeCp: 0,
        evalAfterCp: -300,
        winLossPct: 30,
        phase: 'endgame',
        openingName: '',
        aiElo: 1600,
        note: '',
        easeFactor: 2.6,
        intervalDays: 16,
        repetitions: 3,
        lapses: 0,
        nextReviewAt: now + 10 * DAY_MS,
        lastReviewedAt: now - DAY_MS,
        createdAt: now - 20 * DAY_MS,
      },
    ],
    now,
  );
  assert.equal(stats.total, 2);
  assert.equal(stats.dueNow, 1);
  assert.equal(stats.mastered, 1);
  assert.equal(stats.byPhase.opening, 1);
  assert.equal(stats.byPhase.endgame, 1);
  assert.equal(stats.bySource.site, 1);
  assert.equal(stats.bySource.lichess, 1);
});

// ---------------------------------------------------------------------------
// Clock Telemetry & Dual-Source Weekly Facts
// ---------------------------------------------------------------------------

test('extractPgnClocksSeconds & extractClockMetrics detect impulsive moves and time trouble', () => {
  // 10-move rapid game (300+0) where White plays fast (<3s) on moves 8–10 and enters <30s time trouble
  const pgn = [
    '[TimeControl "300+0"]',
    '[Opening "Italian Game"]',
    '1. e4 {[%clk 0:04:58]} e5 {[%clk 0:04:59]}',
    '2. Nf3 {[%clk 0:04:50]} Nc6 {[%clk 0:04:52]}',
    '3. Bc4 {[%clk 0:04:40]} Bc5 {[%clk 0:04:44]}',
    '4. c3 {[%clk 0:04:20]} Nf6 {[%clk 0:04:30]}',
    '5. d4 {[%clk 0:03:50]} exd4 {[%clk 0:04:10]}',
    '6. cxd4 {[%clk 0:03:10]} Bb4+ {[%clk 0:03:50]}',
    '7. Bd2 {[%clk 0:02:00]} Bxd2+ {[%clk 0:03:30]}',
    '8. Nbxd2 {[%clk 0:01:58]} d5 {[%clk 0:03:10]}', // spent 2s -> impulsive
    '9. exd5 {[%clk 0:00:25]} Nxd5 {[%clk 0:02:50]}', // remaining 25s -> time trouble
    '10. O-O {[%clk 0:00:24]} O-O {[%clk 0:02:30]} 0-1', // spent 1s -> impulsive
  ].join(' ');

  const clocks = extractPgnClocksSeconds(pgn);
  assert.equal(clocks.length, 20);
  assert.equal(clocks[0], 298);
  assert.equal(clocks[18], 24);

  const metrics = extractClockMetrics([
    {
      source: 'chesscom',
      externalId: 'c1',
      endTime: 1_760_000_000_000,
      timeClass: 'blitz',
      playerColor: 'white',
      result: 'loss',
      playerRating: 1400,
      opponentRating: 1420,
      pgn,
    },
  ]);

  assert.equal(metrics.gamesWithClock, 1);
  assert.ok(metrics.avgSecondsPerMove !== null && metrics.avgSecondsPerMove > 0);
  assert.equal(metrics.impulsiveMoves, 2);
  assert.equal(metrics.impulsiveRate, Number((2 / 3).toFixed(3)));
  assert.equal(metrics.timeTroubleGames, 1);
  assert.equal(metrics.timeTroubleLossRate, 1);
});

test('computeFacts separates Chess.com and Lichess in bySource and includes mistakes summary', () => {
  const weekStart = 1_760_000_000_000;
  const facts = computeFacts(
    [
      {
        source: 'chesscom',
        externalId: 'c1',
        endTime: weekStart + 1000,
        timeClass: 'rapid',
        playerColor: 'white',
        result: 'win',
        playerRating: 1500,
        opponentRating: 1490,
        pgn: '[Opening "Italian Game"]\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 1-0',
      },
      {
        source: 'lichess',
        externalId: 'l1',
        endTime: weekStart + 2000,
        timeClass: 'blitz',
        playerColor: 'black',
        result: 'loss',
        playerRating: 1510,
        opponentRating: 1540,
        pgn: '[Opening "Sicilian Defense"]\n1. e4 c5 2. Nf3 d6 1-0',
      },
    ],
    weekStart,
    'UTC',
    [],
    {
      harvestedCount: 4,
      byPhase: { opening: 1, middlegame: 2, endgame: 1 },
      avgWinLossPct: 21.5,
      dueCount: 3,
      reviewedThisWeek: 5,
    },
  );

  assert.equal(facts.version, 2);
  assert.equal(facts.totals.games, 2);
  assert.equal(facts.bySource.chesscom.games, 1);
  assert.equal(facts.bySource.chesscom.wins, 1);
  assert.equal(facts.bySource.lichess.games, 1);
  assert.equal(facts.bySource.lichess.losses, 1);
  assert.equal(facts.mistakes.harvestedCount, 4);
  assert.equal(facts.mistakes.dueCount, 3);
  assert.equal(facts.mistakes.reviewedThisWeek, 5);
});
