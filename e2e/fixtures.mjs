export function buildAnalyzedSeedMatch() {
  // Shape must match MatchRecord / MatchAnalysisResult exactly. The previous seed used
  // an older schema (flat `summary`, `san`, `evalBeforeCp`), which made the review panel
  // throw while reading `summary[side].best` — the suite was failing on its own fixture.
  const now = Date.now();
  return {
    id: 'e2e-analyzed-match-1',
    timestamp: now - 60_000,
    playerColor: 'w',
    result: 'loss',
    winnerColor: 'b',
    termination: 'resign',
    aiElo: 1400,
    trainingMode: 'balanced',
    trainingModeName: '均衡实战',
    timeControlId: '10+0',
    timeControlLabel: '10+0',
    openingName: 'Italian Game',
    movesCount: 4,
    durationSec: 42,
    startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    uciMoves: ['e2e4', 'e7e5', 'g1f3', 'b8c6'],
    displayMoves: ['e4', 'e5', 'Nf3', 'Nc6'],
    analysis: {
      analyzedAt: now - 30_000,
      whiteAccuracy: 74,
      blackAccuracy: 88,
      summary: {
        w: { book: 0, best: 2, good: 0, inaccuracy: 0, mistake: 1, blunder: 0, miss: 0 },
        b: { book: 0, best: 2, good: 0, inaccuracy: 0, mistake: 0, blunder: 0, miss: 0 },
      },
      moves: [
        { ply: 1, moveNumber: 1, side: 'w', uci: 'e2e4', displayMove: 'e4', evalAfterWhiteCp: 24, winLossPct: 0, quality: 'best', phase: 'opening' },
        { ply: 2, moveNumber: 1, side: 'b', uci: 'e7e5', displayMove: 'e5', evalAfterWhiteCp: 20, winLossPct: 0.4, quality: 'best', phase: 'opening' },
        // Played Nf3 while the engine wanted Bc4: gives the review board a played/best pair.
        { ply: 3, moveNumber: 2, side: 'w', uci: 'g1f3', displayMove: 'Nf3', evalAfterWhiteCp: -40, winLossPct: 12.5, quality: 'mistake', bestUci: 'f1c4', phase: 'opening' },
        { ply: 4, moveNumber: 2, side: 'b', uci: 'b8c6', displayMove: 'Nc6', evalAfterWhiteCp: -35, winLossPct: 0.6, quality: 'best', phase: 'opening' },
      ],
    },
  };
}

