// Grounded Grandmaster Sparring Explanation Engine (P2)
//
// Strictly verifies FEN + UCI moves via chess.js and builds a deterministic
// MoveTacticalFactSheet via tacticalAnalyzer.ts BEFORE calling any LLM.
// No arbitrary user free-text is ever forwarded to the model, and an instant
// local Grandmaster fallback ensures zero-failure UX offline or without keys.
import { Chess } from 'chess.js';
import {
  completeJsonAuto,
  type FetchLike,
  type LlmConfig,
  type LlmLocale,
} from './llm.ts';
import {
  analyzeMoveTactics,
  type MoveTacticalFactSheet,
  type TacticalMotifId,
} from './tacticalAnalyzer.ts';

export type CoachSeverity = 'blunder' | 'mistake' | 'inaccuracy';

export interface CoachExplainRequest {
  fenBefore: string;
  playedUci: string;
  bestUci: string;
  refutationPvUci: string[];
  bestPvUci: string[];
  locale: LlmLocale;
  severity: CoachSeverity;
  userElo: number;
  winLossPct: number;
  evalBeforeCp?: number | null;
  evalAfterCp?: number | null;
}

export interface CoachDeepExplanation {
  headline: string;
  whyMistake: string;
  opponentIntent: string;
  betterPlan: string;
  takeawayRule: string;
  motifs: TacticalMotifId[];
  source: 'llm' | 'cache' | 'local';
  model?: string | null;
}

const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const VALID_SEVERITIES = new Set<CoachSeverity>(['blunder', 'mistake', 'inaccuracy']);

function optNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function truncateStr(v: unknown, maxLen: number): string {
  if (typeof v !== 'string') return '';
  return v.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function getEloTier(elo: number): 'beginner' | 'club' | 'advanced' {
  if (elo < 1150) return 'beginner';
  if (elo < 1750) return 'club';
  return 'advanced';
}

export function parseCoachExplainBody(raw: unknown): CoachExplainRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  const fenBefore = String(b.fenBefore ?? '').trim().slice(0, 140);
  const playedUci = String(b.playedUci ?? '').trim().toLowerCase();
  const bestUci = String(b.bestUci ?? '').trim().toLowerCase();
  const locale: LlmLocale = b.locale === 'en' ? 'en' : 'zh';
  const rawSeverity = String(b.severity ?? 'mistake').trim().toLowerCase() as CoachSeverity;
  const severity: CoachSeverity = VALID_SEVERITIES.has(rawSeverity) ? rawSeverity : 'mistake';

  if (!fenBefore || !UCI_RE.test(playedUci) || !UCI_RE.test(bestUci)) return null;

  // Verify FEN and legal moves on the server so forged payloads cannot reach the LLM
  let chess: Chess;
  try {
    chess = new Chess(fenBefore);
  } catch {
    return null;
  }

  const playedLegal = new Chess(fenBefore);
  try {
    const mv = playedLegal.move({
      from: playedUci.slice(0, 2),
      to: playedUci.slice(2, 4),
      promotion: playedUci.length >= 5 ? (playedUci[4] as 'q' | 'r' | 'b' | 'n') : undefined,
    });
    if (!mv) return null;
  } catch {
    return null;
  }

  // Verify bestUci is legal in fenBefore as well
  try {
    const mvBest = chess.move({
      from: bestUci.slice(0, 2),
      to: bestUci.slice(2, 4),
      promotion: bestUci.length >= 5 ? (bestUci[4] as 'q' | 'r' | 'b' | 'n') : undefined,
    });
    if (!mvBest) return null;
  } catch {
    return null;
  }

  const cleanPv = (arr: unknown): string[] => {
    if (!Array.isArray(arr)) return [];
    return arr
      .map((m) => String(m ?? '').trim().toLowerCase())
      .filter((m) => UCI_RE.test(m))
      .slice(0, 6);
  };

  const rawElo = Number(b.userElo);
  const userElo = Number.isFinite(rawElo) ? Math.max(400, Math.min(2800, Math.round(rawElo))) : 1200;

  const rawLoss = Number(b.winLossPct);
  const winLossPct = Number.isFinite(rawLoss) ? Math.max(0, Math.min(100, Number(rawLoss.toFixed(1)))) : 10;

  return {
    fenBefore,
    playedUci,
    bestUci,
    refutationPvUci: cleanPv(b.refutationPvUci),
    bestPvUci: cleanPv(b.bestPvUci),
    locale,
    severity,
    userElo,
    winLossPct,
    evalBeforeCp: optNum(b.evalBeforeCp),
    evalAfterCp: optNum(b.evalAfterCp),
  };
}

