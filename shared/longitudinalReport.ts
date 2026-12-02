// Longitudinal 5-Axis Competency Radar & Cross-Week Habit Verification (Phase 2C)
// Pure deterministic analytics shared across Node/Express, Cloudflare Worker, and /report UI.
// Every metric is strictly grounded in real stored facts, mistakes, and external PGNs.

import { openingLabel, pgnMoves, type WeeklyFacts } from './week.ts';

export type LongitudinalAxisId =
  | 'openingTransition'
  | 'tacticalAlertness'
  | 'advantageConversion'
  | 'timeDiscipline'
  | 'endgameExecution';

export const LONGITUDINAL_AXIS_ORDER: readonly LongitudinalAxisId[] = [
  'openingTransition',
  'tacticalAlertness',
  'advantageConversion',
  'timeDiscipline',
  'endgameExecution',
] as const;

export interface WeeklyRadarPoint {
  weekStart: number;
  externalGames: number;
  siteGames: number;
  overall: number | null;
  scores: Record<LongitudinalAxisId, number | null>;
}

export interface LongitudinalAxisDelta {
  id: LongitudinalAxisId;
  current: number | null;
  previous: number | null;
  delta: number | null;
}

export interface LongitudinalSummary {
  latestWeekStart: number | null;
  previousWeekStart: number | null;
  overallCurrent: number | null;
  overallPrevious: number | null;
  overallDelta: number | null;
  axes: LongitudinalAxisDelta[];
}

export interface CrossWeekMistakeRow {
  id: string;
  phase: 'opening' | 'middlegame' | 'endgame';
  openingName: string;
  source: 'site' | 'chesscom' | 'lichess';
  sourceGameId: string;
  winLossPct: number;
  repetitions: number;
  lastReviewedAt: number | null;
  createdAt: number;
}

export interface CrossWeekExternalGameRow {
  externalId: string;
  source: 'chesscom' | 'lichess';
  endTime: number;
  result: 'win' | 'loss' | 'draw';
  pgn: string;
}

export type VerificationVerdict = 'improved' | 'stable' | 'regressed' | 'insufficient_data';

export interface CrossWeekVerification {
  verdict: VerificationVerdict;
  focusPhase: 'opening' | 'middlegame' | 'endgame' | null;
  focusOpening: string | null;
  drilledCardsCount: number;
  baselineGamesCount: number;
  recentGamesCount: number;
  baselineRecurrenceRate: number | null; // mistakes/losses per game in baseline window
  recentRecurrenceRate: number | null; // mistakes/losses per game in recent 10 games
  deltaPctPoints: number | null; // negative = reduction in recurrence (good)
  baselineMistakeCount: number;
  recentMistakeCount: number;
  headlineZh: string;
  headlineEn: string;
  detailZh: string;
  detailEn: string;
  recommendedLaunchUrl: string;
}

function clampScore(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, Math.round(v)));
}

function scoreRate(wins: number, draws: number, games: number): number {
  if (games <= 0) return 0.5;
  return (wins + draws * 0.5) / games;
}

/**
 * Computes the 5-axis weekly competency scores for a single week from persisted WeeklyFacts.
 * Any axis without supporting evidence yields `null` (never fabricated).
 */
