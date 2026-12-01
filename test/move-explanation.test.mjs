// Move rationale: the text the review panel shows for each ply. The wording matters
// as much as the rating — "blunder" without a reason is not coaching.
import assert from 'node:assert/strict';
import test from 'node:test';

const { buildMoveRationale } = await import('../src/ai/moveExplanation.ts');
const { buildReplayTimeline } = await import('../src/ai/gameReplay.ts');

function frames(uciMoves) {
  return buildReplayTimeline({
    id: 'm1',
    timestamp: 0,
    playerColor: 'w',
    aiElo: 1200,
    aiEloLabel: '1200',
    trainingMode: 'classic',
    trainingModeName: '经典',
    timeControlId: '5+0',
    timeControlLabel: '5+0',
    result: 'loss',
    winnerColor: 'b',
    termination: 'resign',
    movesCount: uciMoves.length,
    uciMoves,
  });
}

function analyzed(overrides = {}) {
  return {
    quality: 'good',
    evalAfterWhiteCp: 20,
    winLossPct: 1,
    bestUci: null,
    mateAfterWhite: undefined,
    ...overrides,
  };
}

function rationale(params) {
  return buildMoveRationale({
    frame: params.frame,
    prevFrame: params.prevFrame ?? null,
    analyzedMove: params.analyzedMove ?? null,
    prevAnalyzedMove: params.prevAnalyzedMove ?? null,
    liveHint: params.liveHint ?? null,
    playerColor: 'w',
    locale: params.locale ?? 'zh',
  });
}

test('the first frame explains how to use the review', () => {
  const [start] = frames(['e2e4']);
  const r = rationale({ frame: start });

  assert.equal(r.quality, 'start');
  assert.equal(r.headline, '初始局面');
  assert.ok(r.explanation.length > 10);
});

test('a best move is labelled and justified', () => {
  const f = frames(['e2e4', 'e7e5']);
  const r = rationale({
    frame: f[1],
    prevFrame: f[0],
    analyzedMove: analyzed({ quality: 'best', bestUci: 'e2e4', evalAfterWhiteCp: 30 }),
    prevAnalyzedMove: analyzed({ evalAfterWhiteCp: 20 }),
  });

  assert.equal(r.badgeLabel, '最佳');
  assert.match(r.headline, /1\./);
  assert.ok(r.explanation.length > 10);
  assert.match(r.evalDeltaText, /→/);
});

test('a blunder says how much it cost and what should have been played', () => {
  const f = frames(['e2e4', 'e7e5', 'f1c4']);
  const r = rationale({
    frame: f[3],
    prevFrame: f[2],
    analyzedMove: analyzed({ quality: 'blunder', winLossPct: 22.4, evalAfterWhiteCp: -280, bestUci: 'g1f3' }),
    prevAnalyzedMove: analyzed({ evalAfterWhiteCp: 15 }),
  });

  assert.equal(r.badgeLabel, '漏着');
  assert.match(r.explanation, /22\.4%/);
  assert.match(r.explanation, /g1→f3|g1f3/, 'names the recommended move');
});

test('an inaccuracy is distinguished from a good move', () => {
  const f = frames(['e2e4', 'e7e5']);
  const r = rationale({
    frame: f[2],
    prevFrame: f[1],
    analyzedMove: analyzed({ quality: 'inaccuracy', winLossPct: 7.5, evalAfterWhiteCp: -60, bestUci: 'g1f3' }),
    prevAnalyzedMove: analyzed({ evalAfterWhiteCp: 25 }),
  });

  assert.equal(r.badgeLabel, '不精确');
  assert.match(r.explanation, /7\.5%/);
});

test('the live threat line is surfaced in its own field', () => {
  const f = frames(['e2e4', 'e7e5']);
  const r = rationale({
    frame: f[2],
    prevFrame: f[1],
    liveHint: { fen: f[2].fen, bestMove: 'b8c6', pv: ['b8c6', 'g1f3'], cpWhite: 15, mateWhite: null },
  });

  assert.ok(r.threatSummary, 'threat summary present');
  assert.match(r.threatSummary, /b8→c6/);
  assert.ok(r.pvReadable);
});

