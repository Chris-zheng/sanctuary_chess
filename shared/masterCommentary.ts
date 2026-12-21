// Stockfish-Grounded Master Move Commentary Engine (Phase 4B)
//
// Builds exact, chess.js-verified position facts + Stockfish MultiPV lines so the
// web AI commentator NEVER hallucinates illegal captures or phantom squares.
// Includes an instant zero-latency local commentary generator as fallback when
// offline or when LLM keys are not configured.
import { Chess, type PieceSymbol, type Square } from 'chess.js';
import {
  completeJsonAuto,
  type FetchLike,
  type LlmConfig,
  type LlmLocale,
} from './llm.ts';

export interface MasterCommentaryRequest {
  gameKey: string;
  ply: number;
  fenBefore: string;
  moveUci: string;
  locale: LlmLocale;
  white?: string;
  black?: string;
  event?: string;
  opening?: string;
  evalBeforeCpWhite?: number | null;
  evalAfterCpWhite?: number | null;
  mateAfterWhite?: number | null;
  bestUci?: string | null;
  pvUci?: string[];
  altUci?: string | null;
  altCpWhite?: number | null;
}

export interface MasterMoveCommentary {
  headline: string;
  intent: string;
  threatOrLine: string;
  alternativeNote: string;
  moveTag: 'brilliant' | 'sharp' | 'solid' | 'turning_point' | 'inaccuracy' | 'book';
  source: 'llm' | 'cache' | 'local';
  model?: string | null;
}

const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export function parseMasterCommentaryBody(raw: unknown): MasterCommentaryRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  const gameKey = String(b.gameKey ?? '').trim().slice(0, 80);
  const ply = Number(b.ply);
  const fenBefore = String(b.fenBefore ?? '').trim().slice(0, 140);
  const moveUci = String(b.moveUci ?? '').trim().toLowerCase();
  const locale: LlmLocale = b.locale === 'en' ? 'en' : 'zh';

  if (!gameKey || !Number.isInteger(ply) || ply < 1 || ply > 600) return null;
  if (!fenBefore || !UCI_RE.test(moveUci)) return null;

  const optNum = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  };
  const optUci = (v: unknown): string | null => {
    const s = String(v ?? '').trim().toLowerCase();
    return UCI_RE.test(s) ? s : null;
  };
  const pvRaw = Array.isArray(b.pvUci) ? b.pvUci : [];
  const pvUci = pvRaw
    .map((m) => String(m ?? '').trim().toLowerCase())
    .filter((m) => UCI_RE.test(m))
    .slice(0, 6);

  return {
    gameKey,
    ply,
    fenBefore,
    moveUci,
    locale,
    white: typeof b.white === 'string' ? b.white.trim().slice(0, 64) : undefined,
    black: typeof b.black === 'string' ? b.black.trim().slice(0, 64) : undefined,
    event: typeof b.event === 'string' ? b.event.trim().slice(0, 100) : undefined,
    opening: typeof b.opening === 'string' ? b.opening.trim().slice(0, 100) : undefined,
    evalBeforeCpWhite: optNum(b.evalBeforeCpWhite),
    evalAfterCpWhite: optNum(b.evalAfterCpWhite),
    mateAfterWhite: optNum(b.mateAfterWhite),
    bestUci: optUci(b.bestUci),
    pvUci,
    altUci: optUci(b.altUci),
    altCpWhite: optNum(b.altCpWhite),
  };
}

export function buildMasterCommentaryCacheKey(req: Pick<MasterCommentaryRequest, 'gameKey' | 'ply' | 'moveUci' | 'locale'>): string {
  const safeKey = req.gameKey.replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 64);
  return `v1:${safeKey}:${req.ply}:${req.moveUci}:${req.locale}`;
}

