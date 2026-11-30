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

  assert.equal(r.badgeLabel, '佳着');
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

  assert.equal(r.badgeLabel, '大漏着');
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

  assert.equal(r.badgeLabel, '不精准');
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

  assert.match(r.explanation, /大漏着/);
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

  assert.match(r.explanation, /白吃对方兵/, 'the reason is concrete material, not a vibe');
  assert.match(r.explanation, /\+1 分/);
});
