// 5-Axis Chess Competency Profile Engine (Phase 2A)
// Pure, deterministic computation shared across client UI and automated tests.
// Never fabricates scores: every dimension without real samples returns score = null.

import type { MistakeCard } from './srs.ts';

export type SkillDimensionId =
  | 'opening'
  | 'tactics'
  | 'endgame'
  | 'composure'
  | 'consistency';

export interface SkillMatchMove {
  ply: number;
  side: 'w' | 'b';
  winLossPct: number;
  quality: 'book' | 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder' | 'miss';
  phase?: 'opening' | 'middlegame' | 'endgame';
}

export interface SkillMatchSummarySide {
  best: number;
  good: number;
  inaccuracy: number;
  mistake: number;
  blunder: number;
}

export interface SkillMatchInput {
  id: string;
  result: 'win' | 'loss' | 'draw';
  termination: string;
  playerColor: 'w' | 'b';
  aiElo: number;
  movesCount: number;
  timeControlId?: string;
  analysis?: {
    whiteAccuracy: number;
    blackAccuracy: number;
    moves: SkillMatchMove[];
    summary: {
      w: SkillMatchSummarySide;
      b: SkillMatchSummarySide;
    };
  };
}

export interface SkillClockInput {
  gamesWithClock: number;
  impulsiveRate: number | null;
  timeTroubleGames: number;
  timeTroubleLossRate: number | null;
}

export interface SkillPrescription {
  kind: 'drill' | 'mistakes' | 'match';
  drillId?: string;
  mode?: 'balanced' | 'attack' | 'defense' | 'tricky' | 'opening' | 'endgame';
  goal?: 'aggressive_gambit' | 'solid_positional' | 'sharp_tactical' | 'hypermodern_flank' | 'adaptive_mix';
  recommendedElo: number;
}

export interface SkillDimensionResult {
  id: SkillDimensionId;
  score: number | null; // 0..100 or null when sampleCount === 0
  sampleCount: number;
  evidenceZh: string;
  evidenceEn: string;
  prescription: SkillPrescription;
}

