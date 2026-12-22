import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  DAILY_ENDGAME_BANK,
  DAILY_PUZZLE_BANK,
  buildDailyTrainingPack,
  estimateUserEffectiveElo,
} from '../shared/dailyTraining.ts';

test('Every curated daily puzzle has a valid FEN, matching side, and legal UCI solution', () => {
  assert.ok(DAILY_PUZZLE_BANK.length >= 20, 'should have at least 20 curated puzzles');
  const seenIds = new Set();

  for (const pz of DAILY_PUZZLE_BANK) {
    assert.ok(!seenIds.has(pz.id), `duplicate puzzle id: ${pz.id}`);
    seenIds.add(pz.id);
    assert.ok(pz.solutionUci.length >= 1 && pz.solutionUci.length % 2 === 1, `${pz.id} odd solution plies`);

    const chess = new Chess(pz.fen);
    assert.equal(chess.turn(), pz.playerSide, `${pz.id} turn matches playerSide`);

    for (const uci of pz.solutionUci) {
      const from = uci.slice(0, 2);
      const to = uci.slice(2, 4);
      const promotion = uci.length > 4 ? uci[4] : undefined;
      const mv = chess.move({ from, to, promotion });
      assert.ok(mv, `${pz.id} illegal solution move: ${uci}`);
    }

    if (pz.explanationZh.includes('#') || pz.explanationEn.includes('#')) {
      assert.equal(chess.isCheckmate(), true, `${pz.id} mentions # and must end in checkmate`);
    }
  }
});

test('Every curated daily endgame study has a valid FEN and matching side', () => {
  assert.ok(DAILY_ENDGAME_BANK.length >= 10, 'should have at least 10 curated endgames');
  const seenIds = new Set();

  for (const eg of DAILY_ENDGAME_BANK) {
    assert.ok(!seenIds.has(eg.id), `duplicate endgame id: ${eg.id}`);
    seenIds.add(eg.id);
    const chess = new Chess(eg.fen);
    assert.equal(chess.turn(), eg.playerSide, `${eg.id} turn matches playerSide`);
    assert.ok(chess.moves().length > 0, `${eg.id} has legal moves`);
  }
});

test('buildDailyTrainingPack generates deterministic 3/4/5 packs calibrated to ELO and mistakes', () => {
  const sampleMistake = {
    id: 'm-1',
    source: 'site',
    sourceGameId: 'g-1',
    ply: 18,
    fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
    playerColor: 'w',
    playedUci: 'f3e2',
    bestUci: 'f3f7',
    playedSan: 'Qe2',
    bestSan: 'Qxf7#',
    evalBeforeCp: 900,
    evalAfterCp: 10,
    winLossPct: 45,
    phase: 'opening',
    openingName: 'Italian Game',
    aiElo: 1200,
    note: '',
    easeFactor: 2.5,
    intervalDays: 0,
    repetitions: 0,
    lapses: 0,
    nextReviewAt: 0,
    lastReviewedAt: null,
    createdAt: 1000,
  };

  for (const count of [3, 4, 5]) {
    const packA = buildDailyTrainingPack({
      dateKey: '2026-12-21',
      targetCount: count,
      currentAiElo: 1350,
      mistakes: [sampleMistake],
      nowMs: 10_000,
    });
    const packB = buildDailyTrainingPack({
      dateKey: '2026-12-21',
      targetCount: count,
      currentAiElo: 1350,
      mistakes: [sampleMistake],
      nowMs: 10_000,
    });

    assert.equal(packA.tasks.length, count);
    assert.deepEqual(
      packA.tasks.map((t) => t.id),
      packB.tasks.map((t) => t.id),
      'pack generation must be deterministic for the same day'
    );
    assert.ok(packA.tasks.some((t) => t.kind === 'mistake'), 'includes due user mistake');
    assert.ok(packA.tasks.some((t) => t.kind === 'endgame'), 'includes endgame study');
    assert.ok(packA.tasks.some((t) => t.kind === 'puzzle'), 'includes tactical puzzle');
  }

  const elo = estimateUserEffectiveElo({
    currentAiElo: 1000,
    matches: [
      { id: '1', result: 'win', aiElo: 1500, movesCount: 40 },
      { id: '2', result: 'win', aiElo: 1600, movesCount: 38 },
    ],
    externalRating: 1650,
  });
  assert.ok(elo >= 1500 && elo <= 1750, `expected calibrated ELO near 1600, got ${elo}`);
});