export function buildCoachExplainCacheKey(req: CoachExplainRequest): string {
  // Strip halfmove/fullmove counters so identical transpositions hit the same cache entry
  const fenCore = req.fenBefore.split(/\s+/).slice(0, 4).join('_');
  const safeFen = fenCore.replace(/[^a-zA-Z0-9/_-]/g, '').slice(0, 90);
  const tier = getEloTier(req.userElo);
  return `coach:v1:${safeFen}:${req.playedUci}:${req.bestUci}:${tier}:${req.locale}`;
}

function buildFactSheetFromRequest(req: CoachExplainRequest): MoveTacticalFactSheet {
  const bestCp = typeof req.evalBeforeCp === 'number' ? req.evalBeforeCp : 40;
  const playedCp =
    typeof req.evalAfterCp === 'number'
      ? req.evalAfterCp
      : bestCp - Math.round(req.winLossPct * 18);
  return analyzeMoveTactics({
    fenBefore: req.fenBefore,
    playedUci: req.playedUci,
    bestUci: req.bestUci,
    refutationPvUci: req.refutationPvUci,
    bestPvUci: req.bestPvUci,
    bestCp,
    playedCp,
    winLossPct: req.winLossPct,
    userElo: req.userElo,
  });
}

function buildTakeawayRule(facts: MoveTacticalFactSheet, isEn: boolean): string {
  const m = facts.motifs;
  if (m.includes('back_rank')) {
    return isEn
      ? 'Before leaving the 1st/8th rank, always create luft (an escape square) or verify back-rank defenders.'
      : '车离开底线或底线缺气前，务必先给王开一个「逃生窗口」（例如 h3/g3），防止被底线偷杀。';
  }
  if (m.includes('forced_mate')) {
    return isEn
      ? 'Always scan the opponent’s forcing checks first—king safety outweighs winning a pawn or piece.'
      : '落子前永远先检查对手有没有「强制将军」——王的安全永远高于吃一个子或兵。';
  }
  if (m.includes('fork')) {
    return isEn
      ? 'Avoid placing two high-value pieces (especially King + Queen/Rook) on the same knight-jump or diagonal fork geometry.'
      : '尽量避免把王、后、车等重子留在同一马步或斜线几何位置上，防止被一招捉双。';
  }
  if (m.includes('pin') || m.includes('skewer')) {
    return isEn
      ? 'Watch open files and diagonals aligned with your King or Queen—unpin or shelter before starting side operations.'
      : '时刻留意正对己方王或后的开放直线与斜线，先解开牵制或避开对齐，再展开进攻。';
  }
  if (m.includes('abandoned_defense')) {
    return isEn
      ? 'Before moving any piece, ask “what square or teammate was this piece defending right now?”'
      : '每当你想动一个子时，先反问自己一句：「它原本正在守护哪个队友或关键格？」';
  }
  if (m.includes('hanging') || m.includes('bad_trade')) {
    return isEn
      ? 'Do the CCT check (Checks, Captures, Threats) on the target square—count attackers vs. defenders before letting go.'
      : '落子前做一次「将-吃-威胁」扫描，数清楚目标格上对方的进攻数与己方保护数。';
  }
  if (m.includes('discovered_attack')) {
    return isEn
      ? 'Beware of enemy sliders lined up behind another enemy piece—moving the front piece creates two threats at once.'
      : '警惕对手隐藏在后排的直线/斜线子，前子一让路就会同时制造双重打击。';
  }
  return isEn
    ? 'Before committing to a quiet move, verify your opponent’s most forcing reply (checks and captures).'
    : '每走一步前都站在对手视角问一句：「如果轮到他走，他最狠的一步反击是什么？」';
}

