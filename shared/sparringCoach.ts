// Pure Live Guided Sparring Coach (Phase 4A + Grandmaster P0 Upgrade)
//
// Evaluates a player's move against pre-computed Stockfish MultiPV candidates +
// opponent refutation PV and builds a rich 2-stage Socratic coaching decision:
//   - Stage 1 (Non-spoiler conceptual nudge): points out *why* the move gives up
//     advantage (abandoned defense, hanging/bad trade via SEE, fork/pin/skewer/mate)
//     and highlights only the origin square of the better piece + danger square.
//   - Stage 2 (Full Grandmaster breakdown): structured 3-part teaching card:
//     1) Why the played move is flawed (whyBad)
//     2) Opponent's exact punishment tactic & goal (opponentPlan + refutationPv)
//     3) Why the recommended move is stronger (whyBest + bestPv)
import {
  analyzeMoveTactics,
  type TacticalMotifId,
} from './tacticalAnalyzer.ts';

export type SparringStrictness = 'gentle' | 'strict';
export type SparringInterventionMode = 'quiet' | 'blunder_only' | 'active';
export type SparringThreatTiming = 'off' | 'on_demand' | 'after_think' | 'immediate';
export type SparringSeverity = 'none' | 'inaccuracy' | 'mistake' | 'blunder';

/** Independent thinking window (ms) before 'after_think' threat cues appear. */
export const SPARRING_THINK_GRACE_MS = 6000;
export type SparringConceptTag =
  | 'missed_mate'
  | 'hanging'
  | 'tactic'
  | 'king_safety'
  | 'promotion'
  | 'center'
  | 'development'
  | 'positional';

export interface SparringCandidate {
  multipv?: number;
  uci: string;
  cp: number; // centipawns from side-to-move perspective
  isMate: boolean;
  mateIn?: number;
  pv: string[];
}

export interface SparringEvalPoint {
  cp: number; // centipawns from side-to-move BEFORE the move (player perspective)
  isMate: boolean;
  mateIn?: number;
  /** Opponent's strongest immediate reply UCI against the played move */
  bestMove?: string;
  /** Opponent's refutation PV starting from fenAfter (UCI list) */
  pv?: string[];
}

export interface SparringDecision {
  triggered: boolean;
  bookExempt: boolean;
  severity: SparringSeverity;
  conceptTag: SparringConceptTag;
  cpLoss: number;
  winLossPct: number;
  evalBeforeCp: number;
  evalAfterCp: number;
  playedUci: string;
  playedSan: string;
  bestUci: string;
  bestSan: string;
  bestFromSq: string;
  bestToSq: string;
  pvSan: string[];
  bestPvUci: string[];
  /** Opponent refutation details (P0 Grandmaster upgrade) */
  refutationFirstUci: string | null;
  refutationFirstSan: string | null;
  refutationPvUci: string[];
  refutationPvSan: string[];
  dangerSquare: string | null;
  motifs: TacticalMotifId[];
  motifLabelsZh: string[];
  motifLabelsEn: string[];
  whyBadZh: string;
  whyBadEn: string;
  opponentPlanZh: string;
  opponentPlanEn: string;
  whyBestZh: string;
  whyBestEn: string;
  stage1HintZh: string;
  stage1HintEn: string;
  stage2ExplanationZh: string;
  stage2ExplanationEn: string;
}