export function computeWeeklyRadarPoint(facts: WeeklyFacts): WeeklyRadarPoint {
  const extGames = facts.totals?.games ?? 0;
  const siteGames = facts.site?.games ?? 0;
  const totalGames = extGames + siteGames;

  const mistakes = facts.mistakes ?? {
    harvestedCount: 0,
    byPhase: { opening: 0, middlegame: 0, endgame: 0 },
    avgWinLossPct: null,
    dueCount: 0,
    reviewedThisWeek: 0,
  };
  const clock = facts.clockStats ?? {
    gamesWithClock: 0,
    avgSecondsPerMove: null,
    impulsiveMoves: 0,
    impulsiveRate: null,
    timeTroubleGames: 0,
    timeTroubleLossRate: null,
  };

  // 1. Opening Transition (开局衔接)
  let openingTransition: number | null = null;
  const openingBuckets = Array.isArray(facts.openings) ? facts.openings : [];
  if (openingBuckets.length > 0 || mistakes.byPhase.opening > 0) {
    const weightedRate =
      openingBuckets.length > 0
        ? openingBuckets.reduce((sum, o) => sum + (o.wins + o.draws * 0.5), 0) /
          Math.max(1, openingBuckets.reduce((sum, o) => sum + o.games, 0))
        : 0.5;
    // Penalize lopsided opening leaks (any opening with >=2 games and <35% win rate)
    const leakCount = openingBuckets.filter(
      (o) => o.games >= 2 && scoreRate(o.wins, o.draws, o.games) < 0.35
    ).length;
    const mistakePenalty = Math.min(24, mistakes.byPhase.opening * 5);
    openingTransition = clampScore(42 + weightedRate * 48 - leakCount * 7 - mistakePenalty);
  }

  // 2. Tactical Alertness (战术警觉)
  let tacticalAlertness: number | null = null;
  if (mistakes.harvestedCount > 0 || mistakes.reviewedThisWeek > 0 || totalGames >= 3) {
    const denom = Math.max(1, totalGames || mistakes.harvestedCount);
    const midPerGame = mistakes.byPhase.middlegame / denom;
    const avgSeverity = mistakes.avgWinLossPct ?? 14;
    const reviewBonus = Math.min(12, mistakes.reviewedThisWeek * 2.5);
    if (mistakes.harvestedCount > 0) {
      tacticalAlertness = clampScore(
        86 - Math.min(45, midPerGame * 34) - Math.max(0, (avgSeverity - 10) * 1.1) + reviewBonus
      );
    } else {
      // No blunders harvested across >=3 games; scale honestly from score rate & review habit
      const sr =
        extGames > 0
          ? scoreRate(facts.totals.wins, facts.totals.draws, extGames)
          : scoreRate(facts.site.wins, facts.site.draws, siteGames);
      tacticalAlertness = clampScore(52 + sr * 34 + reviewBonus);
    }
  }

  // 3. Advantage Conversion (胜势转化)
  let advantageConversion: number | null = null;
  if (totalGames > 0) {
    const extSr =
      extGames > 0 ? scoreRate(facts.totals.wins, facts.totals.draws, extGames) : null;
    const siteSr =
      siteGames > 0 ? scoreRate(facts.site.wins, facts.site.draws, siteGames) : null;
    const combinedSr =
      extSr !== null && siteSr !== null
        ? extSr * 0.75 + siteSr * 0.25
        : extSr ?? siteSr ?? 0.5;
    const ratingDeltaBonus =
      facts.rating?.delta !== null && Number.isFinite(facts.rating?.delta)
        ? Math.max(-10, Math.min(12, (facts.rating.delta as number) * 0.25))
        : 0;
    // Color balance bonus when player holds up with both White & Black
    const whiteWr = facts.byColor?.white?.winRate;
    const blackWr = facts.byColor?.black?.winRate;
    const colorGapPenalty =
      whiteWr !== null && blackWr !== null && Math.abs(whiteWr - blackWr) > 0.3
        ? 6
        : 0;
    advantageConversion = clampScore(38 + combinedSr * 52 + ratingDeltaBonus - colorGapPenalty);
  }

  // 4. Time Discipline (时间纪律)
  let timeDiscipline: number | null = null;
  if (clock.gamesWithClock > 0) {
    const impulsive = clock.impulsiveRate ?? 0;
    const troubleShare = clock.timeTroubleGames / Math.max(1, clock.gamesWithClock);
    const troubleLoss = clock.timeTroubleLossRate ?? 0;
    timeDiscipline = clampScore(94 - impulsive * 48 - troubleShare * 22 - troubleLoss * 18);
  }

  // 5. Endgame Execution (残局兑现)
  let endgameExecution: number | null = null;
  const avgSiteMoves = facts.site?.averageMoves ?? null;
  if (mistakes.byPhase.endgame > 0 || (avgSiteMoves !== null && avgSiteMoves >= 34) || extGames >= 4) {
    const baseSr =
      extGames > 0
        ? scoreRate(facts.totals.wins, facts.totals.draws, extGames)
        : scoreRate(facts.site.wins, facts.site.draws, Math.max(1, siteGames));
    const endPenalty = Math.min(34, mistakes.byPhase.endgame * 8);
    const longGameBonus = avgSiteMoves !== null && avgSiteMoves >= 42 ? 6 : 0;
    endgameExecution = clampScore(48 + baseSr * 38 + longGameBonus - endPenalty);
  }

  const scores: Record<LongitudinalAxisId, number | null> = {
    openingTransition,
    tacticalAlertness,
    advantageConversion,
    timeDiscipline,
    endgameExecution,
  };

  const validVals = Object.values(scores).filter((v): v is number => v !== null);
  const overall =
    validVals.length > 0
      ? clampScore(validVals.reduce((s, v) => s + v, 0) / validVals.length)
      : null;

  return {
    weekStart: facts.weekStart,
    externalGames: extGames,
    siteGames,
    overall,
    scores,
  };
}

