// Server-side engine evaluation: the shallow search must find a hung queen, and the
// weekly report prompt must only be allowed to quote what the engine actually measured.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';

const { evaluateChess, analyzeGameWithEngine, analyzeWeekWithEngine, winPercentFromCp } = await import(
  '../shared/engineEval.ts'
);
const { computeFacts } = await import('../shared/week.ts');
const { buildReportMessages } = await import('../shared/weeklyReport.ts');

// 3. Qxe5+?? Nxe5: queen for a pawn.
const BLUNDER_PGN = '1. e4 e5 2. Qh5 Nc6 3. Qxe5+ Nxe5 4. Nf3 d6 5. Nc3 Nf6 6. Be2 Be7 7. O-O O-O';

test('evaluation is symmetric and rewards a central pawn', () => {
  const chess = new Chess();
  assert.equal(evaluateChess(chess), 0);
  chess.move('e4');
  assert.ok(evaluateChess(chess) > 0, 'white is ahead after 1.e4 in a PST engine');
  assert.ok(winPercentFromCp(0) === 50);
  assert.ok(winPercentFromCp(500) > 80);
});

test('the search flags a hung queen as a blunder with the engine preferred move', () => {
  const result = analyzeGameWithEngine(BLUNDER_PGN, {
    playerColor: 'white',
    depth: 1,
    maxPlies: 14,
    budgetMs: 15_000,
  });

  assert.equal(result.games, 1);
  assert.ok(result.plies >= 5);
  assert.equal(result.truncated, false);

  const blunder = result.moments.find((m) => m.san === 'Qxe5+');
  assert.ok(blunder, 'Qxe5+ should be reported as a moment');
  assert.equal(blunder.quality, 'blunder');
  assert.equal(blunder.ply, 5);
  assert.ok(blunder.lossCp >= 300);
  assert.ok(blunder.bestSan && blunder.bestSan !== 'Qxe5+');
  assert.ok(result.accuracy !== null && result.accuracy < 100);
});

test('a quiet game is not accused of blunders', () => {
  const result = analyzeGameWithEngine('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7', {
    playerColor: 'white',
    depth: 1,
    maxPlies: 10,
    budgetMs: 15_000,
  });
  assert.equal(result.games, 1);
  assert.equal(result.blunders, 0);
});

test('the weekly pass aggregates games and reports being cut short', () => {
  const week = analyzeWeekWithEngine([{ pgn: BLUNDER_PGN, playerColor: 'white', endTime: 1 }], {
    depth: 1,
    maxPlies: 4,
    budgetMs: 15_000,
  });
  assert.ok(week);
  assert.equal(week.depth, 1);
  assert.equal(week.games, 1);
  assert.equal(week.plies, 4);
  assert.equal(week.truncated, true);

  assert.equal(analyzeWeekWithEngine([], {}), undefined);
});

test('the report prompt may cite the engine only with the depth and numbers it measured', () => {
  const facts = computeFacts([], Date.UTC(2026, 11, 21), 'UTC');
  facts.totals.games = 1;
  facts.engine = {
    depth: 1,
    games: 1,
    plies: 14,
    accuracy: 76.2,
    avgLossCp: 186,
    blunders: 1,
    mistakes: 0,
    inaccuracies: 4,
    moments: [
      {
        ply: 5,
        moveNumber: 3,
        san: 'Qxe5+',
        bestSan: 'Nc3',
        lossCp: 835,
        quality: 'blunder',
        evalAfterCp: -835,
        phase: 'opening',
      },
    ],
    truncated: false,
  };

  const zh = buildReportMessages(facts, 'zh', 3).user;
  assert.match(zh, /facts\.engine/);
  assert.match(zh, /深度 1/);
  assert.match(zh, /Qxe5\+/);
  assert.match(zh, /Nc3/);
  assert.match(zh, /内部字段名/, 'field-name hygiene rule is present');

  // Without engine facts the prompt must not mention it at all.
  const plain = computeFacts([], Date.UTC(2026, 11, 21), 'UTC');
  assert.doesNotMatch(buildReportMessages(plain, 'zh', 3).user, /facts\.engine/);
});
