// PGN export: UCI moves in the database must come out as ordinary, tool-readable
// PGN. chess.js does the move legality and SAN, so these tests focus on mapping,
// headers and the "one bad record must not poison the export" rule.
import assert from 'node:assert/strict';
import test from 'node:test';

const { gameToPgn, pgnResult, rowsToPgn } = await import('../shared/pgn.ts');

const TIMESTAMP = Date.UTC(2026, 10, 24, 12, 0, 0);

function row(overrides = {}, payload = {}) {
  return {
    id: 'g1',
    timestamp: TIMESTAMP,
    player_color: 'w',
    result: 'win',
    ai_elo: 1200,
    payload_json: JSON.stringify({
      timeControlLabel: '5+0',
      trainingModeName: '经典',
      termination: 'checkmate',
      movesCount: 3,
      uciMoves: ['e2e4', 'e7e5', 'g1f3'],
      ...payload,
    }),
    ...overrides,
  };
}

test('maps a player-perspective result onto the white/black token', () => {
  assert.equal(pgnResult('win', 'w'), '1-0');
  assert.equal(pgnResult('win', 'b'), '0-1');
  assert.equal(pgnResult('loss', 'w'), '0-1');
  assert.equal(pgnResult('loss', 'b'), '1-0');
  assert.equal(pgnResult('draw', 'w'), '1/2-1/2');
  assert.equal(pgnResult('draw', 'b'), '1/2-1/2');
});

test('produces headers plus SAN movetext', () => {
  const pgn = rowsToPgn([row()]);

  assert.match(pgn, /\[Event "SurvivalOS Wizard Chess"\]/);
  assert.match(pgn, /\[Date "2026\.11\.24"\]/);
  assert.match(pgn, /\[White "Player"\]/);
  assert.match(pgn, /\[Black "SurvivalOS Engine \(1200\)"\]/);
  assert.match(pgn, /\[Result "1-0"\]/);
  assert.match(pgn, /\[TimeControl "5\+0"\]/);
  assert.match(pgn, /1\. e4 e5 2\. Nf3 \*|1\. e4 e5 2\. Nf3 1-0/);
});

test('keeps castling and promotion notation readable', () => {
  const castle = rowsToPgn([
    row({}, { uciMoves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6', 'e1g1'] }),
  ]);
  assert.match(castle, /O-O/);

  const promotion = rowsToPgn([
    row({}, { uciMoves: ['a2a4', 'b7b5', 'a4b5', 'a7a6', 'b5a6', 'c8b7', 'a6b7', 'd8c8', 'b7c8q'] }),
  ]);
  assert.match(promotion, /bxc8=Q#/, 'promotion with mate suffix');
});

test('an unreplayable record is skipped, the rest still export', () => {
  const broken = row({ id: 'g2' }, { uciMoves: ['e2e4', 'e7e5', 'e2e4'] }); // second e2e4 is illegal
  const pgn = rowsToPgn([broken, row()]);

  assert.equal(pgn.match(/\[Event /g)?.length, 1, 'only the valid game survives');
  assert.match(pgn, /1\. e4 e5 2\. Nf3/);
});

test('a record without moves still exports a valid header block', () => {
  const pgn = rowsToPgn([row({}, { uciMoves: [] })]);
  assert.match(pgn, /\[Result "1-0"\]/);
  assert.match(pgn, /1-0\s*$/);
});

test('gameToPgn refuses a malformed UCI string instead of throwing', () => {
  const bad = gameToPgn({
    timestamp: TIMESTAMP,
    playerColor: 'w',
    result: 'win',
    aiElo: null,
    payload: { timeControl: '5+0', trainingMode: '', termination: '', movesCount: 1, uciMoves: ['zz'] },
  });
  assert.equal(bad, null);
});

// ---------------------------------------------------------------------------
// Numeric Annotation Glyphs: the only language-independent annotation in PGN, so
// an exported game can be read by other tools with our ratings intact.
// ---------------------------------------------------------------------------
const { annotateMovetext } = await import("../shared/pgn.ts");

test("NAGs are appended after the move they describe", () => {
  const annotated = annotateMovetext("1. e4 e5 2. Nf3 1-0", ["blunder", null, "best"]);
  assert.equal(annotated, "1. e4 $4 e5 2. Nf3 $1 1-0", "move numbers and the result are untouched");
});

test("ratings without a conventional glyph add nothing", () => {
  assert.equal(annotateMovetext("1. e4 e5", ["good", "book"]), "1. e4 e5");
  assert.equal(annotateMovetext("1. e4 e5", ["inaccuracy", "mistake"]), "1. e4 $6 e5 $2");
  assert.equal(annotateMovetext("1. e4 e5", ["miss", null]), "1. e4 $6 e5");
});

test("an analysed game exports with its annotations", () => {
  const pgn = rowsToPgn([
    row(
      {},
      {
        uciMoves: ["e2e4", "e7e5"],
        analysis: {
          moves: [
            { ply: 1, quality: "blunder" },
            { ply: 2, quality: "book" },
          ],
        },
      },
    ),
  ]);

  assert.match(pgn, /1\. e4 \$4 e5 1-0$/, "blunder is $4, book is not annotated");
});

test("an unanalysed game exports without NAGs", () => {
  const pgn = rowsToPgn([row()]);
  assert.doesNotMatch(pgn, /\$[0-9]/);
});
