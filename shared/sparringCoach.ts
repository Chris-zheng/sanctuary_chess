// Pure Live Guided Sparring Coach (Phase 4A)
//
// Evaluates a player's move against pre-computed Stockfish MultiPV candidates and
// builds a 2-stage Socratic coaching prompt:
//   - Stage 1 (Non-spoiler conceptual nudge): points out *why* the move gives up
//     advantage (hanging piece, missed tactic, king safety, center control) and
//     highlights only the origin square of the better piece without spoiling the target.
//   - Stage 2 (Full reveal): shows the exact recommended move, win-probability swing,
//     concrete reason, and principal variation.
import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';

export type SparringStrictness = 'gentle' | 'strict';
export type SparringSeverity = 'none' | 'inaccuracy' | 'mistake' | 'blunder';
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
  stage1HintZh: string;
  stage1HintEn: string;
  stage2ExplanationZh: string;
  stage2ExplanationEn: string;
}

const PIECE_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

const PIECE_NAME_ZH: Record<PieceSymbol, string> = {
  p: '兵',
  n: '马',
  b: '象',
  r: '车',
  q: '后',
  k: '王',
};

const PIECE_NAME_EN: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5', 'c4', 'f4', 'c5', 'f5']);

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

function applyUciSafe(chess: Chess, uci: string) {
  if (!uci || uci.length < 4) return null;
  try {
    return chess.move({
      from: uci.slice(0, 2) as Square,
      to: uci.slice(2, 4) as Square,
      promotion: uci.length >= 5 ? (uci[4] as PieceSymbol) : undefined,
    });
  } catch {
    return null;
  }
}

function pvUciToSan(fen: string, pv: string[], maxPlies = 4): string[] {
  const sim = new Chess(fen);
  const out: string[] = [];
  for (const uci of pv.slice(0, maxPlies)) {
    const mv = applyUciSafe(sim, uci);
    if (!mv) break;
    out.push(mv.san);
  }
  return out;
}