export function generateLocalCoachExplanation(req: CoachExplainRequest): CoachDeepExplanation {
  const facts = buildFactSheetFromRequest(req);
  const isEn = req.locale === 'en';
  const motifTitle = isEn
    ? facts.motifLabelsEn.slice(0, 2).join(' · ')
    : facts.motifLabelsZh.slice(0, 2).join(' · ');

  const headline = isEn
    ? motifTitle
      ? `${facts.playedSan} runs into ${motifTitle}`
      : `Why ${facts.bestSan} beats ${facts.playedSan}`
    : motifTitle
      ? `${facts.playedSan} 落入「${motifTitle}」陷阱`
      : `为什么推荐 ${facts.bestSan} 而非 ${facts.playedSan}`;

  return {
    headline,
    whyMistake: isEn ? facts.whyBadEn : facts.whyBadZh,
    opponentIntent: isEn ? facts.opponentPlanEn : facts.opponentPlanZh,
    betterPlan: isEn ? facts.whyBestEn : facts.whyBestZh,
    takeawayRule: buildTakeawayRule(facts, isEn),
    motifs: facts.motifs,
    source: 'local',
    model: null,
  };
}

export interface GenerateAiCoachOptions {
  fetchImpl: FetchLike;
  providers: LlmConfig[];
  req: CoachExplainRequest;
}

