import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeMoveTactics,
  analyzeOpponentLastMoveThreat,
  evaluateCaptureSee,
} from '../shared/tacticalAnalyzer.ts';
import { evaluateSparringMove } from '../shared/sparringCoach.ts';
import {
  buildCoachExplainCacheKey,
  generateLocalCoachExplanation,
  parseCoachExplainBody,
} from '../shared/coachExplain.ts';

test('detects hanging queen blunder with concrete refutation SAN and whyBad/opponentPlan/whyBest', () => {
  const fenQ = 'r1bqkbnr/pppp1ppp/2n5/4p3/Q3P3/5N2/PPPP1PPP/RNB1KB1R w KQkq - 2 4';
  const qFacts = analyzeMoveTactics({
    fenBefore: fenQ,
    playedUci: 'a4d4', // Qd4?? hangs queen to Nxd4
    bestUci: 'b1c3',
    refutationPvUci: ['c6d4', 'f3d4', 'e5d4'],
    bestPvUci: ['b1c3', 'g8f6'],
    bestCp: 45,
    playedCp: -780,
    winLossPct: 48,
    userElo: 1200,
  });

  assert.equal(qFacts.playedSan, 'Qd4');
  assert.equal(qFacts.refutationFirstSan, 'Nxd4');
  assert.ok(
    qFacts.motifs.includes('hanging') || qFacts.motifs.includes('bad_trade'),
    `expected hanging/bad_trade motif, got ${qFacts.motifs.join(',')}`,
  );
  assert.ok(qFacts.whyBadZh.includes('d4'), `whyBadZh should cite d4: ${qFacts.whyBadZh}`);
  assert.ok(qFacts.opponentPlanZh.includes('Nxd4'), `opponentPlanZh should cite Nxd4: ${qFacts.opponentPlanZh}`);
  assert.ok(qFacts.whyBestZh.includes('Nc3'), `whyBestZh should cite Nc3: ${qFacts.whyBestZh}`);
});

test('SEE distinguishes 2 attackers vs 1 defender losing trade', () => {
  // White has Rook on d4 defended only by Pawn on e3; Black has Knight on c6 and Bishop on g7 attacking d4.
  const fen = '4k3/6b1/2n5/8/3R4/4P3/8/4K3 b - - 0 1';
  const see = evaluateCaptureSee(fen, 'd4');
  // Black captures R(5), White recaptures N(3), Black recaptures P(1) -> net +3 for Black
  assert.ok(see >= 2, `expected positive SEE for Black capturing defended Rook with 2 attackers, got ${see}`);
});

test('detects knight royal fork (King + Rook) in opponent refutation', () => {
  // White plays a careless pawn move h3?? allowing Nc2+ forking King on e1 and Rook on a1
  const fenBefore = '4k3/8/8/8/1n6/8/PPP3PP/R3K2R w KQ - 0 1';
  const facts = analyzeMoveTactics({
    fenBefore,
    playedUci: 'h2h3',
    bestUci: 'e1d2',
    refutationPvUci: ['b4c2', 'e1d2', 'c2a1'],
    bestPvUci: ['e1d2'],
    bestCp: 40,
    playedCp: -510,
    winLossPct: 38,
  });

  assert.ok(facts.motifs.includes('fork'), `expected fork motif, got ${facts.motifs.join(',')}`);
  assert.equal(facts.refutationFirstSan, 'Nxc2+');
  assert.ok(facts.opponentPlanZh.includes('捉双'), `expected fork explanation in zh: ${facts.opponentPlanZh}`);
});

test('detects back-rank checkmate blunder when rook abandons 1st rank', () => {
  // White rook on e1 guards back rank against Black rook on d8; White plays Re7?? allowing Rd1#
  const fenBefore = '3r2k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';
  const facts = analyzeMoveTactics({
    fenBefore,
    playedUci: 'e1e7',
    bestUci: 'g2g3',
    refutationPvUci: ['d8d1', 'e7e1', 'd1e1'],
    bestPvUci: ['g2g3'],
    bestCp: 0,
    playedCp: -1500,
    winLossPct: 55,
    blunderedIntoMate: true,
    mateInForOpponent: 2,
  });

  assert.ok(
    facts.motifs.includes('back_rank') || facts.motifs.includes('forced_mate'),
    `expected back_rank/forced_mate motif, got ${facts.motifs.join(',')}`,
  );
  assert.ok(facts.opponentPlanZh.includes('Rd1'), `expected Rd1 in opponentPlanZh: ${facts.opponentPlanZh}`);
});

test('detects abandoned defense when defender walks away from an attacked teammate', () => {
  // White Knight on f3 defends White Bishop on d4; Black Rook on d8 attacks d4.
  // White moves Nf3->g5?? abandoning d4 so Rxd4 wins the bishop!
  const fenBefore = '3r2k1/5ppp/8/8/3B4/5N2/5PPP/6K1 w - - 0 1';
  const facts = analyzeMoveTactics({
    fenBefore,
    playedUci: 'f3g5',
    bestUci: 'd4f6',
    refutationPvUci: ['d8d4'],
    bestPvUci: ['d4f6'],
    bestCp: 30,
    playedCp: -340,
    winLossPct: 26,
  });

  assert.equal(facts.abandonedSquare, 'd4');
  assert.ok(
    facts.motifs.includes('abandoned_defense'),
    `expected abandoned_defense motif, got ${facts.motifs.join(',')}`,
  );
  assert.ok(facts.whyBadZh.includes('保护') || facts.whyBadZh.includes('d4'), `expected abandoned defense copy: ${facts.whyBadZh}`);
});