export interface PositionFacts {
  moverColor: 'w' | 'b';
  playedSan: string;
  playedUci: string;
  piece: PieceSymbol;
  fromSq: string;
  toSq: string;
  captured: PieceSymbol | null;
  isCheck: boolean;
  isCheckmate: boolean;
  isCastleKing: boolean;
  isCastleQueen: boolean;
  promotion: PieceSymbol | null;
  phase: 'opening' | 'middlegame' | 'endgame';
  materialDiffWhite: number;
  bestSan: string | null;
  pvSan: string[];
  altSan: string | null;
  evalBeforeStr: string;
  evalAfterStr: string;
  cpSwingForMover: number | null;
  fenAfter: string;
}

const PIECE_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const PIECE_ZH: Record<PieceSymbol, string> = {
  p: '兵',
  n: '马',
  b: '象',
  r: '车',
  q: '后',
  k: '王',
};

const PIECE_EN: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const CENTER_SQ = new Set(['d4', 'e4', 'd5', 'e5', 'c4', 'f4', 'c5', 'f5']);
const VALID_TAGS = new Set<MasterMoveCommentary['moveTag']>([
  'brilliant',
  'sharp',
  'solid',
  'turning_point',
  'inaccuracy',
  'book',
]);

function formatEvalWhite(cpWhite: number | null | undefined, mateWhite?: number | null): string {
  if (typeof mateWhite === 'number' && Number.isFinite(mateWhite) && mateWhite !== 0) {
    return `${mateWhite > 0 ? '+' : '-'}M${Math.abs(Math.trunc(mateWhite))}`;
  }
  if (typeof cpWhite !== 'number' || !Number.isFinite(cpWhite)) return '0.0';
  const pawns = cpWhite / 100;
  if (Math.abs(pawns) < 0.12) return '0.0';
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

function applyUciSafe(chess: Chess, uci: string | null | undefined) {
  if (!uci || uci.length < 4) return null;
  try {
    return chess.move({
      from: uci.slice(0, 2) as Square,
      to: uci.slice(2, 4) as Square,
      promotion: (uci[4] as PieceSymbol | undefined) || undefined,
    });
  } catch {
    return null;
  }
}

function computeMaterialAndPhase(chess: Chess, ply: number): {
  materialDiffWhite: number;
  phase: 'opening' | 'middlegame' | 'endgame';
} {
  let whiteMat = 0;
  let blackMat = 0;
  let nonPawnTotal = 0;
  for (const row of chess.board()) {
    for (const cell of row) {
      if (!cell || cell.type === 'k') continue;
      const val = PIECE_VALUE[cell.type];
      if (cell.color === 'w') whiteMat += val;
      else blackMat += val;
      if (cell.type !== 'p') nonPawnTotal += val;
    }
  }
  const phase = ply <= 14 ? 'opening' : nonPawnTotal <= 26 ? 'endgame' : 'middlegame';
  return { materialDiffWhite: whiteMat - blackMat, phase };
}

function pvUciToSan(fen: string, pvUci: string[], maxLen = 5): string[] {
  const sim = new Chess(fen);
  const out: string[] = [];
  for (const uci of pvUci.slice(0, maxLen)) {
    const moved = applyUciSafe(sim, uci);
    if (!moved) break;
    out.push(moved.san);
  }
  return out;
}

/**
 * Extracts exact, engine-grounded position facts for one move. Returns null if the
 * FEN or UCI move is invalid.
 */
export function buildPositionFacts(req: MasterCommentaryRequest): PositionFacts | null {
  let sim: Chess;
  try {
    sim = new Chess(req.fenBefore);
  } catch {
    return null;
  }

  const moverColor = sim.turn();
  const played = applyUciSafe(sim, req.moveUci);
  if (!played) return null;

  const fenAfter = sim.fen();
  const { materialDiffWhite, phase } = computeMaterialAndPhase(sim, req.ply);

  let bestSan: string | null = null;
  if (req.bestUci) {
    const simBest = new Chess(req.fenBefore);
    const bestMoved = applyUciSafe(simBest, req.bestUci);
    if (bestMoved) bestSan = bestMoved.san;
  }

  let altSan: string | null = null;
  if (req.altUci && req.altUci !== req.moveUci) {
    const simAlt = new Chess(req.fenBefore);
    const altMoved = applyUciSafe(simAlt, req.altUci);
    if (altMoved) altSan = altMoved.san;
  }

  // PV may start from fenAfter (expected continuation) or fenBefore (starting with bestUci)
  let pvSan: string[] = [];
  if (Array.isArray(req.pvUci) && req.pvUci.length > 0) {
    pvSan = pvUciToSan(fenAfter, req.pvUci, 5);
    if (pvSan.length === 0) {
      pvSan = pvUciToSan(req.fenBefore, req.pvUci, 5);
    }
  }

  let cpSwingForMover: number | null = null;
  if (
    typeof req.evalBeforeCpWhite === 'number' &&
    typeof req.evalAfterCpWhite === 'number' &&
    Number.isFinite(req.evalBeforeCpWhite) &&
    Number.isFinite(req.evalAfterCpWhite)
  ) {
    const deltaWhite = req.evalAfterCpWhite - req.evalBeforeCpWhite;
    cpSwingForMover = Math.round(moverColor === 'w' ? deltaWhite : -deltaWhite);
  }

  return {
    moverColor,
    playedSan: played.san,
    playedUci: req.moveUci,
    piece: played.piece,
    fromSq: played.from,
    toSq: played.to,
    captured: played.captured ?? null,
    isCheck: sim.inCheck(),
    isCheckmate: sim.isCheckmate(),
    isCastleKing: played.flags.includes('k'),
    isCastleQueen: played.flags.includes('q'),
    promotion: played.promotion ?? null,
    phase,
    materialDiffWhite,
    bestSan,
    pvSan,
    altSan,
    evalBeforeStr: formatEvalWhite(req.evalBeforeCpWhite),
    evalAfterStr: formatEvalWhite(req.evalAfterCpWhite, req.mateAfterWhite),
    cpSwingForMover,
    fenAfter,
  };
}

function classifyMoveTag(facts: PositionFacts, ply: number): MasterMoveCommentary['moveTag'] {
  if (facts.isCheckmate) return 'brilliant';
  if (facts.cpSwingForMover !== null && facts.cpSwingForMover <= -130) return 'inaccuracy';
  if (facts.cpSwingForMover !== null && facts.cpSwingForMover <= -75) return 'turning_point';
  if (ply <= 10 && !facts.captured && !facts.isCheck) return 'book';
  if (facts.isCheck || facts.promotion) return 'sharp';
  if (facts.captured && PIECE_VALUE[facts.captured] >= 3) return 'sharp';
  return 'solid';
}

/**
 * Deterministic instant bilingual commentary grounded in chess.js + Stockfish facts.
 * Used immediately on ply switch and as a guaranteed fallback if LLM is unconfigured.
 */
export function generateLocalMasterCommentary(req: MasterCommentaryRequest): MasterMoveCommentary {
  const facts = buildPositionFacts(req);
  const isEn = req.locale === 'en';
  if (!facts) {
    return {
      headline: isEn ? 'Position Analysis' : '局面解析',
      intent: isEn
        ? 'Stepping through this master position.'
        : '正在浏览当前大师对弈局面。',
      threatOrLine: isEn
        ? 'Use the Stockfish eval bar to monitor initiative.'
        : '可结合左侧引擎胜率条观察双方主动权变化。',
      alternativeNote: '',
      moveTag: 'solid',
      source: 'local',
      model: null,
    };
  }

  const sideZh = facts.moverColor === 'w' ? '白方' : '黑方';
  const sideEn = facts.moverColor === 'w' ? 'White' : 'Black';
  const pieceZh = PIECE_ZH[facts.piece];
  const pieceEn = PIECE_EN[facts.piece];
  const moveTag = classifyMoveTag(facts, req.ply);

  let headline: string;
  let intent: string;

  if (facts.isCheckmate) {
    headline = isEn ? `${facts.playedSan} — Decisive Checkmate!` : `${facts.playedSan} —— 决定性绝杀！`;
    intent = isEn
      ? `${sideEn} delivers checkmate on ${facts.toSq}, sealing the game.`
      : `${sideZh}以${pieceZh}落位 ${facts.toSq} 完成将杀，彻底锁定胜局。`;
  } else if (facts.isCastleKing || facts.isCastleQueen) {
    headline = isEn
      ? `${facts.playedSan} — King Safety & Rook Activation`
      : `${facts.playedSan} —— 王翼安全与车力联动`;
    intent = isEn
      ? `${sideEn} castles ${facts.isCastleKing ? 'kingside' : 'queenside'}, tucking the king to safety while connecting the rooks for the upcoming middlegame.`
      : `${sideZh}果断${facts.isCastleKing ? '短易位' : '长易位'}，将王藏入安全堡垒并同步贯通双车，为中局争夺做好准备。`;
  } else if (facts.promotion) {
    headline = isEn
      ? `${facts.playedSan} — Decisive Pawn Promotion`
      : `${facts.playedSan} —— 关键小兵升变`;
    intent = isEn
      ? `${sideEn} promotes on ${facts.toSq} into a ${PIECE_EN[facts.promotion]}, transforming passed-pawn pressure into decisive material.`
      : `${sideZh}在 ${facts.toSq} 格将兵升变为${PIECE_ZH[facts.promotion]}，把通路兵压力直接转化为决定性子力优势。`;
  } else if (facts.isCheck) {
    headline = isEn
      ? `${facts.playedSan} — Forcing Check With Tempo`
      : `${facts.playedSan} —— 先手将军抢占节奏`;
    intent = isEn
      ? `${sideEn} fires a forcing check with the ${pieceEn} on ${facts.toSq}${facts.captured ? `, capturing the ${PIECE_EN[facts.captured]}` : ''}, restricting the opponent's replies.`
      : `${sideZh}用${pieceZh}在 ${facts.toSq} 发动先手将军${facts.captured ? `并顺势吃掉对方${PIECE_ZH[facts.captured]}` : ''}，迫使对手被动应将、交出主动权。`;
  } else if (facts.captured) {
    headline = isEn
      ? `${facts.playedSan} — Tactical Capture on ${facts.toSq}`
      : `${facts.playedSan} —— ${facts.toSq} 格关键吃子兑子`;
    intent = isEn
      ? `${sideEn} captures the ${PIECE_EN[facts.captured]} on ${facts.toSq} with the ${pieceEn}, reshaping the pawn structure and opening active lines.`
      : `${sideZh}用${pieceZh}果断吃掉 ${facts.toSq} 上的对方${PIECE_ZH[facts.captured]}，改写局面结构并争夺开放线路。`;
  } else if (CENTER_SQ.has(facts.toSq)) {
    headline = isEn
      ? `${facts.playedSan} — Contesting Central Control`
      : `${facts.playedSan} —— 积极争夺核心中心`;
    intent = isEn
      ? `${sideEn} advances the ${pieceEn} into the central square ${facts.toSq}, tightening control over key diagonals and outposts.`
      : `${sideZh}将${pieceZh}部署至中心要冲 ${facts.toSq}，强化对中心格与关键斜线的辐射控制。`;
  } else if (facts.phase === 'opening') {
    headline = isEn
      ? `${facts.playedSan} — Harmonious Opening Development`
      : `${facts.playedSan} —— 稳健协调的开局出子`;
    intent = isEn
      ? `${sideEn} develops the ${pieceEn} from ${facts.fromSq} to ${facts.toSq}${req.opening ? ` in the ${req.opening}` : ''}, keeping piece coordination flexible.`
      : `${sideZh}将${pieceZh}从 ${facts.fromSq} 调往 ${facts.toSq}${req.opening ? `（${req.opening}）` : ''}，兼顾出子效率与中局阵型弹性。`;
  } else if (facts.phase === 'endgame') {
    headline = isEn
      ? `${facts.playedSan} — Endgame Technique & Activity`
      : `${facts.playedSan} —— 残局细腻定型与抢位`;
    intent = isEn
      ? `${sideEn} repositions the ${pieceEn} to ${facts.toSq} to maximize endgame activity and restrict counterplay.`
      : `${sideZh}将${pieceZh}精准调整至 ${facts.toSq}，提升残局子力活跃度并压缩对手反击空间。`;
  } else {
    headline = isEn
      ? `${facts.playedSan} — Strategic Regrouping`
      : `${facts.playedSan} —— 中局战略调子与施压`;
    intent = isEn
      ? `${sideEn} maneuvers the ${pieceEn} from ${facts.fromSq} to ${facts.toSq}, improving coordination and preparing the next tactical break.`
      : `${sideZh}将${pieceZh}由 ${facts.fromSq} 转运至 ${facts.toSq}，改善子力呼应并为下一波推进蓄力。`;
  }

  const pvLine = facts.pvSan.length > 0 ? facts.pvSan.join(' → ') : '';
  const threatOrLine = pvLine
    ? isEn
      ? `Engine continuation (${facts.evalAfterStr}): ${pvLine}.`
      : `引擎推演后续主线（当前评估 ${facts.evalAfterStr}）：${pvLine}。`
    : isEn
      ? `Current evaluation stands at ${facts.evalAfterStr} (material balance ${facts.materialDiffWhite >= 0 ? '+' : ''}${facts.materialDiffWhite}).`
      : `当前局面评估 ${facts.evalAfterStr}（白方子力差 ${facts.materialDiffWhite >= 0 ? '+' : ''}${facts.materialDiffWhite}）。`;

  let alternativeNote = '';
  if (facts.cpSwingForMover !== null && facts.cpSwingForMover <= -75 && facts.bestSan && facts.bestSan !== facts.playedSan) {
    alternativeNote = isEn
      ? `Turning point: engine preferred ${facts.bestSan} here (shift ${facts.evalBeforeStr} → ${facts.evalAfterStr}).`
      : `关键转折点：引擎更倾向 ${facts.bestSan}（评估由 ${facts.evalBeforeStr} 变为 ${facts.evalAfterStr}）。`;
  } else if (facts.altSan && facts.altSan !== facts.playedSan) {
    alternativeNote = isEn
      ? `Alternative candidate: ${facts.altSan} was also playable, leading to a different structural balance.`
      : `备选方案对比：${facts.altSan} 同样是一步合理候选，会引导局面走向不同的子力结构。`;
  } else {
    alternativeNote = isEn
      ? `Evaluation remained steady (${facts.evalBeforeStr} → ${facts.evalAfterStr}), matching top-engine standards.`
      : `局面评估平稳（${facts.evalBeforeStr} → ${facts.evalAfterStr}），符合顶尖引擎一线水准。`;
  }

  return {
    headline,
    intent,
    threatOrLine,
    alternativeNote,
    moveTag,
    source: 'local',
    model: null,
  };
}

function truncateStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

/**
 * Generates deep, natural-language commentary using the configured LLM provider chain,
 * strictly grounded in `chess.js` + Stockfish facts to prevent chess hallucinations.
 */
export async function generateAiMasterCommentary(params: {
  fetchImpl: FetchLike;
  providers: LlmConfig[];
  req: MasterCommentaryRequest;
}): Promise<{ commentary: MasterMoveCommentary; model: string; tokensIn: number; tokensOut: number }> {
  const { fetchImpl, providers, req } = params;
  const facts = buildPositionFacts(req);
  if (!facts) {
    throw new Error('INVALID_POSITION_OR_MOVE');
  }

  const isEn = req.locale === 'en';
  const system = isEn
    ? `You are a world-class Grandmaster chess commentator explaining a real top-level game step by step to an improving club player.
RULES:
- Rely ONLY on the verified chess facts and Stockfish continuation supplied in the JSON payload. NEVER invent pieces, captures, checks, or squares that are not in the facts.
- Be insightful, vivid, and concise: explain *why* the GM played this move, what threat or plan follows, and briefly compare an alternative when relevant.
- Return STRICT JSON only with keys: headline (max 70 chars), intent (2 concise sentences, max 240 chars), threatOrLine (1-2 sentences referencing the actual PV/eval, max 220 chars), alternativeNote (1 sentence, max 180 chars), moveTag (one of: brilliant, sharp, solid, turning_point, inaccuracy, book).`
    : `你是一位国际象棋特级大师解说员，正在为棋友逐招讲解一场世界顶尖对弈。
核心准则：
- 严格依据输入 JSON 中经引擎校验的精确事实（当前着法、吃子/将军/易位状态、引擎评估分与主线 PV）进行解说，绝对禁止编造棋盘上不存在的棋子、吃子或格子！
- 语言要生动、凝练、有洞察力，讲清特级大师「为什么下这步」「蕴含什么威胁或中残局计划」以及「为什么不走另一招」。
- 仅返回合法 JSON，包含键：headline（≤26字一句话定调）、intent（2句讲清本着战略/战术意图，≤110字）、threatOrLine（1-2句结合引擎主线与评估分拆解后续威胁，≤100字）、alternativeNote（1句对比备选方案或转折点，≤85字）、moveTag（仅限 brilliant/sharp/solid/turning_point/inaccuracy/book）。`;

  const factPayload = {
    match: {
      event: req.event || 'Top GM Tournament',
      white: req.white || 'White',
      black: req.black || 'Black',
      opening: req.opening || '',
      ply: req.ply,
      moveNumber: Math.ceil(req.ply / 2),
      sideToMove: facts.moverColor === 'w' ? 'White' : 'Black',
    },
    move: {
      san: facts.playedSan,
      uci: facts.playedUci,
      piece: facts.piece,
      from: facts.fromSq,
      to: facts.toSq,
      captured: facts.captured,
      isCheck: facts.isCheck,
      isCheckmate: facts.isCheckmate,
      castled: facts.isCastleKing ? 'kingside' : facts.isCastleQueen ? 'queenside' : null,
      promotion: facts.promotion,
    },
    engine: {
      phase: facts.phase,
      evalBeforeWhite: facts.evalBeforeStr,
      evalAfterWhite: facts.evalAfterStr,
      cpSwingForMover: facts.cpSwingForMover,
      bestMoveSan: facts.bestSan,
      principalVariationSan: facts.pvSan,
      alternativeSan: facts.altSan,
      materialDiffWhite: facts.materialDiffWhite,
    },
  };

  let lastErr: unknown = null;
  for (const provider of providers) {
    try {
      const res = await completeJsonAuto(fetchImpl, provider, {
        system,
        user: JSON.stringify(factPayload),
        maxTokens: 420,
        temperature: 0.3,
      });

      const raw = res.data as Record<string, unknown> | null;
      if (!raw || typeof raw !== 'object') {
        throw new Error('NON_OBJECT_JSON');
      }

      const headline = truncateStr(raw.headline, 120);
      const intent = truncateStr(raw.intent, 360);
      const threatOrLine = truncateStr(raw.threatOrLine, 320);
      const alternativeNote = truncateStr(raw.alternativeNote, 260);
      const rawTag = String(raw.moveTag ?? '').trim() as MasterMoveCommentary['moveTag'];
      const moveTag = VALID_TAGS.has(rawTag) ? rawTag : classifyMoveTag(facts, req.ply);

      if (!headline || !intent) {
        throw new Error('INCOMPLETE_COMMENTARY_JSON');
      }

      return {
        commentary: {
          headline,
          intent,
          threatOrLine: threatOrLine || generateLocalMasterCommentary(req).threatOrLine,
          alternativeNote,
          moveTag,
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
