// Replay timeline: UCI moves + start position -> per-ply frames the review board
// renders. This is the piece of the new client code that most deserves tests —
// it is pure logic, and a wrong frame silently shows the wrong position.
import assert from 'node:assert/strict';
import test from 'node:test';

const { buildReplayTimeline, isSquareAttacked } = await import('../src/ai/gameReplay.ts');

/** Row 0 is rank 8, column 0 is the a-file. */
const rc = (square) => {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  return [8 - rank, file];
};
const cell = (frame, square) => {
  const [r, c] = rc(square);
  return frame.board[r][c];
};

function match(overrides = {}) {
  return {
    id: 'm1',
    timestamp: 0,
    playerColor: 'w',
    aiElo: 1200,
    aiEloLabel: '1200',
    trainingMode: 'classic',
    trainingModeName: '经典',
    timeControlId: '5+0',
    timeControlLabel: '5+0',
    result: 'win',
    winnerColor: 'w',
    termination: 'checkmate',
    movesCount: 3,
    uciMoves: ['e2e4', 'e7e5', 'g1f3'],
    ...overrides,
  };
}

test('one frame per position, starting from the initial one', () => {
  const frames = buildReplayTimeline(match());

  assert.equal(frames.length, 4, 'start position + one frame per move');
  assert.equal(frames[0].ply, 0);
  assert.equal(frames[0].uci, null);
  assert.equal(frames[0].turn, 'w');

  assert.equal(frames[1].uci, 'e2e4');
  assert.equal(frames[1].displayMove, 'e2→e4', 'the board renders from/to, not SAN');
  assert.equal(frames[1].turn, 'b');
  assert.equal(frames[2].uci, 'e7e5');
});

test('the board follows the moves', () => {
  const frames = buildReplayTimeline(match());

  assert.deepEqual(cell(frames[0], 'e2'), { type: 'p', color: 'w' });
  assert.equal(cell(frames[1], 'e2'), null, 'pawn left e2');
  assert.deepEqual(cell(frames[1], 'e4'), { type: 'p', color: 'w' });
});

test('castling moves both king and rook', () => {
  const frames = buildReplayTimeline(
    match({ uciMoves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6', 'e1g1'] }),
  );
  const last = frames.at(-1);

  assert.deepEqual(cell(last, 'g1'), { type: 'k', color: 'w' });
  assert.deepEqual(cell(last, 'f1'), { type: 'r', color: 'w' });
  assert.equal(cell(last, 'e1'), null);
  assert.equal(cell(last, 'h1'), null);
});

test('captures record the piece and the material balance', () => {
  const frames = buildReplayTimeline(match({ uciMoves: ['e2e4', 'd7d5', 'e4d5'] }));
  const last = frames.at(-1);

  assert.deepEqual(cell(last, 'd5'), { type: 'p', color: 'w' }, 'white pawn now on d5');
  assert.deepEqual(last.capturedByWhite, ['p']);
  assert.equal(last.materialDiffWhite, 1);
});

test('an impossible move leaves the position untouched instead of corrupting it', () => {
  // The third move repeats e2e4 after the pawn already left e2. The builder skips
  // the move but still emits a frame, so the review board shows an unchanged
  // position rather than a broken one.
  const frames = buildReplayTimeline(match({ uciMoves: ['e2e4', 'e7e5', 'e2e4'] }));

  assert.equal(frames.length, 4);
  assert.deepEqual(frames.at(-1).board, frames.at(-2).board);
  assert.equal(frames.at(-1).uci, 'e2e4');
});

test('attack detection agrees with the position', () => {
  const frames = buildReplayTimeline(match());

  assert.equal(isSquareAttacked(frames[0].board, ...rc('e4'), 'w'), false);
  // After 1.e4 the pawn on e4 attacks d5 and f5.
  assert.equal(isSquareAttacked(frames[1].board, ...rc('d5'), 'w'), true);
  assert.equal(isSquareAttacked(frames[1].board, ...rc('d6'), 'w'), false);
});