export function cpToWinPct(cp: number): number {
  const clamped = Math.max(-1800, Math.min(1800, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

export function isOpeningBookExempt(
  uciHistoryBefore: string[],
  playedUci: string,
  bookLines: ReadonlyArray<{ moves: ReadonlyArray<string> }>,
): boolean {
  const ply = uciHistoryBefore.length;
  if (ply > 12) return false;
  for (const line of bookLines) {
    if (line.moves.length <= ply) continue;
    let prefixMatch = true;
    for (let i = 0; i < ply; i++) {
      if (line.moves[i] !== uciHistoryBefore[i]) {
        prefixMatch = false;
        break;
      }
    }
    if (prefixMatch && line.moves[ply] === playedUci) {
      return true;
    }
  }
  return false;
}

function mapMotifsToConceptTag(
  motifs: TacticalMotifId[],
  missedForcedMate: boolean,
  blunderedIntoMate: boolean,
): SparringConceptTag {
  if (missedForcedMate) return 'missed_mate';
  if (blunderedIntoMate || motifs.includes('castling_safety') || motifs.includes('king_exposure')) {
    return 'king_safety';
  }
  if (
    motifs.includes('hanging') ||
    motifs.includes('bad_trade') ||
    motifs.includes('abandoned_defense')
  ) {
    return 'hanging';
  }
  if (motifs.includes('promotion')) return 'promotion';
  if (
    motifs.includes('fork') ||
    motifs.includes('pin') ||
    motifs.includes('skewer') ||
    motifs.includes('discovered_attack') ||
    motifs.includes('removing_defender') ||
    motifs.includes('back_rank') ||
    motifs.includes('counter_attack')
  ) {
    return 'tactic';
  }
  if (motifs.includes('center_control')) return 'center';
  if (motifs.includes('development')) return 'development';
  return 'positional';
}

function formatScoreCp(cp: number, isMate?: boolean, mateIn?: number): string {
  if (isMate && typeof mateIn === 'number') {
    return mateIn > 0 ? `#${mateIn}` : `-#${Math.abs(mateIn)}`;
  }
  const pawns = cp / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

export function evaluateSparringMove(params: {
  fenBefore: string;
  playedUci: string;
  bestCandidates: SparringCandidate[];
  playedEvalAfterMoverView?: SparringEvalPoint | null;
  strictness: SparringStrictness;
  bookExempt?: boolean;
  userElo?: number;
}): SparringDecision {
  const {
    fenBefore,
    playedUci,
    bestCandidates,
    playedEvalAfterMoverView,
    strictness,
    bookExempt = false,
    userElo = 1300,
  } = params;

  const best = bestCandidates[0];
  const fallback: SparringDecision = {
    triggered: false,
    bookExempt,
    severity: 'none',
    conceptTag: 'positional',
    cpLoss: 0,
    winLossPct: 0,
    evalBeforeCp: best?.cp ?? 0,
    evalAfterCp: best?.cp ?? 0,
    playedUci,
    playedSan: playedUci,
    bestUci: best?.uci ?? playedUci,
    bestSan: best?.uci ?? playedUci,
    bestFromSq: (best?.uci ?? playedUci).slice(0, 2),
    bestToSq: (best?.uci ?? playedUci).slice(2, 4),
    pvSan: [],
    bestPvUci: best?.pv ?? [],
    refutationFirstUci: null,
    refutationFirstSan: null,
    refutationPvUci: [],
    refutationPvSan: [],
    dangerSquare: null,
    motifs: [],
    motifLabelsZh: [],
    motifLabelsEn: [],
    whyBadZh: '',
    whyBadEn: '',
    opponentPlanZh: '',
    opponentPlanEn: '',
    whyBestZh: '',
    whyBestEn: '',
    stage1HintZh: '',
    stage1HintEn: '',
    stage2ExplanationZh: '',
    stage2ExplanationEn: '',
  };

  if (!best || !best.uci || best.uci === playedUci || bookExempt) {
    return fallback;
  }

  const matchedCandidate = bestCandidates.find((c) => c.uci === playedUci) || null;
  const candidateRefutationPv =
    matchedCandidate && matchedCandidate.pv.length > 1 ? matchedCandidate.pv.slice(1) : [];

  const playedEval: SparringEvalPoint | null = matchedCandidate
    ? {
        cp: matchedCandidate.cp,
        isMate: matchedCandidate.isMate,
        mateIn: matchedCandidate.mateIn,
        bestMove: playedEvalAfterMoverView?.bestMove ?? candidateRefutationPv[0],
        pv:
          playedEvalAfterMoverView?.pv && playedEvalAfterMoverView.pv.length > 0
            ? playedEvalAfterMoverView.pv
            : candidateRefutationPv,
      }
    : playedEvalAfterMoverView ?? null;

  if (!playedEval) {
    return fallback;
  }

  const bestCp = best.cp;
  const playedCp = playedEval.cp;
  const cpLoss = Math.max(0, Math.round(bestCp - playedCp));
  const winBefore = cpToWinPct(bestCp);
  const winAfter = cpToWinPct(playedCp);
  const winLossPct = Math.max(0, Number((winBefore - winAfter).toFixed(1)));

  const missedForcedMate =
    Boolean(best.isMate && (best.mateIn ?? 0) > 0) &&
    !(playedEval.isMate && (playedEval.mateIn ?? 0) > 0);
  const blunderedIntoMate =
    Boolean(playedEval.isMate && (playedEval.mateIn ?? 0) < 0) &&
    !(best.isMate && (best.mateIn ?? 0) < 0);

  // Avoid nagging in completely decided positions unless the user blunders mate or drops a huge swing
  const alreadyCompletelyWon = playedCp >= 650 && !blunderedIntoMate && !missedForcedMate;
  const alreadyCompletelyLost = bestCp <= -650 && !blunderedIntoMate;

  const minCp = strictness === 'strict' ? 65 : 120;
  const minWinLoss = strictness === 'strict' ? 5.5 : 10.0;

  let triggered = false;
  if (missedForcedMate || blunderedIntoMate) {
    triggered = true;
  } else if (!alreadyCompletelyWon && !alreadyCompletelyLost) {
    triggered = winLossPct >= minWinLoss || cpLoss >= minCp;
  } else if (alreadyCompletelyWon && winLossPct >= 15) {
    triggered = true;
  }

  let severity: SparringSeverity = 'none';
  if (triggered) {
    if (blunderedIntoMate || missedForcedMate || winLossPct >= 20 || cpLoss >= 250) {
      severity = 'blunder';
    } else if (winLossPct >= 11 || cpLoss >= 120) {
      severity = 'mistake';
    } else {
      severity = 'inaccuracy';
    }
  }

  const refutationPvUci =
    playedEval.pv && playedEval.pv.length > 0
      ? playedEval.pv
      : playedEval.bestMove
      ? [playedEval.bestMove]
      : [];

  try {
    const facts = analyzeMoveTactics({
      fenBefore,
      playedUci,
      bestUci: best.uci,
      bestPvUci: best.pv.length > 0 ? best.pv : [best.uci],
      refutationPvUci,
      bestCp,
      playedCp,
      winLossPct,
      missedForcedMate,
      blunderedIntoMate,
      mateInForBest: best.mateIn,
      mateInForOpponent: playedEval.mateIn,
      userElo,
    });

    const conceptTag = mapMotifsToConceptTag(facts.motifs, missedForcedMate, blunderedIntoMate);
    const bestScoreLabel = formatScoreCp(bestCp, best.isMate, best.mateIn);
    const playedScoreLabel = formatScoreCp(playedCp, playedEval.isMate, playedEval.mateIn);

    const stage2ExplanationZh = `${facts.whyBadZh} ${facts.opponentPlanZh} ${facts.whyBestZh}（评估 ${bestScoreLabel} vs ${playedScoreLabel}）`;
    const stage2ExplanationEn = `${facts.whyBadEn} ${facts.opponentPlanEn} ${facts.whyBestEn} (eval ${bestScoreLabel} vs ${playedScoreLabel})`;

    return {
      triggered,
      bookExempt: false,
      severity,
      conceptTag,
      cpLoss,
      winLossPct,
      evalBeforeCp: bestCp,
      evalAfterCp: playedCp,
      playedUci,
      playedSan: facts.playedSan,
      bestUci: best.uci,
      bestSan: facts.bestSan,
      bestFromSq: facts.bestFromSq,
      bestToSq: facts.bestToSq,
      pvSan: facts.bestPvSan,
      bestPvUci: facts.bestPvUci,
      refutationFirstUci: facts.refutationFirstUci,
      refutationFirstSan: facts.refutationFirstSan,
      refutationPvUci: facts.refutationPvUci,
      refutationPvSan: facts.refutationPvSan,
      dangerSquare: facts.dangerSquare,
      motifs: facts.motifs,
      motifLabelsZh: facts.motifLabelsZh,
      motifLabelsEn: facts.motifLabelsEn,
      whyBadZh: facts.whyBadZh,
      whyBadEn: facts.whyBadEn,
      opponentPlanZh: facts.opponentPlanZh,
      opponentPlanEn: facts.opponentPlanEn,
      whyBestZh: facts.whyBestZh,
      whyBestEn: facts.whyBestEn,
      stage1HintZh: facts.stage1HintZh,
      stage1HintEn: facts.stage1HintEn,
      stage2ExplanationZh,
      stage2ExplanationEn,
    };
  } catch {
    const bestFromSq = best.uci.slice(0, 2);
    const bestToSq = best.uci.slice(2, 4);
    return {
      ...fallback,
      triggered,
      severity,
      cpLoss,
      winLossPct,
      evalBeforeCp: bestCp,
      evalAfterCp: playedCp,
      bestFromSq,
      bestToSq,
      stage1HintZh: `这步还有更好的选择，先观察 ${bestFromSq} 上的棋子。`,
      stage1HintEn: `There is a stronger move here—re-examine the piece on ${bestFromSq}.`,
      stage2ExplanationZh: `教练推荐 ${best.uci}，预计可多保住 ${winLossPct.toFixed(1)}% 胜率。`,
      stage2ExplanationEn: `Coach recommends ${best.uci}, preserving ${winLossPct.toFixed(1)}% more win probability.`,
    };
  }
}

export function getDefaultThreatTimingForIntervention(
  mode: SparringInterventionMode,
): SparringThreatTiming {
  if (mode === 'active') return 'after_think';
  return 'on_demand';
}

export function normalizeSparringThreatTiming(
  raw: string | null | undefined,
  legacyRadarEnabled?: boolean,
  intervention: SparringInterventionMode = 'quiet',
): SparringThreatTiming {
  if (raw === 'off' || raw === 'on_demand' || raw === 'after_think' || raw === 'immediate') {
    return raw;
  }
  if (legacyRadarEnabled === false) return 'off';
  return getDefaultThreatTimingForIntervention(intervention);
}

export function shouldInterruptAfterMove(
  intervention: SparringInterventionMode,
  decision: Pick<SparringDecision, 'triggered' | 'severity'> | null | undefined,
): boolean {
  if (!decision?.triggered) return false;
  if (intervention === 'active') return true;
  if (intervention === 'blunder_only') return decision.severity === 'blunder';
  return false;
}

export interface SparringHintVisibilityInput {
  enabled: boolean;
  threatTiming: SparringThreatTiming;
  showLiveDots: boolean;
  hasThreat: boolean;
  thinkElapsedMs: number;
  retrying?: boolean;
  checking?: boolean;
  inReview?: boolean;
}

export interface SparringHintVisibility {
  /** Whether the non-blocking threat banner should automatically surface now. */
  showAutoThreatBanner: boolean;
  /** Whether a subtle post-grace cue is active (never shown in 'off' or 'on_demand'). */
  isAfterThinkReady: boolean;
  /** Whether Ask Coach may reveal threat info when the user explicitly clicks it. */
  canRevealThreatOnPull: boolean;
  /** Whether move dots on the stepper should color-code inaccuracies/mistakes/blunders during live play. */
  showLiveDotSeverity: boolean;
}

export function resolveSparringHintVisibility(
  input: SparringHintVisibilityInput,
): SparringHintVisibility {
  const activePlay =
    input.enabled && !input.retrying && !input.checking && !input.inReview;
  const threatReady = activePlay && input.hasThreat;
  const graceMet = input.thinkElapsedMs >= SPARRING_THINK_GRACE_MS;

  const isAfterThinkReady =
    threatReady && input.threatTiming === 'after_think' && graceMet;

  const showAutoThreatBanner =
    threatReady &&
    (input.threatTiming === 'immediate' || isAfterThinkReady);

  const canRevealThreatOnPull =
    activePlay && input.hasThreat && input.threatTiming !== 'off';

  return {
    showAutoThreatBanner,
    isAfterThinkReady,
    canRevealThreatOnPull,
    showLiveDotSeverity: Boolean(input.showLiveDots),
  };
}