test('detects pin along open diagonal in opponent refutation', () => {
  // Open a5-e1 diagonal (White's d-pawn already on d4): Black plays Bb4 pinning c3 Knight to e1 King
  const fenBefore = 'r1bqkbnr/pppp1ppp/2n5/4p3/3PP3/2N5/PPP2PPP/R1BQKBNR w KQkq - 0 4';
  const facts = analyzeMoveTactics({
    fenBefore,
    playedUci: 'h2h3',
    bestUci: 'g1f3',
    refutationPvUci: ['f8b4'],
    bestPvUci: ['g1f3'],
    bestCp: 50,
    playedCp: -80,
    winLossPct: 10,
  });
  assert.ok(facts.motifs.includes('pin'), `expected pin motif, got ${facts.motifs.join(',')}`);
});

test('P1 Opponent Threat Radar identifies immediate mate-in-1 threat', () => {
  // Black moves Qd8->f6 threatening Qxf2# (backed by Bc5)
  const fenBeforeOpp = 'r1bqk1nr/pppp1ppp/8/2b1p3/4P3/2N5/PPPP1PPP/R1BQKBNR b KQkq - 3 3';
  const fenAfterOpp = 'r1b1k1nr/pppp1ppp/5q2/2b1p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 4 4';
  const threat = analyzeOpponentLastMoveThreat({
    fenBeforeOpp,
    oppMoveUci: 'd8f6',
    fenAfterOpp,
    nullMoveBestUci: 'f6f2',
    nullMovePv: ['f6f2'],
    nullMoveCp: 9999,
    nullMoveIsMate: true,
    nullMoveMateIn: 1,
  });

  assert.equal(threat.hasThreat, true);
  assert.equal(threat.severity, 'high');
  assert.equal(threat.threatUci, 'f6f2');
  assert.ok(threat.headlineZh.includes('Qf6'), `expected Qf6 in radar headline: ${threat.headlineZh}`);
});

test('evaluateSparringMove forwards refutation PV and populates Grandmaster 3-part breakdown', () => {
  const fenBefore = 'r1bqkbnr/pppp1ppp/2n5/4p3/Q3P3/5N2/PPPP1PPP/RNB1KB1R w KQkq - 2 4';
  const decision = evaluateSparringMove({
    fenBefore,
    playedUci: 'a4d4',
    strictness: 'gentle',
    userElo: 1200,
    bestCandidates: [
      { uci: 'b1c3', cp: 45, isMate: false, pv: ['b1c3', 'g8f6'] },
    ],
    playedEvalAfterMoverView: {
      cp: -780,
      isMate: false,
      bestMove: 'c6d4',
      pv: ['c6d4', 'f3d4', 'e5d4'],
    },
  });

  assert.equal(decision.triggered, true);
  assert.equal(decision.severity, 'blunder');
  assert.equal(decision.refutationFirstUci, 'c6d4');
  assert.equal(decision.refutationFirstSan, 'Nxd4');
  assert.ok(decision.whyBadZh.length > 10);
  assert.ok(decision.opponentPlanZh.includes('Nxd4'));
  assert.ok(decision.whyBestZh.includes('Nc3'));
});

test('P2 coachExplain strictly validates FEN/UCI and produces grounded local fallback', () => {
  assert.equal(parseCoachExplainBody({ fenBefore: 'not-a-fen', playedUci: 'e2e4', bestUci: 'd2d4' }), null);
  assert.equal(
    parseCoachExplainBody({
      fenBefore: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      playedUci: 'e2e6',
      bestUci: 'e2e4',
    }),
    null,
  );

  const valid = parseCoachExplainBody({
    fenBefore: 'r1bqkbnr/pppp1ppp/2n5/4p3/Q3P3/5N2/PPPP1PPP/RNB1KB1R w KQkq - 2 4',
    playedUci: 'a4d4',
    bestUci: 'b1c3',
    refutationPvUci: ['c6d4', 'f3d4', 'e5d4'],
    bestPvUci: ['b1c3', 'g8f6'],
    locale: 'zh',
    severity: 'blunder',
    userElo: 1200,
    winLossPct: 48,
  });
  assert.ok(valid);
  const key = buildCoachExplainCacheKey(valid);
  assert.ok(key.startsWith('coach:v1:'));

  const local = generateLocalCoachExplanation(valid);
  assert.equal(local.source, 'local');
  assert.ok(local.headline.length > 4);
  assert.ok(local.opponentIntent.includes('Nxd4'));
  assert.ok(local.takeawayRule.length > 12);
});