export async function generateAiCoachExplanation(opts: GenerateAiCoachOptions): Promise<{
  explanation: CoachDeepExplanation;
  model: string;
  tokensIn: number;
  tokensOut: number;
}> {
  const { fetchImpl, providers, req } = opts;
  const facts = buildFactSheetFromRequest(req);
  const localFallback = generateLocalCoachExplanation(req);
  const isEn = req.locale === 'en';
  const tier = getEloTier(req.userElo);

  const toneGuide = isEn
    ? tier === 'beginner'
      ? 'Student level: Beginner (~<1150 Elo). Use warm, crystal-clear everyday language, avoid dense notation, focus on safety and piece protection.'
      : tier === 'club'
        ? 'Student level: Club intermediate (1150–1750 Elo). Teach like a titled coach: explain concrete tactical motifs, tempo, and defender overload clearly.'
        : 'Student level: Advanced (>1750 Elo). Be sharp, concrete, and Grandmaster-level: emphasize initiative, prophylactic ideas, and exact refutation geometry.'
    : tier === 'beginner'
      ? '学员水平：初学者（<1150分）。请用通俗、温和、直白的老师口吻讲解，少堆砌术语，重点讲清哪个子没保护、为什么危险。'
      : tier === 'club'
        ? '学员水平：俱乐部进阶（1150–1750分）。请像专业教练一样清晰剖析战术母题（捉双/牵制/弃守/先手）、对手目的与正着逻辑。'
        : '学员水平：高手进阶（>1750分）。请用特级大师复盘视角，犀利讲清先手争夺、预防性思维、子力协调与反击变化。';

  const system = isEn
    ? `You are a patient, world-class Grandmaster chess teacher coaching a student in real time after a mistake.
${toneGuide}
STRICT RULES:
- Base every single claim ONLY on the verified chess facts & Stockfish PV lines in the input JSON. NEVER invent squares, pieces, checks, or captures not present in the JSON.
- Explain clearly: (1) why the student's move fails, (2) what exact tactic & goal the opponent has, (3) why the recommended best move works, and (4) one memorable chess principle to avoid repeating this error.
- Return STRICT JSON only with keys: headline (<=72 chars), whyMistake (1-2 sentences, <=220 chars), opponentIntent (1-2 sentences referencing the real refutation move/line, <=220 chars), betterPlan (1-2 sentences explaining the best move's purpose, <=220 chars), takeawayRule (1 crisp memorable rule, <=160 chars).`
    : `你是一位耐心、专业、洞察力极强的国际象棋特级大师教练，正在实时指导学员复盘刚刚下错的一步棋。
${toneGuide}
严格准则：
- 只能依据输入 JSON 中已经由棋盘引擎核验过的精确事实与 Stockfish 变化线作答，绝对禁止编造不存在的格子、吃子或将军！
- 必须用老师面对面教学的口吻讲透四件事：① 这一步为什么不该走；② 对手会用什么战术反击、最终想达到什么目的；③ 推荐正着为什么更好；④ 总结一条下次可以直接套用的实战心法。
- 仅返回合法 JSON，包含键：headline（≤28字一句话点破本质）、whyMistake（1-2句讲清错因，≤120字）、opponentIntent（1-2句讲清对手反击招法与意图，≤120字）、betterPlan（1-2句讲清推荐着法的目的与妙处，≤120字）、takeawayRule（1句可直接记住的实战心法，≤75字）。`;

  const payload = {
    studentElo: req.userElo,
    severity: req.severity,
    winProbabilityDropPct: req.winLossPct,
    playedMove: {
      san: facts.playedSan,
      uci: facts.playedUci,
    },
    bestMove: {
      san: facts.bestSan,
      uci: facts.bestUci,
      bestContinuationSan: facts.bestPvSan,
    },
    verifiedTacticalFacts: {
      motifs: facts.motifs,
      motifLabels: isEn ? facts.motifLabelsEn : facts.motifLabelsZh,
      dangerSquare: facts.dangerSquare,
      abandonedDefenseSquare: facts.abandonedSquare,
      abandonedDefensePiece: facts.abandonedPiece,
      materialLostInRefutationPawns: facts.materialLostInRefutation,
      opponentRefutationFirstMoveSan: facts.refutationFirstSan,
      opponentRefutationLineSan: facts.refutationPvSan,
      engineVerifiedWhyBad: isEn ? facts.whyBadEn : facts.whyBadZh,
      engineVerifiedOpponentPlan: isEn ? facts.opponentPlanEn : facts.opponentPlanZh,
      engineVerifiedWhyBest: isEn ? facts.whyBestEn : facts.whyBestZh,
    },
  };

  let lastErr: unknown = null;
  for (const provider of providers) {
    try {
      const res = await completeJsonAuto(fetchImpl, provider, {
        system,
        user: JSON.stringify(payload),
        maxTokens: 460,
        temperature: 0.28,
      });

      const raw = res.data as Record<string, unknown> | null;
      if (!raw || typeof raw !== 'object') {
        throw new Error('NON_OBJECT_JSON');
      }

      const headline = truncateStr(raw.headline, 120) || localFallback.headline;
      const whyMistake = truncateStr(raw.whyMistake, 340);
      const opponentIntent = truncateStr(raw.opponentIntent, 340);
      const betterPlan = truncateStr(raw.betterPlan, 340);
      const takeawayRule = truncateStr(raw.takeawayRule, 240) || localFallback.takeawayRule;

      if (!whyMistake || !opponentIntent || !betterPlan) {
        throw new Error('INCOMPLETE_COACH_JSON');
      }

      return {
        explanation: {
          headline,
          whyMistake,
          opponentIntent,
          betterPlan,
          takeawayRule,
          motifs: facts.motifs,
          source: 'llm',
          model: res.model,
        },
        model: res.model,
        tokensIn: res.tokensIn,
        tokensOut: res.tokensOut,
      };
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('ALL_LLM_PROVIDERS_FAILED');
}