test('english wording follows the locale', () => {
  const f = frames(['e2e4', 'e7e5', 'f1c4']);
  const r = rationale({
    frame: f[3],
    prevFrame: f[2],
    analyzedMove: analyzed({ quality: 'mistake', winLossPct: 12, evalAfterWhiteCp: -120, bestUci: 'g1f3' }),
    prevAnalyzedMove: analyzed({ evalAfterWhiteCp: 20 }),
    locale: 'en',
  });

  assert.equal(r.badgeLabel, 'Mistake');
  assert.match(r.explanation, /12\.0?%/);
});

// ---------------------------------------------------------------------------
// Consequence analysis: "blunder" is only coaching if it says what it cost.
// Position after 1.e4 e5 2.Nf3 Nc6 3.Nxe5: the knight on e5 is attacked by Nc6
// and defended by nothing.
// ---------------------------------------------------------------------------
function knightDroppedFrame() {
  return frames(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f3e5']);
}

test('a mistake names the hanging piece, its square and its value', () => {
  const f = knightDroppedFrame();
  const r = rationale({
    frame: f[5],
    prevFrame: f[4],
    analyzedMove: analyzed({ quality: 'mistake', winLossPct: 14.2, evalAfterWhiteCp: -150, bestUci: 'f1c4' }),
    prevAnalyzedMove: analyzed({ evalAfterWhiteCp: 20 }),
  });

  assert.match(r.explanation, /e5/, 'names the square');
  assert.match(r.explanation, /3 分/, 'names the material cost');
});

test('a blunder explains the loss and the alternative in the same breath', () => {
  const f = knightDroppedFrame();
  const r = rationale({
    frame: f[5],
    prevFrame: f[4],
    analyzedMove: analyzed({ quality: 'blunder', winLossPct: 21.3, evalAfterWhiteCp: -260, bestUci: 'f1c4' }),
    prevAnalyzedMove: analyzed({ evalAfterWhiteCp: 20 }),
  });

  assert.match(r.explanation, /漏着/);
  assert.match(r.explanation, /3 分/);
  assert.match(r.explanation, /f1→c4/, 'names the move that should have been played');
});

test('the suggested move is justified by what it wins', () => {
  const f = frames(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'b1c3']);
  const r = rationale({
    frame: f[5],
    prevFrame: f[4],
    analyzedMove: analyzed({ quality: 'inaccuracy', winLossPct: 8.1, evalAfterWhiteCp: -40, bestUci: 'f3e5' }),
    prevAnalyzedMove: analyzed({ evalAfterWhiteCp: 20 }),
  });

  assert.match(r.explanation, /吃掉对方兵/, 'the reason is concrete material, not a vibe');
  assert.match(r.explanation, /\+1 分/);
});

// ---------------------------------------------------------------------------
// "miss" is not another severity of mistake: it is the case where the position
// offered something (a mate, a piece) and the player walked past it.
// ---------------------------------------------------------------------------
const { classifyMoveQuality } = await import("../src/ai/postGameAnalyzer.ts");

test("a missed forced mate is a miss whatever the score did", () => {
  assert.equal(
    classifyMoveQuality({ winLossPct: 1.5, playedEngineTop: false, bestGain: 0, bestIsMate: true, winBefore: 80 }),
    "miss",
  );
});

test("a missed piece while at least equal is a miss", () => {
  assert.equal(
    classifyMoveQuality({ winLossPct: 18, playedEngineTop: false, bestGain: 3, bestIsMate: false, winBefore: 55 }),
    "miss",
  );
});

test("the same miss while already lost stays an ordinary mistake", () => {
  const quality = classifyMoveQuality({
    winLossPct: 18,
    playedEngineTop: false,
    bestGain: 3,
    bestIsMate: false,
    winBefore: 20,
  });
  assert.equal(quality, "mistake", "no real opportunity when you are already lost");
});

test("a pawn grab does not turn an error into a miss", () => {
  assert.equal(
    classifyMoveQuality({ winLossPct: 18, playedEngineTop: false, bestGain: 1, bestIsMate: false, winBefore: 80 }),
    "mistake",
  );
});

test("playing the engine move is still best, and a small loss is still good", () => {
  assert.equal(
    classifyMoveQuality({ winLossPct: 0, playedEngineTop: true, bestGain: 9, bestIsMate: true, winBefore: 70 }),
    "best",
  );
  assert.equal(
    classifyMoveQuality({ winLossPct: 4, playedEngineTop: false, bestGain: 3, bestIsMate: false, winBefore: 70 }),
    "good",
    "a cheap-looking loss with a tactic available is not automatically a miss",
  );
});