function findHangingPieceAfterMove(
  chessAfter: Chess,
  moverColor: Color,
  movedToSq: Square,
): { square: Square; piece: PieceSymbol; isMovedPiece: boolean } | null {
  const oppColor: Color = moverColor === 'w' ? 'b' : 'w';
  const board = chessAfter.board();
  let worst: { square: Square; piece: PieceSymbol; value: number; isMovedPiece: boolean } | null = null;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const cell = board[r][c];
      if (!cell || cell.color !== moverColor || cell.type === 'k') continue;
      const sq = cell.square;
      const attackedByOpp = chessAfter.isAttacked(sq, oppColor);
      if (!attackedByOpp) continue;
      const defendedByOwn = chessAfter.isAttacked(sq, moverColor);
      if (!defendedByOwn) {
        const val = PIECE_VALUE[cell.type];
        const isMoved = sq === movedToSq;
        if (!worst || val > worst.value || (val === worst.value && isMoved && !worst.isMovedPiece)) {
          worst = { square: sq, piece: cell.type, value: val, isMovedPiece: isMoved };
        }
      }
    }
  }

  return worst ? { square: worst.square, piece: worst.piece, isMovedPiece: worst.isMovedPiece } : null;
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
}): SparringDecision {
  const {
    fenBefore,
    playedUci,
    bestCandidates,
    playedEvalAfterMoverView,
    strictness,
    bookExempt = false,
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
    stage1HintZh: '',
    stage1HintEn: '',
    stage2ExplanationZh: '',
    stage2ExplanationEn: '',
  };

  if (!best || !best.uci || best.uci === playedUci || bookExempt) {
    return fallback;
  }

  const matchedCandidate = bestCandidates.find((c) => c.uci === playedUci) || null;
  const playedEval: SparringEvalPoint | null = matchedCandidate
    ? { cp: matchedCandidate.cp, isMate: matchedCandidate.isMate, mateIn: matchedCandidate.mateIn }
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

  // Build chess.js contextual inspection for accurate, non-hallucinated Stage 1 & Stage 2 copy
  let playedSan = playedUci;
  let bestSan = best.uci;
  let pvSan: string[] = [];
  let conceptTag: SparringConceptTag = 'positional';
  let stage1HintZh = '';
  let stage1HintEn = '';
  let stage2ExplanationZh = '';
  let stage2ExplanationEn = '';

  const bestFromSq = best.uci.slice(0, 2);
  const bestToSq = best.uci.slice(2, 4);

  try {
    const simPlayed = new Chess(fenBefore);
    const moverColor = simPlayed.turn();
    const playedMove = applyUciSafe(simPlayed, playedUci);
    if (playedMove) playedSan = playedMove.san;

    const simBest = new Chess(fenBefore);
    const bestMove = applyUciSafe(simBest, best.uci);
    if (bestMove) bestSan = bestMove.san;

    pvSan = pvUciToSan(fenBefore, best.pv.length > 0 ? best.pv : [best.uci], 4);

    const bestPieceZh = bestMove ? PIECE_NAME_ZH[bestMove.piece] : '棋子';
    const bestPieceEn = bestMove ? PIECE_NAME_EN[bestMove.piece] : 'piece';
    const hanging = playedMove
      ? findHangingPieceAfterMove(simPlayed, moverColor, playedMove.to)
      : null;

    if (missedForcedMate) {
      conceptTag = 'missed_mate';
      stage1HintZh = `你有直接杀王的机会！先别急着走 ${playedSan}，看看 ${bestFromSq} 上的${bestPieceZh}能不能发动致命将杀。`;
      stage1HintEn = `You have a forced checkmate! Pause before ${playedSan} and inspect how your ${bestPieceEn} on ${bestFromSq} can finish the king.`;
    } else if (blunderedIntoMate) {
      conceptTag = 'king_safety';
      stage1HintZh = `${playedSan} 会让对手找到连续将杀路线！先检查己方王翼防线，留意 ${bestFromSq} 上的${bestPieceZh}。`;
      stage1HintEn = `${playedSan} allows a forced checkmate! Check your king safety first and look at your ${bestPieceEn} on ${bestFromSq}.`;
    } else if (hanging) {
      conceptTag = 'hanging';
      const hZh = PIECE_NAME_ZH[hanging.piece];
      const hEn = PIECE_NAME_EN[hanging.piece];
      stage1HintZh = `${playedSan} 后，你在 ${hanging.square} 上的${hZh}失去保护会被白吃！先想想如何化解威胁，或优先动用 ${bestFromSq} 上的${bestPieceZh}。`;
      stage1HintEn = `After ${playedSan}, your ${hEn} on ${hanging.square} is left undefended! Defend or counter first—take a look at your ${bestPieceEn} on ${bestFromSq}.`;
    } else if (bestMove?.promotion) {
      conceptTag = 'promotion';
      stage1HintZh = `你错过了小兵升变或关键推进良机！重新观察 ${bestFromSq} 上的兵。`;
      stage1HintEn = `You missed a decisive pawn promotion opportunity—look again at your pawn on ${bestFromSq}.`;
    } else if (bestMove?.captured) {
      conceptTag = 'tactic';
      const capZh = PIECE_NAME_ZH[bestMove.captured];
      const capEn = PIECE_NAME_EN[bestMove.captured];
      stage1HintZh = `棋盘上有更直接的得子/兑子战术机会（目标涉及对方${capZh}）！看看 ${bestFromSq} 上的${bestPieceZh}能否先发制人。`;
      stage1HintEn = `There is a sharper tactical capture available (targeting their ${capEn}). Look closely at your ${bestPieceEn} on ${bestFromSq}.`;
    } else if (bestMove && (bestMove.flags.includes('k') || bestMove.flags.includes('q'))) {
      conceptTag = 'king_safety';
      stage1HintZh = `在发起其他行动前，先把王转移到安全位置会更稳健，考虑完成王车易位。`;
      stage1HintEn = `Before pushing elsewhere, tucking your king into safety is much stronger—consider castling first.`;
    } else if (simBest.inCheck()) {
      conceptTag = 'tactic';
      stage1HintZh = `你可以先手将军打乱对手节奏！观察 ${bestFromSq} 上的${bestPieceZh}是否有强力先手。`;
      stage1HintEn = `You have a strong forcing check to seize the initiative! Inspect your ${bestPieceEn} on ${bestFromSq}.`;
    } else if (bestMove && CENTER_SQUARES.has(bestMove.to)) {
      conceptTag = 'center';
      stage1HintZh = `${playedSan} 稍显被动，你有更好的办法抢占核心中心格。留意 ${bestFromSq} 上的${bestPieceZh}。`;
      stage1HintEn = `${playedSan} cedes initiative; you can contest the central squares more actively with your ${bestPieceEn} on ${bestFromSq}.`;
    } else if (bestMove && (bestMove.piece === 'n' || bestMove.piece === 'b')) {
      conceptTag = 'development';
      stage1HintZh = `这步略微放慢了出子与子力协调，看看 ${bestFromSq} 上的${bestPieceZh}能否抢占更活跃的格子。`;
      stage1HintEn = `This slows your piece coordination—check if your ${bestPieceEn} on ${bestFromSq} has a more active square.`;
    } else {
      conceptTag = 'positional';
      stage1HintZh = `这里存在更紧凑有力的选择（预计可多保住约 ${winLossPct.toFixed(0)}% 胜率）。重点观察 ${bestFromSq} 上的${bestPieceZh}。`;
      stage1HintEn = `There is a stronger continuation here (worth ~${winLossPct.toFixed(0)}% win chance). Re-examine your ${bestPieceEn} on ${bestFromSq}.`;
    }

    const bestScoreLabel = formatScoreCp(bestCp, best.isMate, best.mateIn);
    const playedScoreLabel = formatScoreCp(playedCp, playedEval.isMate, playedEval.mateIn);
    const pvLineStr = pvSan.length > 1 ? pvSan.join(' → ') : bestSan;

    stage2ExplanationZh = `推荐走 ${bestSan}（评估 ${bestScoreLabel}），优于原招 ${playedSan}（${playedScoreLabel}，胜率少 ${winLossPct.toFixed(1)}%）。后续主线：${pvLineStr}。`;
    stage2ExplanationEn = `${bestSan} (${bestScoreLabel}) outperforms ${playedSan} (${playedScoreLabel}, -${winLossPct.toFixed(1)}% win chance). Key continuation: ${pvLineStr}.`;
  } catch {
    stage1HintZh = `这步还有更好的选择，先观察 ${bestFromSq} 上的棋子。`;
    stage1HintEn = `There is a stronger move here—re-examine the piece on ${bestFromSq}.`;
    stage2ExplanationZh = `教练推荐 ${best.uci}，预计可多保住 ${winLossPct.toFixed(1)}% 胜率。`;
    stage2ExplanationEn = `Coach recommends ${best.uci}, preserving ${winLossPct.toFixed(1)}% more win probability.`;
  }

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
    playedSan,
    bestUci: best.uci,
    bestSan,
    bestFromSq,
    bestToSq,
    pvSan,
    stage1HintZh,
    stage1HintEn,
    stage2ExplanationZh,
    stage2ExplanationEn,
  };
}