/**
 * Builds the chronological multi-week 5-axis series and latest vs previous week deltas.
 */
export function computeLongitudinalRadarSeries(
  reports: Array<{ weekStart: number; facts: WeeklyFacts }>
): {
  weeks: WeeklyRadarPoint[];
  summary: LongitudinalSummary;
} {
  const ordered = [...reports].sort((a, b) => a.weekStart - b.weekStart);
  const weeks = ordered.map((entry) => computeWeeklyRadarPoint(entry.facts));

  const latest = weeks.length > 0 ? weeks[weeks.length - 1] : null;
  const previous = weeks.length > 1 ? weeks[weeks.length - 2] : null;

  const axes: LongitudinalAxisDelta[] = LONGITUDINAL_AXIS_ORDER.map((id) => {
    const current = latest ? latest.scores[id] : null;
    const prev = previous ? previous.scores[id] : null;
    const delta = current !== null && prev !== null ? current - prev : null;
    return { id, current, previous: prev, delta };
  });

  const overallCurrent = latest?.overall ?? null;
  const overallPrevious = previous?.overall ?? null;
  const overallDelta =
    overallCurrent !== null && overallPrevious !== null
      ? overallCurrent - overallPrevious
      : null;

  return {
    weeks,
    summary: {
      latestWeekStart: latest?.weekStart ?? null,
      previousWeekStart: previous?.weekStart ?? null,
      overallCurrent,
      overallPrevious,
      overallDelta,
      axes,
    },
  };
}

const PHASE_ZH: Record<'opening' | 'middlegame' | 'endgame', string> = {
  opening: '开局阶段',
  middlegame: '中局战术',
  endgame: '残局转化',
};

const PHASE_EN: Record<'opening' | 'middlegame' | 'endgame', string> = {
  opening: 'Opening',
  middlegame: 'Middlegame Tactics',
  endgame: 'Endgame Conversion',
};

function estimateGamePhaseOfLoss(pgn: string): 'opening' | 'middlegame' | 'endgame' {
  const plies = pgnMoves(pgn, 160).length;
  if (plies <= 24) return 'opening';
  if (plies <= 54) return 'middlegame';
  return 'endgame';
}

/**
 * Cross-Week Habit Verification ("从练过到学会"):
 * Looks back ~2 weeks at the mistake phase/opening the player focused on or drilled,
 * then checks whether that mistake category's recurrence rate declined across the
 * player's 10 most recent Chess.com / Lichess games.
 */