test("the miss rationale names the move that was there", () => {
  const f = frames(["e2e4", "e7e5", "g1f3", "b8c6", "b1c3"]);
  const r = rationale({
    frame: f[5],
    prevFrame: f[4],
    analyzedMove: analyzed({ quality: "miss", winLossPct: 9.2, evalAfterWhiteCp: -20, bestUci: "f3e5" }),
    prevAnalyzedMove: analyzed({ evalAfterWhiteCp: 20 }),
  });

  assert.equal(r.badgeLabel, "错失");
  assert.match(r.explanation, /错失良机/);
  assert.match(r.explanation, /吃掉对方兵/, "says what the missed move would have won");
});

// ---------------------------------------------------------------------------
// Book: opening theory is not graded on engine deltas.
// ---------------------------------------------------------------------------
const { isOpeningBookMove } = await import("../src/ai/postGameAnalyzer.ts");

test("a known opening prefix counts as book", () => {
  // King's Gambit line from the training repertoire.
  assert.equal(isOpeningBookMove(["e2e4", "e7e5", "f2f4"]), true);
  assert.equal(
    isOpeningBookMove(["e2e4", "e7e5", "f2f4", "e5f4", "g1f3", "g7g5", "f1c4", "g5g4"]),
    true,
    "the full line is still book, not only its prefix",
  );
});

test("a sideline that leaves the book is not book", () => {
  assert.equal(isOpeningBookMove(["e2e4", "e7e5", "a2a3"]), false);
  assert.equal(isOpeningBookMove(["a2a4"]), false);
  assert.equal(isOpeningBookMove([]), false);
});

test("book beats every other classification, including a big loss", () => {
  assert.equal(
    classifyMoveQuality({
      winLossPct: 30,
      playedEngineTop: false,
      bestGain: 9,
      bestIsMate: true,
      winBefore: 60,
      isBook: true,
    }),
    "book",
  );
});

test("the book badge explains why it is not graded", () => {
  const f = frames(["e2e4", "e7e5", "g1f3"]);
  const r = rationale({
    frame: f[1],
    prevFrame: f[0],
    analyzedMove: analyzed({ quality: "book", evalAfterWhiteCp: 20, bestUci: "e2e4" }),
    prevAnalyzedMove: analyzed({ evalAfterWhiteCp: 20 }),
    playerColor: "w",
  });

  assert.equal(r.badgeLabel, "开局定式");
  assert.match(r.explanation, /开局定式/);
});

// ---------------------------------------------------------------------------
// Thresholds follow chess.com's expected-points scale: 2 / 5 / 10 / 20.
// ---------------------------------------------------------------------------
const { classifyWinLoss } = await import("../src/ai/postGameAnalyzer.ts");

test("the classification boundaries sit at 2 / 5 / 10 / 20", () => {
  assert.equal(classifyWinLoss(1.9), "best");
  assert.equal(classifyWinLoss(2.1), "good");
  assert.equal(classifyWinLoss(4.9), "good");
  assert.equal(classifyWinLoss(5.1), "inaccuracy");
  assert.equal(classifyWinLoss(9.9), "inaccuracy");
  assert.equal(classifyWinLoss(10.1), "mistake");
  assert.equal(classifyWinLoss(19.9), "mistake");
  assert.equal(classifyWinLoss(20.1), "blunder");
});

// ---------------------------------------------------------------------------
// Accuracy uses lichess's published curve, including its +1 uncertainty bonus.
// ---------------------------------------------------------------------------
const { moveAccuracyFromLoss } = await import("../src/ai/postGameAnalyzer.ts");

test("per-move accuracy follows lichess's curve", () => {
  assert.equal(moveAccuracyFromLoss(0), 100);
  assert.ok(Math.abs(moveAccuracyFromLoss(10) - 64.58) < 0.02, "win-chance drop of 10 points");
  assert.ok(Math.abs(moveAccuracyFromLoss(20) - 41.02) < 0.02);
  assert.equal(moveAccuracyFromLoss(100), 0, "a total collapse floors at zero");
  assert.equal(moveAccuracyFromLoss(45, true), 100, "the engine's own move is 100 by definition");
});

// ---------------------------------------------------------------------------
// Game accuracy: lichess's volatility-weighted mean averaged with the harmonic
// mean. The point is that one disaster cannot be diluted by clean moves.
// ---------------------------------------------------------------------------
const { gameAccuracyFromWinPercents, whiteWinPercent } = await import("../src/ai/postGameAnalyzer.ts");

