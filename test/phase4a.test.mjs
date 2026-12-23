import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  OPENING_COURSES,
  getOpeningCourseById,
  createInitialCourseMastery,
  recordOpeningCourseCompletion,
  isOpeningCourseDue,
} from '../shared/openingCourses.ts';
import {
  SPARRING_THINK_GRACE_MS,
  cpToWinPct,
  isOpeningBookExempt,
  evaluateSparringMove,
  normalizeSparringThreatTiming,
  shouldInterruptAfterMove,
  resolveSparringHintVisibility,
} from '../shared/sparringCoach.ts';
import { OPENING_LINES } from '../src/ai/trainingData.ts';

describe('Phase 4A: Classic Opening & Trap Courses Library', () => {
  it('contains 14 curated courses (7 White, 7 Black) with unique IDs and required metadata', () => {
    assert.equal(OPENING_COURSES.length, 14);
    const whiteCount = OPENING_COURSES.filter((c) => c.playerSide === 'w').length;
    const blackCount = OPENING_COURSES.filter((c) => c.playerSide === 'b').length;
    assert.equal(whiteCount, 7);
    assert.equal(blackCount, 7);

    const ids = new Set();
    for (const c of OPENING_COURSES) {
      assert.ok(!ids.has(c.id), `Duplicate course id: ${c.id}`);
      ids.add(c.id);
      assert.ok(c.nameZh && c.nameEn, `${c.id} missing bilingual name`);
      assert.ok(c.taglineZh && c.taglineEn, `${c.id} missing bilingual tagline`);
      assert.ok(c.middlegamePlanZh && c.middlegamePlanEn, `${c.id} missing middlegame plan`);
      assert.ok(c.steps.length >= 6, `${c.id} has too few steps`);
      assert.equal(getOpeningCourseById(c.id)?.id, c.id);
    }
  });

  it('every step UCI and every trap wrongUci across all 14 courses is 100% legal and matches declared SAN', () => {
    for (const course of OPENING_COURSES) {
      const chess = new Chess();
      for (let i = 0; i < course.steps.length; i++) {
        const step = course.steps[i];
        const sideToMove = i % 2 === 0 ? 'w' : 'b';
        assert.equal(
          chess.turn(),
          sideToMove,
          `${course.id} step ${i}: expected turn ${sideToMove}`,
        );

        // Verify all trap wrongUci moves are legal at this exact position
        if (step.traps) {
          for (const trap of step.traps) {
            const probe = new Chess(chess.fen());
            const trapMove = probe.move({
              from: trap.wrongUci.slice(0, 2),
              to: trap.wrongUci.slice(2, 4),
              promotion: trap.wrongUci[4] || undefined,
            });
            assert.ok(
              trapMove,
              `${course.id} step ${i}: trap wrongUci "${trap.wrongUci}" is illegal at FEN ${chess.fen()}`,
            );
            assert.ok(trap.warningZh && trap.warningEn, `${course.id} trap missing bilingual warning`);
          }
        }

        // Verify player-side steps carry Socratic hints
        if (sideToMove === course.playerSide) {
          assert.ok(
            step.hintZh && step.hintEn,
            `${course.id} player step ${i} (${step.san}) missing bilingual hint`,
          );
        }

        const moved = chess.move({
          from: step.uci.slice(0, 2),
          to: step.uci.slice(2, 4),
          promotion: step.uci[4] || undefined,
        });
        assert.ok(
          moved,
          `${course.id} step ${i}: move UCI "${step.uci}" (${step.san}) is illegal at FEN ${chess.fen()}`,
        );
        assert.equal(
          moved.san,
          step.san,
          `${course.id} step ${i}: declared SAN "${step.san}" !== actual SAN "${moved.san}" for UCI "${step.uci}"`,
        );
      }
    }
  });

  it('tracks SM-2 spaced repetition mastery accurately across perfect, good, and heavy-mistake runs', () => {
    const t0 = 1_700_000_000_000;
    const init = createInitialCourseMastery('italian_giuoco_center', t0);
    assert.equal(isOpeningCourseDue(init, t0), false); // never completed -> not due yet

    // Perfect run (0 mistakes -> grade 'easy', 4 days)
    const afterPerfect = recordOpeningCourseCompletion(undefined, 'italian_giuoco_center', 5, 0, t0);
    assert.equal(afterPerfect.completions, 1);
    assert.equal(afterPerfect.perfectRuns, 1);
    assert.equal(afterPerfect.bestAccuracyPct, 100);
    assert.equal(afterPerfect.intervalDays, 4);
    assert.equal(isOpeningCourseDue(afterPerfect, t0 + 1000), false);
    assert.equal(isOpeningCourseDue(afterPerfect, afterPerfect.nextReviewAt + 1), true);

    // 1 mistake run -> grade 'good'
    const afterOneErr = recordOpeningCourseCompletion(undefined, 'london_system_core', 5, 1, t0);
    assert.equal(afterOneErr.perfectRuns, 0);
    assert.equal(afterOneErr.bestAccuracyPct, Math.round((5 / 6) * 100));
    assert.equal(afterOneErr.intervalDays, 1);

    // 4 mistakes -> grade 'again' (short re-review interval)
    const afterLapse = recordOpeningCourseCompletion(afterPerfect, 'italian_giuoco_center', 5, 4, t0 + 10_000);
    assert.equal(afterLapse.completions, 2);
    assert.equal(afterLapse.lapses, 1);
    assert.equal(afterLapse.intervalDays, 0);
  });
});