export interface SkillProfileReport {
  dimensions: SkillDimensionResult[];
  overallScore: number | null;
  weakestId: SkillDimensionId | null;
  strongestId: SkillDimensionId | null;
  analyzedMatchCount: number;
  totalMatchCount: number;
  mistakeCount: number;
  masteredMistakeCount: number;
  averageElo: number;
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function moveAccuracyFromWinLoss(winLossPct: number): number {
  // Smooth mapping matching Lichess-style per-move accuracy curve:
  // 0% win-loss -> 100, 5% -> 82, 10% -> 67, 20% -> 45, 35%+ -> 18
  const loss = Math.max(0, Math.min(60, Number.isFinite(winLossPct) ? winLossPct : 0));
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
}

function inferPhase(mv: SkillMatchMove): 'opening' | 'middlegame' | 'endgame' {
  if (mv.phase === 'opening' || mv.phase === 'middlegame' || mv.phase === 'endgame') {
    return mv.phase;
  }
  if (mv.ply <= 20) return 'opening';
  if (mv.ply <= 48) return 'middlegame';
  return 'endgame';
}

function snapElo(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1200;
  return Math.max(400, Math.min(3500, Math.round(raw / 100) * 100));
}

/**
 * Computes a transparent, deterministic 5-axis skill profile from real user records.
 * Any dimension with zero supporting samples explicitly yields `score: null`.
 */
export function computeSkillProfile(params: {
  matches: SkillMatchInput[];
  mistakes: MistakeCard[];
  clockStats?: SkillClockInput | null;
}): SkillProfileReport {
  const matches = Array.isArray(params.matches) ? params.matches : [];
  const mistakes = Array.isArray(params.mistakes) ? params.mistakes : [];
  const clockStats = params.clockStats ?? null;

  const analyzedMatches = matches.filter((m) => Boolean(m.analysis && m.analysis.moves?.length > 0));
  const avgElo =
    matches.length > 0
      ? snapElo(matches.reduce((sum, m) => sum + (Number(m.aiElo) || 1200), 0) / matches.length)
      : 1200;

  const masteredMistakes = mistakes.filter((c) => c.repetitions >= 2);
  const openingMistakes = mistakes.filter((c) => c.phase === 'opening');
  const midMistakes = mistakes.filter((c) => c.phase === 'middlegame');
  const endMistakes = mistakes.filter((c) => c.phase === 'endgame');

  // Collect player moves per phase across analyzed matches
  const openingMoves: SkillMatchMove[] = [];
  const midMoves: SkillMatchMove[] = [];
  const endMoves: SkillMatchMove[] = [];
  const matchAccuracies: number[] = [];

  for (const match of analyzedMatches) {
    if (!match.analysis) continue;
    const acc =
      match.playerColor === 'w'
        ? Number(match.analysis.whiteAccuracy)
        : Number(match.analysis.blackAccuracy);
    if (Number.isFinite(acc)) {
      matchAccuracies.push(Math.max(0, Math.min(100, acc)));
    }
    for (const mv of match.analysis.moves) {
      if (mv.side !== match.playerColor) continue;
      const phase = inferPhase(mv);
      if (phase === 'opening') openingMoves.push(mv);
      else if (phase === 'middlegame') midMoves.push(mv);
      else endMoves.push(mv);
    }
  }

  // 1. Opening Discipline (开局纪律)
  let openingScore: number | null = null;
  let openingSamples = openingMoves.length;
  let openingEvZh = '完成并复盘至少 1 局对局，或录入开局错题后自动评估。';
  let openingEvEn = 'Analyze at least 1 match or harvest opening mistakes to evaluate.';

  if (openingMoves.length > 0) {
    const meanAcc =
      openingMoves.reduce((s, mv) => s + moveAccuracyFromWinLoss(mv.winLossPct), 0) /
      openingMoves.length;
    const openingBlunders = openingMoves.filter(
      (mv) => mv.quality === 'blunder' || mv.quality === 'mistake'
    ).length;
    const mistakePenalty = Math.min(12, openingMistakes.filter((c) => c.repetitions < 2).length * 2.5);
    openingScore = clampScore(meanAcc - mistakePenalty);
    openingEvZh = `基于 ${openingMoves.length} 步开局复盘（失误/漏着 ${openingBlunders} 步）${
      openingMistakes.length > 0 ? ` · 开局错题 ${openingMistakes.length} 题` : ''
    }`;
    openingEvEn = `${openingMoves.length} analyzed opening moves (${openingBlunders} errors)${
      openingMistakes.length > 0 ? ` · ${openingMistakes.length} opening cards` : ''
    }`;
  } else if (openingMistakes.length > 0) {
    openingSamples = openingMistakes.length;
    const avgLoss =
      openingMistakes.reduce((s, c) => s + c.winLossPct, 0) / openingMistakes.length;
    const masteryRatio =
      openingMistakes.filter((c) => c.repetitions >= 2).length / openingMistakes.length;
    openingScore = clampScore(78 - avgLoss * 1.1 + masteryRatio * 18);
    openingEvZh = `基于错题本 ${openingMistakes.length} 道开局错题（平均胜率损失 ${avgLoss.toFixed(1)}%）`;
    openingEvEn = `From ${openingMistakes.length} opening blunder cards (avg -${avgLoss.toFixed(1)}% win rate)`;
  }

  // 2. Tactical Sharpness (战术敏锐)
  let tacticsScore: number | null = null;
  let tacticsSamples = midMoves.length + midMistakes.length;
  let tacticsEvZh = '复盘对局或录入中局实战错题后，评估战术计算与漏着率。';
  let tacticsEvEn = 'Analyze matches or drill Blunder Vault cards to score tactical sharpness.';

  if (midMoves.length > 0) {
    const meanMidAcc =
      midMoves.reduce((s, mv) => s + moveAccuracyFromWinLoss(mv.winLossPct), 0) / midMoves.length;
    const severeCount = midMoves.filter(
      (mv) => mv.quality === 'blunder' || mv.quality === 'miss'
    ).length;
    const blunderRate = severeCount / midMoves.length;
    const vaultMasteryBonus =
      mistakes.length > 0 ? (masteredMistakes.length / mistakes.length) * 8 : 0;
    tacticsScore = clampScore(meanMidAcc - blunderRate * 45 + vaultMasteryBonus);
    tacticsEvZh = `基于 ${midMoves.length} 步中局着法（漏着/错失 ${severeCount} 步）${
      mistakes.length > 0 ? ` · 错题已掌握 ${masteredMistakes.length}/${mistakes.length}` : ''
    }`;
    tacticsEvEn = `${midMoves.length} middlegame moves (${severeCount} blunders/misses)${
      mistakes.length > 0 ? ` · ${masteredMistakes.length}/${mistakes.length} vault mastered` : ''
    }`;
  } else if (mistakes.length > 0) {
    tacticsSamples = mistakes.length;
    const masteryRatio = masteredMistakes.length / mistakes.length;
    const avgLoss = mistakes.reduce((s, c) => s + c.winLossPct, 0) / mistakes.length;
    tacticsScore = clampScore(58 + masteryRatio * 34 - Math.min(24, avgLoss * 0.6));
    tacticsEvZh = `基于 ${mistakes.length} 道实战错题（已稳固掌握 ${masteredMistakes.length} 题）`;
    tacticsEvEn = `${mistakes.length} Blunder Vault cards (${masteredMistakes.length} mastered)`;
  }

  // 3. Endgame Conversion (残局转化)
  const longGames = matches.filter((m) => m.movesCount >= 40);
  let endgameScore: number | null = null;
  let endgameSamples = endMoves.length + endMistakes.length;
  let endgameEvZh = '进入 25 回合以上的残局复盘，或完成残局错题后自动评估。';
  let endgameEvEn = 'Reach and analyze endgames (25+ moves) or endgame mistakes to evaluate.';

  if (endMoves.length > 0) {
    const meanEndAcc =
      endMoves.reduce((s, mv) => s + moveAccuracyFromWinLoss(mv.winLossPct), 0) / endMoves.length;
    const longWinRate =
      longGames.length > 0
        ? longGames.reduce((s, m) => s + (m.result === 'win' ? 1 : m.result === 'draw' ? 0.5 : 0), 0) /
          longGames.length
        : 0.5;
    endgameScore = clampScore(meanEndAcc * 0.8 + longWinRate * 20);
    endgameEvZh = `基于 ${endMoves.length} 步残局着法${
      longGames.length > 0 ? ` · 长局得分率 ${Math.round(longWinRate * 100)}%` : ''
    }`;
    endgameEvEn = `${endMoves.length} endgame moves${
      longGames.length > 0 ? ` · ${Math.round(longWinRate * 100)}% score in long games` : ''
    }`;
  } else if (endMistakes.length > 0) {
    const masteryRatio =
      endMistakes.filter((c) => c.repetitions >= 2).length / endMistakes.length;
    endgameScore = clampScore(60 + masteryRatio * 30);
    endgameEvZh = `基于 ${endMistakes.length} 道残局错题（已掌握 ${
      endMistakes.filter((c) => c.repetitions >= 2).length
    } 题）`;
    endgameEvEn = `${endMistakes.length} endgame mistake cards (${
      endMistakes.filter((c) => c.repetitions >= 2).length
    } mastered)`;
  } else if (longGames.length >= 2) {
    endgameSamples = longGames.length;
    const longWinRate =
      longGames.reduce((s, m) => s + (m.result === 'win' ? 1 : m.result === 'draw' ? 0.5 : 0), 0) /
      longGames.length;
    endgameScore = clampScore(42 + longWinRate * 48);
    endgameEvZh = `基于 ${longGames.length} 盘长局胜和转化率 ${Math.round(longWinRate * 100)}%`;
    endgameEvEn = `From ${longGames.length} long games (${Math.round(longWinRate * 100)}% conversion)`;
  }

  // 4. Clock & Composure (用时与心态)
  const timedMatches = matches.filter((m) => m.timeControlId && m.timeControlId !== 'none');
  let composureScore: number | null = null;
  let composureSamples = 0;
  let composureEvZh = '进行计时对局或同步带时钟记录的外部对局后自动评估。';
  let composureEvEn = 'Play timed matches or sync clock-tagged external games to evaluate.';

  if (clockStats && clockStats.gamesWithClock > 0) {
    composureSamples = clockStats.gamesWithClock + timedMatches.length;
    const impulsive = clockStats.impulsiveRate ?? 0;
    const troubleLoss = clockStats.timeTroubleLossRate ?? 0;
    const base = 92 - impulsive * 48 - troubleLoss * 26;
    composureScore = clampScore(base);
    composureEvZh = `基于 ${clockStats.gamesWithClock} 盘时钟对局（冲动着法 ${Math.round(
      impulsive * 100
    )}% · 读秒局 ${clockStats.timeTroubleGames} 盘）`;
    composureEvEn = `${clockStats.gamesWithClock} clocked games (${Math.round(
      impulsive * 100
    )}% impulsive · ${clockStats.timeTroubleGames} time-trouble)`;
  } else if (timedMatches.length > 0) {
    composureSamples = timedMatches.length;
    const timeouts = timedMatches.filter((m) => m.result === 'loss' && m.termination === 'timeout').length;
    const timeoutRate = timeouts / timedMatches.length;
    const scoreRate =
      timedMatches.reduce((s, m) => s + (m.result === 'win' ? 1 : m.result === 'draw' ? 0.5 : 0), 0) /
      timedMatches.length;
    composureScore = clampScore(82 - timeoutRate * 48 + (scoreRate - 0.5) * 16);
    composureEvZh = `基于 ${timedMatches.length} 盘计时对局（超时落败 ${timeouts} 盘）`;
    composureEvEn = `${timedMatches.length} timed Sanctum matches (${timeouts} timeout losses)`;
  }

  // 5. Match Consistency (对抗稳定)
  let consistencyScore: number | null = null;
  let consistencySamples = matchAccuracies.length || matches.length;
  let consistencyEvZh = '完成并复盘至少 2 局对局后，评估准确度波动与稳定性。';
  let consistencyEvEn = 'Complete and analyze at least 2 matches to measure accuracy stability.';

  if (matchAccuracies.length >= 2) {
    const mean = matchAccuracies.reduce((s, v) => s + v, 0) / matchAccuracies.length;
    const variance =
      matchAccuracies.reduce((s, v) => s + (v - mean) * (v - mean), 0) / matchAccuracies.length;
    const stdDev = Math.sqrt(variance);
    consistencyScore = clampScore(mean - stdDev * 0.75 + 6);
    consistencyEvZh = `基于 ${matchAccuracies.length} 局复盘（均准 ${Math.round(
      mean
    )}% · 波动 ±${stdDev.toFixed(1)}%）`;
    consistencyEvEn = `${matchAccuracies.length} analyzed matches (avg ${Math.round(
      mean
    )}% · ±${stdDev.toFixed(1)}% spread)`;
  } else if (matchAccuracies.length === 1) {
    consistencyScore = clampScore(matchAccuracies[0]);
    consistencyEvZh = `已复盘 1 局（准确度 ${Math.round(matchAccuracies[0])}%，再复盘 1 局可测波动）`;
    consistencyEvEn = `1 analyzed match (${Math.round(matchAccuracies[0])}% acc — analyze 1 more for spread)`;
  } else if (matches.length >= 3) {
    const scoreRate =
      matches.reduce((s, m) => s + (m.result === 'win' ? 1 : m.result === 'draw' ? 0.5 : 0), 0) /
      matches.length;
    consistencyScore = clampScore(45 + scoreRate * 40);
    consistencyEvZh = `基于 ${matches.length} 局战绩（综合得分率 ${Math.round(
      scoreRate * 100
    )}%，启动复盘可获得精准评分）`;
    consistencyEvEn = `From ${matches.length} matches (${Math.round(scoreRate * 100)}% score — run review for exact accuracy)`;
  } else {
    consistencySamples = 0;
  }

  const dimensions: SkillDimensionResult[] = [
    {
      id: 'opening',
      score: openingScore,
      sampleCount: openingSamples,
      evidenceZh: openingEvZh,
      evidenceEn: openingEvEn,
      prescription: {
        kind: 'match',
        mode: 'opening',
        goal: 'solid_positional',
        recommendedElo: avgElo,
      },
    },
    {
      id: 'tactics',
      score: tacticsScore,
      sampleCount: tacticsSamples,
      evidenceZh: tacticsEvZh,
      evidenceEn: tacticsEvEn,
      prescription:
        mistakes.length > 0
          ? { kind: 'mistakes', recommendedElo: avgElo }
          : {
              kind: 'match',
              mode: 'tricky',
              goal: 'sharp_tactical',
              recommendedElo: avgElo,
            },
    },
    {
      id: 'endgame',
      score: endgameScore,
      sampleCount: endgameSamples,
      evidenceZh: endgameEvZh,
      evidenceEn: endgameEvEn,
      prescription: {
        kind: 'drill',
        drillId: 'lucena',
        mode: 'endgame',
        recommendedElo: avgElo,
      },
    },
    {
      id: 'composure',
      score: composureScore,
      sampleCount: composureSamples,
      evidenceZh: composureEvZh,
      evidenceEn: composureEvEn,
      prescription: {
        kind: 'match',
        mode: 'defense',
        goal: 'solid_positional',
        recommendedElo: Math.max(400, avgElo - 100),
      },
    },
    {
      id: 'consistency',
      score: consistencyScore,
      sampleCount: consistencySamples,
      evidenceZh: consistencyEvZh,
      evidenceEn: consistencyEvEn,
      prescription: {
        kind: 'match',
        mode: 'balanced',
        goal: 'adaptive_mix',
        recommendedElo: avgElo,
      },
    },
  ];

  const scored = dimensions.filter((d): d is SkillDimensionResult & { score: number } => d.score !== null);
  const overallScore =
    scored.length > 0
      ? clampScore(scored.reduce((s, d) => s + d.score, 0) / scored.length)
      : null;

  let weakestId: SkillDimensionId | null = null;
  let strongestId: SkillDimensionId | null = null;
  if (scored.length > 0) {
    const sorted = [...scored].sort((a, b) => a.score - b.score);
    weakestId = sorted[0].id;
    strongestId = sorted[sorted.length - 1].id;
  }

  return {
    dimensions,
    overallScore,
    weakestId,
    strongestId,
    analyzedMatchCount: analyzedMatches.length,
    totalMatchCount: matches.length,
    mistakeCount: mistakes.length,
    masteredMistakeCount: masteredMistakes.length,
    averageElo: avgElo,
  };
}