test("a game with no swings is 100 for both sides", () => {
  assert.deepEqual(gameAccuracyFromWinPercents([50, 50, 50, 50], "w"), { w: 100, b: 100 });
  assert.deepEqual(gameAccuracyFromWinPercents([50], "w"), { w: 100, b: 100 });
});

test("one disaster scores lower than the plain average of the same moves", () => {
  // White: two perfect moves and one that drops 10 points of win probability.
  const series = [50, 50, 50, 50, 50, 40, 0];
  const { w, b } = gameAccuracyFromWinPercents(series, "w");

  const perMove = [100, 100, moveAccuracyFromLoss(10)];
  const arithmetic = perMove.reduce((a, c) => a + c, 0) / perMove.length;

  assert.ok(w < Math.round(arithmetic), `weighted+harmonic (${w}) should be below arithmetic (${Math.round(arithmetic)})`);
  assert.ok(w > 70, "but still recognisably a good game");
  assert.equal(b, 100, "the opponent did nothing wrong");
});

test("a total collapse floors the score", () => {
  const { w } = gameAccuracyFromWinPercents([100, 0, 0], "w");
  assert.equal(w, 0, "harmonic mean drags a zero through");
});

test("the mover is read from the starting colour", () => {
  // Starting as Black, the first pair belongs to Black. White's win probability
  // rising 30 -> 50 is the bad move, and it is Black's.
  const { w, b } = gameAccuracyFromWinPercents([30, 50, 50], "b");
  assert.equal(w, 100, "White made no move");
  assert.ok(b < 50, `Black lost the game's only decision (${b})`);
});

test("mate is a decided position, not a centipawn value", () => {
  assert.equal(whiteWinPercent({ cp: 0, isMate: true, mateIn: 3 }, "w"), 100);
  assert.equal(whiteWinPercent({ cp: 0, isMate: true, mateIn: -3 }, "w"), 0);
  assert.equal(whiteWinPercent({ cp: 0, isMate: true, mateIn: 3 }, "b"), 0);
});

// ---------------------------------------------------------------------------
// Phase accuracy now uses the same aggregation as the whole game, so a game that
// lives entirely in one phase must report the same number in both places.
// ---------------------------------------------------------------------------
const { computeCoachingReport } = await import("../src/ai/postGameAnalyzer.ts");

test("phase accuracy matches whole-game accuracy for a single-phase game", () => {
  const series = [50, 52, 53, 40, 41];
  const moves = [
    { ply: 1, moveNumber: 1, side: "w", uci: "e2e4", displayMove: "e4", evalAfterWhiteCp: 20, whiteWinPct: 52, winLossPct: 0, quality: "best", phase: "opening" },
    { ply: 2, moveNumber: 1, side: "b", uci: "e7e5", displayMove: "e5", evalAfterWhiteCp: 25, whiteWinPct: 53, winLossPct: 1, quality: "good", phase: "opening" },
    { ply: 3, moveNumber: 2, side: "w", uci: "g1f3", displayMove: "Nf3", evalAfterWhiteCp: -60, whiteWinPct: 40, winLossPct: 13, quality: "mistake", phase: "opening" },
    { ply: 4, moveNumber: 2, side: "b", uci: "b8c6", displayMove: "Nc6", evalAfterWhiteCp: -55, whiteWinPct: 41, winLossPct: 1, quality: "good", phase: "opening" },
  ];

  const report = computeCoachingReport({
    record: {
      id: "m1", timestamp: 0, playerColor: "w", aiElo: 1200, aiEloLabel: "1200",
      trainingMode: "classic", trainingModeName: "经典", timeControlId: "5+0", timeControlLabel: "5+0",
      result: "win", winnerColor: "w", termination: "checkmate", movesCount: 4,
      uciMoves: moves.map((m) => m.uci), displayMoves: moves.map((m) => m.displayMove),
    },
    moves,
    whiteAccuracy: 84,
    blackAccuracy: 99,
    initialWinPct: 50,
    playerCastledPly: null,
    earlyQueenMoves: 0,
    peakPlayerCp: 0,
  });

  const wholeGame = gameAccuracyFromWinPercents(series, "w").w;
  assert.equal(report.phases.opening.accuracy, wholeGame, "one phase, one number");
  assert.equal(report.phases.middlegame.accuracy, null);
});