describe('Phase 4A: Live Guided Sparring Coach', () => {
  it('maps centipawns to bounded win probability monotonically', () => {
    assert.equal(Math.round(cpToWinPct(0)), 50);
    assert.ok(cpToWinPct(300) > 70 && cpToWinPct(300) < 90);
    assert.ok(cpToWinPct(-300) < 30 && cpToWinPct(-300) > 10);
    assert.ok(cpToWinPct(1000) > cpToWinPct(300));
  });

  it('exempts standard opening book moves via isOpeningBookExempt', () => {
    assert.equal(isOpeningBookExempt([], 'e2e4', OPENING_LINES), true);
    assert.equal(isOpeningBookExempt(['e2e4', 'e7e5', 'g1f3'], 'b8c6', OPENING_LINES), true);
    assert.equal(isOpeningBookExempt(['e2e4', 'e7e5', 'g1f3'], 'a7a6', OPENING_LINES), false);
  });

  it('does not trigger when opening-book exempt or when the player played the top move', () => {
    const startFen = new Chess().fen();
    const resExempt = evaluateSparringMove({
      fenBefore: startFen,
      playedUci: 'd2d4',
      bestCandidates: [{ uci: 'e2e4', cp: 30, isMate: false, pv: ['e2e4', 'e7e5'] }],
      playedEvalAfterMoverView: { cp: -180, isMate: false },
      strictness: 'strict',
      bookExempt: true,
    });
    assert.equal(resExempt.triggered, false);
    assert.equal(resExempt.bookExempt, true);

    const resBest = evaluateSparringMove({
      fenBefore: startFen,
      playedUci: 'e2e4',
      bestCandidates: [{ uci: 'e2e4', cp: 30, isMate: false, pv: ['e2e4', 'e7e5'] }],
      strictness: 'strict',
    });
    assert.equal(resBest.triggered, false);
  });

  it('distinguishes gentle vs strict thresholds cleanly', () => {
    // Position after 1. e4 e5 2. Nf3 Nc6
    const chess = new Chess();
    chess.move('e4');
    chess.move('e5');
    chess.move('Nf3');
    chess.move('Nc6');
    const fenBefore = chess.fen();

    // ~85cp loss (a3 vs Bc4): should NOT trigger in gentle, SHOULD trigger in strict
    const params = {
      fenBefore,
      playedUci: 'a2a3',
      bestCandidates: [
        { uci: 'f1c4', cp: 35, isMate: false, pv: ['f1c4', 'f8c5', 'c2c3'] },
        { uci: 'f1b5', cp: 30, isMate: false, pv: ['f1b5', 'a7a6'] },
      ],
      playedEvalAfterMoverView: { cp: -50, isMate: false },
    };

    const gentle = evaluateSparringMove({ ...params, strictness: 'gentle' });
    const strict = evaluateSparringMove({ ...params, strictness: 'strict' });
    assert.equal(gentle.triggered, false);
    assert.equal(strict.triggered, true);
    assert.equal(strict.severity, 'inaccuracy');
    assert.equal(strict.bestFromSq, 'f1');
    assert.equal(strict.bestToSq, 'c4');
  });

  it('detects hanging pieces and builds a non-spoiler Stage 1 clue + concrete Stage 2 explanation', () => {
    // White has a knight on f3 and bishop on c4; plays Nf3-g5? No, play Ng5 where Q on d8 attacks g5!
    const chess = new Chess();
    chess.move('e4');
    chess.move('e5');
    chess.move('Nf3');
    chess.move('d6');
    // Now White plays Nxe5? Actually if White plays Ng5, Black's Qxg5 takes the undefended knight!
    const fenBefore = chess.fen();

    const decision = evaluateSparringMove({
      fenBefore,
      playedUci: 'f3g5',
      bestCandidates: [
        { uci: 'd2d4', cp: 60, isMate: false, pv: ['d2d4', 'e5d4', 'f3d4'] },
      ],
      playedEvalAfterMoverView: { cp: -290, isMate: false },
      strictness: 'gentle',
    });

    assert.equal(decision.triggered, true);
    assert.equal(decision.severity, 'blunder');
    assert.equal(decision.conceptTag, 'hanging');
    assert.equal(decision.bestFromSq, 'd2');
    assert.equal(decision.bestToSq, 'd4');
    // Stage 1 must point out the hanging square (g5) and origin (d2), without spoiling target square d4
    assert.ok(decision.stage1HintZh.includes('g5'));
    assert.ok(decision.stage1HintZh.includes('d2'));
    assert.ok(!decision.stage1HintZh.includes('d4'));
    assert.ok(!decision.stage1HintEn.includes('d4'));
    // Stage 2 reveals exact best SAN (d4) and played SAN (Ng5)
    assert.ok(decision.stage2ExplanationZh.includes('d4'));
    assert.ok(decision.stage2ExplanationZh.includes('Ng5'));
    assert.ok(decision.stage2ExplanationEn.includes('d4'));
    assert.deepEqual(decision.pvSan.slice(0, 2), ['d4', 'exd4']);
  });

  it('triggers on missed forced checkmate and suppresses nagging in already completely won positions', () => {
    // Scholar's mate ready: White can play Qxf7#
    const mateFen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const missedMate = evaluateSparringMove({
      fenBefore: mateFen,
      playedUci: 'd2d3',
      bestCandidates: [{ uci: 'h5f7', cp: 10000, isMate: true, mateIn: 1, pv: ['h5f7'] }],
      playedEvalAfterMoverView: { cp: 80, isMate: false },
      strictness: 'gentle',
    });
    assert.equal(missedMate.triggered, true);
    assert.equal(missedMate.conceptTag, 'missed_mate');
    assert.equal(missedMate.severity, 'blunder');

    // Already completely won (+900cp -> +760cp): should not nag
    const wonFen = '4k3/8/8/8/8/8/3QQ3/4K3 w - - 0 1';
    const quietWon = evaluateSparringMove({
      fenBefore: wonFen,
      playedUci: 'd2c3',
      bestCandidates: [{ uci: 'e2e7', cp: 900, isMate: false, pv: ['e2e7'] }],
      playedEvalAfterMoverView: { cp: 760, isMate: false },
      strictness: 'strict',
    });
    assert.equal(quietWon.triggered, false);
  });

  it('governs threat hint timing without preemptive banners in on_demand or during the 6s grace window', () => {
    // Legacy radar migration & defaults
    assert.equal(normalizeSparringThreatTiming(null, false, 'active'), 'off');
    assert.equal(normalizeSparringThreatTiming(null, true, 'quiet'), 'on_demand');
    assert.equal(normalizeSparringThreatTiming(null, true, 'blunder_only'), 'on_demand');
    assert.equal(normalizeSparringThreatTiming(null, true, 'active'), 'after_think');
    assert.equal(normalizeSparringThreatTiming('immediate', true, 'quiet'), 'immediate');

    // On Demand: never auto-shows threat banner, even with threat present, while allowing manual Ask Coach pull
    const onDemand = resolveSparringHintVisibility({
      enabled: true,
      threatTiming: 'on_demand',
      showLiveDots: true,
      hasThreat: true,
      thinkElapsedMs: 30_000,
    });
    assert.equal(onDemand.showAutoThreatBanner, false);
    assert.equal(onDemand.isAfterThinkReady, false);
    assert.equal(onDemand.canRevealThreatOnPull, true);
    assert.equal(onDemand.showLiveDotSeverity, true);

    // After 6s Think: silent before grace period completes, surfaces cleanly after 6s
    const beforeGrace = resolveSparringHintVisibility({
      enabled: true,
      threatTiming: 'after_think',
      showLiveDots: false,
      hasThreat: true,
      thinkElapsedMs: SPARRING_THINK_GRACE_MS - 500,
    });
    assert.equal(beforeGrace.showAutoThreatBanner, false);
    assert.equal(beforeGrace.isAfterThinkReady, false);
    assert.equal(beforeGrace.canRevealThreatOnPull, true);
    assert.equal(beforeGrace.showLiveDotSeverity, false);

    const afterGrace = resolveSparringHintVisibility({
      enabled: true,
      threatTiming: 'after_think',
      showLiveDots: false,
      hasThreat: true,
      thinkElapsedMs: SPARRING_THINK_GRACE_MS,
    });
    assert.equal(afterGrace.showAutoThreatBanner, true);
    assert.equal(afterGrace.isAfterThinkReady, true);

    // Off: never shows auto-banner and never pulls threat info
    const offVis = resolveSparringHintVisibility({
      enabled: true,
      threatTiming: 'off',
      showLiveDots: true,
      hasThreat: true,
      thinkElapsedMs: 30_000,
    });
    assert.equal(offVis.showAutoThreatBanner, false);
    assert.equal(offVis.canRevealThreatOnPull, false);

    // Immediate: shows right away unless suppressed by review/retrying/checking
    const immediateLive = resolveSparringHintVisibility({
      enabled: true,
      threatTiming: 'immediate',
      showLiveDots: true,
      hasThreat: true,
      thinkElapsedMs: 0,
    });
    assert.equal(immediateLive.showAutoThreatBanner, true);

    const immediateInReview = resolveSparringHintVisibility({
      enabled: true,
      threatTiming: 'immediate',
      showLiveDots: true,
      hasThreat: true,
      thinkElapsedMs: 0,
      inReview: true,
    });
    assert.equal(immediateInReview.showAutoThreatBanner, false);

    // Post-move interruption tiers
    assert.equal(shouldInterruptAfterMove('quiet', { triggered: true, severity: 'blunder' }), false);
    assert.equal(shouldInterruptAfterMove('blunder_only', { triggered: true, severity: 'mistake' }), false);
    assert.equal(shouldInterruptAfterMove('blunder_only', { triggered: true, severity: 'blunder' }), true);
    assert.equal(shouldInterruptAfterMove('active', { triggered: true, severity: 'mistake' }), true);
  });
});