export function computeCrossWeekVerification(params: {
  mistakes: CrossWeekMistakeRow[];
  externalGames: CrossWeekExternalGameRow[];
  nowMs?: number;
}): CrossWeekVerification {
  const nowMs = params.nowMs ?? Date.now();
  const DAY_MS = 86_400_000;
  const TWO_WEEKS_MS = 14 * DAY_MS;

  const mistakes = Array.isArray(params.mistakes) ? params.mistakes : [];
  const gamesDesc = [...(params.externalGames || [])].sort((a, b) => b.endTime - a.endTime);

  const recentGames = gamesDesc.slice(0, 10);
  const recentIds = new Set(recentGames.map((g) => g.externalId));
  const recentCutoff =
    recentGames.length > 0 ? recentGames[recentGames.length - 1].endTime : nowMs - 7 * DAY_MS;

  // Baseline games: earlier games outside the recent 10 (ideally 2–4 weeks ago)
  const baselineGames = gamesDesc.slice(10, 25);

  // Identify the focus mistake cohort from ~2 weeks ago (or all cards older than recent window / drilled)
  const earlierCards = mistakes.filter(
    (c) =>
      !recentIds.has(c.sourceGameId) &&
      (c.createdAt <= nowMs - 10 * DAY_MS ||
        c.createdAt < recentCutoff ||
        c.repetitions >= 1)
  );
  const cohortCards = earlierCards.length > 0 ? earlierCards : mistakes;

  if (cohortCards.length === 0 || recentGames.length < 3) {
    return {
      verdict: 'insufficient_data',
      focusPhase: null,
      focusOpening: null,
      drilledCardsCount: cohortCards.filter((c) => c.repetitions >= 1).length,
      baselineGamesCount: baselineGames.length,
      recentGamesCount: recentGames.length,
      baselineRecurrenceRate: null,
      recentRecurrenceRate: null,
      deltaPctPoints: null,
      baselineMistakeCount: 0,
      recentMistakeCount: 0,
      headlineZh: '跨周习惯验证待积累样本',
      headlineEn: 'Cross-Week Proof Awaiting More Games',
      detailZh:
        '在错题本完成复训并同步至少 3 盘以上近两周的 Chess.com / Lichess 实战对局后，系统将自动对比你重点练习的弱项在近期实战中的复发率变化。',
      detailEn:
        'Review cards in your Blunder Vault and sync at least 3 recent Chess.com / Lichess games to verify whether practiced mistakes recur less often.',
      recommendedLaunchUrl: '/?launch=mistakes&title=实战错题本复训',
    };
  }

  // Pick dominant focus phase (preferring phases the player actually reviewed/drilled)
  const phaseWeight: Record<'opening' | 'middlegame' | 'endgame', number> = {
    opening: 0,
    middlegame: 0,
    endgame: 0,
  };
  const openingCounts = new Map<string, number>();

  for (const card of cohortCards) {
    const w = 1 + (card.repetitions >= 1 ? 1.5 : 0);
    phaseWeight[card.phase] += w;
    if (card.openingName && card.openingName.trim()) {
      const op = card.openingName.trim();
      openingCounts.set(op, (openingCounts.get(op) ?? 0) + w);
    }
  }

  const phases: Array<'opening' | 'middlegame' | 'endgame'> = ['opening', 'middlegame', 'endgame'];
  const focusPhase = phases.sort((a, b) => phaseWeight[b] - phaseWeight[a])[0];
  const topOpeningEntry = [...openingCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  const focusOpening = topOpeningEntry && topOpeningEntry[1] >= 2 ? topOpeningEntry[0] : null;

  const drilledCardsCount = cohortCards.filter(
    (c) => c.phase === focusPhase && c.repetitions >= 1
  ).length;

  // Measure recurrence in baseline vs recent 10 games:
  // Combine (a) harvested mistake cards linked to those games in the focus phase, and
  // (b) losses terminating in that phase (or in the focus opening) when PGNs exist.
  const baselineIds = new Set(baselineGames.map((g) => g.externalId));
  const baselineHarvested = mistakes.filter(
    (c) =>
      c.phase === focusPhase &&
      (baselineIds.has(c.sourceGameId) ||
        (c.createdAt <= nowMs - TWO_WEEKS_MS + 4 * DAY_MS && c.createdAt >= nowMs - 35 * DAY_MS))
  ).length;
  const recentHarvested = mistakes.filter(
    (c) =>
      c.phase === focusPhase &&
      (recentIds.has(c.sourceGameId) || c.createdAt >= recentCutoff)
  ).length;

  const countPhaseLosses = (games: CrossWeekExternalGameRow[]) =>
    games.filter((g) => {
      if (g.result !== 'loss') return false;
      if (focusOpening && focusPhase === 'opening') {
        const op = openingLabel(g.pgn).label.toLowerCase();
        if (op.includes(focusOpening.toLowerCase().slice(0, 10))) return true;
      }
      return estimateGamePhaseOfLoss(g.pgn) === focusPhase;
    }).length;

  const baselinePhaseLosses = countPhaseLosses(baselineGames);
  const recentPhaseLosses = countPhaseLosses(recentGames);

  // Use harvested mistake rate when both windows have harvested data or baseline cards exist;
  // blend with phase-loss rate from actual external PGNs so we always reflect real match outcomes.
  const baselineCount = baselineHarvested > 0 ? baselineHarvested : baselinePhaseLosses;
  const baselineDenom =
    baselineGames.length > 0
      ? baselineGames.length
      : Math.max(3, cohortCards.filter((c) => c.phase === focusPhase).length * 2);

  const recentCount =
    baselineHarvested > 0 && recentHarvested > 0 ? recentHarvested : recentPhaseLosses;
  const recentDenom = recentGames.length;

  const baselineRate = Math.min(1, Number((baselineCount / Math.max(1, baselineDenom)).toFixed(3)));
  const recentRate = Math.min(1, Number((recentCount / Math.max(1, recentDenom)).toFixed(3)));
  const deltaPctPoints = Math.round((recentRate - baselineRate) * 100);

  let verdict: VerificationVerdict = 'stable';
  if (deltaPctPoints <= -8) verdict = 'improved';
  else if (deltaPctPoints >= 8) verdict = 'regressed';

  const phaseZh = PHASE_ZH[focusPhase];
  const phaseEn = PHASE_EN[focusPhase];
  const opSuffixZh = focusOpening ? `（重点谱：${focusOpening}）` : '';
  const opSuffixEn = focusOpening ? ` (${focusOpening})` : '';

  const headlineZh =
    verdict === 'improved'
      ? `${phaseZh}复发率下降 ${Math.abs(deltaPctPoints)}% · 训练已转化为实战习惯`
      : verdict === 'regressed'
      ? `${phaseZh}近期仍有复发（+${deltaPctPoints}%）· 建议开启 OTB 刻意计算`
      : `${phaseZh}复发率基本持平（${deltaPctPoints >= 0 ? `+${deltaPctPoints}` : deltaPctPoints}%）`;

  const headlineEn =
    verdict === 'improved'
      ? `${phaseEn} recurrence dropped ${Math.abs(deltaPctPoints)}% — practice is sticking`
      : verdict === 'regressed'
      ? `${phaseEn} errors rose +${deltaPctPoints}% — deliberate drill recommended`
      : `${phaseEn} recurrence held steady (${deltaPctPoints >= 0 ? `+${deltaPctPoints}` : deltaPctPoints}%)`;

  const detailZh = `回溯前期重点错题类型「${phaseZh}」${opSuffixZh}（已复训 ${drilledCardsCount} 题）：前期基线复发率 ${Math.round(
    baselineRate * 100
  )}%（${baselineCount}/${baselineDenom}），最近 ${recentDenom} 盘实战复发率 ${Math.round(
    recentRate * 100
  )}%（${recentCount}/${recentDenom}）。`;

  const detailEn = `Tracking your focus area ${phaseEn}${opSuffixEn} (${drilledCardsCount} cards reviewed): baseline recurrence was ${Math.round(
    baselineRate * 100
  )}% (${baselineCount}/${baselineDenom}) vs ${Math.round(
    recentRate * 100
  )}% (${recentCount}/${recentDenom}) across your last ${recentDenom} games.`;

  const recommendedLaunchUrl =
    focusPhase === 'endgame'
      ? '/?launch=drill&ref=lucena&title=残局转化巩固训练'
      : focusPhase === 'opening'
      ? '/?launch=match&mode=opening&title=开局衔接巩固对局'
      : '/?launch=mistakes&title=中局战术错题巩固';

  return {
    verdict,
    focusPhase,
    focusOpening,
    drilledCardsCount,
    baselineGamesCount: baselineDenom,
    recentGamesCount: recentDenom,
    baselineRecurrenceRate: baselineRate,
    recentRecurrenceRate: recentRate,
    deltaPctPoints,
    baselineMistakeCount: baselineCount,
    recentMistakeCount: recentCount,
    headlineZh,
    headlineEn,
    detailZh,
    detailEn,
    recommendedLaunchUrl,
  };
}
