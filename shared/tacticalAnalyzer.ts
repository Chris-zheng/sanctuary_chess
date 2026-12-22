// Deterministic Chess Tactical & Positional Fact Analyzer (P0 + P1)
//
// 100% chess.js-verified analysis with zero hallucination:
// - Static Exchange Evaluation (SEE) with X-ray & pinned-defender awareness
// - Self-abandoned defense detection (comparing pre-move vs post-move control)
// - 8+ tactical motifs (mate, fork, pin, skewer, discovered attack/check,
//   removing the defender, promotion, king exposure, under-defended/hanging)
// - Refutation line (opponent punishment) analysis & best-move intent comparison
// - Opponent last-move threat radar (Null-Move probe interpretation)
// - ELO-adaptive coaching tone (beginner / intermediate / advanced)
import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';

export type TacticalMotifId =
  | 'forced_mate'
  | 'back_rank'
  | 'hanging'
  | 'bad_trade'
  | 'abandoned_defense'
  | 'fork'
  | 'pin'
  | 'skewer'
  | 'discovered_attack'
  | 'removing_defender'
  | 'promotion'
  | 'king_exposure'
  | 'center_control'
  | 'development'
  | 'castling_safety'
  | 'counter_attack';

export const MOTIF_LABELS: Record<TacticalMotifId, { zh: string; en: string }> = {
  forced_mate: { zh: '强制杀王', en: 'Forced Mate' },
  back_rank: { zh: '底线杀机', en: 'Back-Rank Threat' },
  hanging: { zh: '白送无保护子', en: 'Hanging Piece' },
  bad_trade: { zh: '亏子交换', en: 'Losing Trade' },
  abandoned_defense: { zh: '自断防守', en: 'Abandoned Defense' },
  fork: { zh: '捉双 / 抽将', en: 'Fork' },
  pin: { zh: '牵制', en: 'Pin' },
  skewer: { zh: '串击', en: 'Skewer' },
  discovered_attack: { zh: '闪击 / 闪将', en: 'Discovered Attack' },
  removing_defender: { zh: '消除保护', en: 'Removing Defender' },
  promotion: { zh: '兵升变威胁', en: 'Pawn Promotion' },
  king_exposure: { zh: '王城暴露', en: 'King Exposure' },
  center_control: { zh: '争夺中心', en: 'Center Control' },
  development: { zh: '出子协调', en: 'Piece Activity' },
  castling_safety: { zh: '易位护王', en: 'King Safety' },
  counter_attack: { zh: '先手反击', en: 'Counter-Attack' },
};

export const PIECE_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

export const PIECE_NAME_ZH: Record<PieceSymbol, string> = {
  p: '兵',
  n: '马',
  b: '象',
  r: '车',
  q: '后',
  k: '王',
};

export const PIECE_NAME_EN: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const FILES = 'abcdefgh';
const CENTER_SQUARES = new Set<string>(['d4', 'e4', 'd5', 'e5', 'c4', 'f4', 'c5', 'f5']);

export interface VulnerablePieceInfo {
  square: Square;
  piece: PieceSymbol;
  value: number;
  attackers: number;
  defenders: number;
  isMovedPiece: boolean;
  seeLoss: number; // positive = mover loses this many pawns of material on this square
  undefended: boolean;
}

export interface MoveTacticalFactSheet {
  moverColor: Color;
  playedUci: string;
  playedSan: string;
  bestUci: string;
  bestSan: string;
  bestFromSq: string;
  bestToSq: string;
  refutationFirstUci: string | null;
  refutationFirstSan: string | null;
  refutationPvUci: string[];
  refutationPvSan: string[];
  bestPvUci: string[];
  bestPvSan: string[];
  dangerSquare: string | null;
  motifs: TacticalMotifId[];
  motifLabelsZh: string[];
  motifLabelsEn: string[];
  materialLostInRefutation: number;
  abandonedSquare: string | null;
  abandonedPiece: PieceSymbol | null;
  whyBadZh: string;
  whyBadEn: string;
  opponentPlanZh: string;
  opponentPlanEn: string;
  whyBestZh: string;
  whyBestEn: string;
  stage1HintZh: string;
  stage1HintEn: string;
  stage2SummaryZh: string;
  stage2SummaryEn: string;
}

export interface OpponentThreatAnalysis {
  hasThreat: boolean;
  severity: 'low' | 'medium' | 'high';
  oppMoveUci: string;
  oppMoveSan: string;
  threatUci: string | null;
  threatSan: string | null;
  targetSquare: string | null;
  motifs: TacticalMotifId[];
  motifLabelsZh: string[];
  motifLabelsEn: string[];
  headlineZh: string;
  headlineEn: string;
  detailZh: string;
  detailEn: string;
}

function sqToRc(sq: string): { r: number; c: number } | null {
  if (!sq || sq.length < 2) return null;
  const c = FILES.indexOf(sq[0]);
  const r = 8 - Number(sq[1]);
  if (c < 0 || c > 7 || r < 0 || r > 7 || !Number.isInteger(r)) return null;
  return { r, c };
}

function rcToSq(r: number, c: number): Square | null {
  if (r < 0 || r > 7 || c < 0 || c > 7) return null;
  return `${FILES[c]}${8 - r}` as Square;
}

export function applyUciSafe(chess: Chess, uci: string | null | undefined) {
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

export function pvUciToSanList(fen: string, pv: string[], maxPlies = 5): string[] {
  const out: string[] = [];
  try {
    const sim = new Chess(fen);
    for (const uci of pv.slice(0, maxPlies)) {
      const mv = applyUciSafe(sim, uci);
      if (!mv) break;
      out.push(mv.san);
    }
  } catch {
    // ignore invalid FEN
  }
  return out;
}

export function computeMaterialScore(chess: Chess, side: Color): number {
  let sum = 0;
  for (const row of chess.board()) {
    for (const cell of row) {
      if (!cell || cell.type === 'k') continue;
      const val = PIECE_VALUE[cell.type];
      sum += cell.color === side ? val : -val;
    }
  }
  return sum;
}

function findKingSquare(chess: Chess, color: Color): Square | null {
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell && cell.color === color && cell.type === 'k') {
        return cell.square;
      }
    }
  }
  return null;
}

/**
 * Counts squares of `attackerColor` that attack `targetSq`.
 * Uses chess.js's built-in attackers() when present or falls back to ray/step scanning.
 */
function getAttackersOnSquare(chess: Chess, targetSq: Square, attackerColor: Color): Array<{ sq: Square; piece: PieceSymbol }> {
  const out: Array<{ sq: Square; piece: PieceSymbol }> = [];
  const rc = sqToRc(targetSq);
  if (!rc) return out;
  const board = chess.board();

  // Pawn attackers
  const pawnDir = attackerColor === 'w' ? 1 : -1;
  for (const dc of [-1, 1]) {
    const pr = rc.r + pawnDir;
    const pc = rc.c + dc;
    const pSq = rcToSq(pr, pc);
    if (pSq) {
      const cell = board[pr][pc];
      if (cell && cell.color === attackerColor && cell.type === 'p') {
        out.push({ sq: pSq, piece: 'p' });
      }
    }
  }

  // Knight attackers
  const knightOffsets = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2], [1, 2], [2, -1], [2, 1],
  ];
  for (const [dr, dc] of knightOffsets) {
    const nr = rc.r + dr;
    const nc = rc.c + dc;
    const nSq = rcToSq(nr, nc);
    if (nSq) {
      const cell = board[nr][nc];
      if (cell && cell.color === attackerColor && cell.type === 'n') {
        out.push({ sq: nSq, piece: 'n' });
      }
    }
  }

  // King attackers
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const kr = rc.r + dr;
      const kc = rc.c + dc;
      const kSq = rcToSq(kr, kc);
      if (kSq) {
        const cell = board[kr][kc];
        if (cell && cell.color === attackerColor && cell.type === 'k') {
          out.push({ sq: kSq, piece: 'k' });
        }
      }
    }
  }

  // Orthogonal sliders (rook / queen)
  const ortho = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (const [dr, dc] of ortho) {
    let r = rc.r + dr;
    let c = rc.c + dc;
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const cell = board[r][c];
      if (cell) {
        if (cell.color === attackerColor && (cell.type === 'r' || cell.type === 'q')) {
          out.push({ sq: cell.square, piece: cell.type });
        }
        break;
      }
      r += dr;
      c += dc;
    }
  }

  // Diagonal sliders (bishop / queen)
  const diag = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  for (const [dr, dc] of diag) {
    let r = rc.r + dr;
    let c = rc.c + dc;
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const cell = board[r][c];
      if (cell) {
        if (cell.color === attackerColor && (cell.type === 'b' || cell.type === 'q')) {
          out.push({ sq: cell.square, piece: cell.type });
        }
        break;
      }
      r += dr;
      c += dc;
    }
  }

  return out.sort((a, b) => PIECE_VALUE[a.piece] - PIECE_VALUE[b.piece]);
}

/**
 * Static Exchange Evaluation (SEE) from the perspective of the side capturing on `targetSq`.
 * Simulates legal least-valuable-attacker captures sequentially using chess.js so
 * pinned defenders and X-ray attackers are automatically handled accurately!
 * Returns net material gain (in pawns) for the initial capturer (chessAfter.turn()).
 */
export function evaluateCaptureSee(fenAfter: string, targetSq: Square): number {
  try {
    const sim = new Chess(fenAfter);
    const target = sim.get(targetSq);
    if (!target || target.color === sim.turn()) return 0;

    const gains: number[] = [];
    let currentTargetVal = PIECE_VALUE[target.type];

    for (let depth = 0; depth < 8; depth++) {
      const captures = sim
        .moves({ verbose: true })
        .filter((m) => m.to === targetSq && Boolean(m.captured));
      if (captures.length === 0) break;

      captures.sort((a, b) => PIECE_VALUE[a.piece] - PIECE_VALUE[b.piece]);
      const chosen = captures[0];
      const prevGain = depth === 0 ? 0 : gains[depth - 1];
      gains.push(currentTargetVal - prevGain);
      currentTargetVal = chosen.promotion ? PIECE_VALUE[chosen.promotion] : PIECE_VALUE[chosen.piece];

      const applied = sim.move(chosen);
      if (!applied) break;
    }

    if (gains.length === 0) return 0;
    for (let i = gains.length - 1; i > 0; i--) {
      gains[i - 1] = -Math.max(-gains[i - 1], gains[i]);
    }
    return Math.max(0, gains[0]);
  } catch {
    return 0;
  }
}

/**
 * Finds the most critical vulnerable piece of `moverColor` right after their move
 * (either completely undefended or losing material via SEE).
 */
export function findMostVulnerablePiece(
  chessAfter: Chess,
  moverColor: Color,
  movedToSq: Square,
): VulnerablePieceInfo | null {
  const oppColor: Color = moverColor === 'w' ? 'b' : 'w';
  const fenAfter = chessAfter.fen();
  const board = chessAfter.board();
  let worst: VulnerablePieceInfo | null = null;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const cell = board[r][c];
      if (!cell || cell.color !== moverColor || cell.type === 'k') continue;
      const sq = cell.square;
      const attackers = getAttackersOnSquare(chessAfter, sq, oppColor);
      if (attackers.length === 0) continue;
      const defenders = getAttackersOnSquare(chessAfter, sq, moverColor);
      const seeLoss = evaluateCaptureSee(fenAfter, sq);
      const undefended = defenders.length === 0;
      if (!undefended && seeLoss <= 0) continue;

      const effectiveLoss = Math.max(seeLoss, undefended ? PIECE_VALUE[cell.type] : 0);
      const info: VulnerablePieceInfo = {
        square: sq,
        piece: cell.type,
        value: PIECE_VALUE[cell.type],
        attackers: attackers.length,
        defenders: defenders.length,
        isMovedPiece: sq === movedToSq,
        seeLoss: effectiveLoss,
        undefended,
      };
      if (
        !worst ||
        info.seeLoss > worst.seeLoss ||
        (info.seeLoss === worst.seeLoss && info.isMovedPiece && !worst.isMovedPiece)
      ) {
        worst = info;
      }
    }
  }
  return worst;
}

/**
 * Checks whether moving a piece from `fromSq` abandoned defense of an own piece that
 * became vulnerable immediately afterward.
 */
function detectAbandonedDefense(
  fenBefore: string,
  fenAfter: string,
  moverColor: Color,
  movedFromSq: Square,
  movedToSq: Square,
): { square: Square; piece: PieceSymbol } | null {
  try {
    const before = new Chess(fenBefore);
    const after = new Chess(fenAfter);
    const oppColor: Color = moverColor === 'w' ? 'b' : 'w';
    const boardAfter = after.board();

    let bestFound: { square: Square; piece: PieceSymbol; val: number } | null = null;

    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const cell = boardAfter[r][c];
        if (!cell || cell.color !== moverColor || cell.type === 'k') continue;
        const sq = cell.square;
        if (sq === movedToSq) continue;

        const defBefore = getAttackersOnSquare(before, sq, moverColor);
        const defAfter = getAttackersOnSquare(after, sq, moverColor);
        const wasDefendedByMover = defBefore.some((d) => d.sq === movedFromSq);
        if (!wasDefendedByMover || defAfter.length >= defBefore.length) continue;

        const attAfter = getAttackersOnSquare(after, sq, oppColor);
        if (attAfter.length === 0) continue;

        const seeLoss = evaluateCaptureSee(fenAfter, sq);
        if (seeLoss > 0 || defAfter.length === 0) {
          const val = PIECE_VALUE[cell.type];
          if (!bestFound || val > bestFound.val) {
            bestFound = { square: sq, piece: cell.type, val };
          }
        }
      }
    }
    return bestFound ? { square: bestFound.square, piece: bestFound.piece } : null;
  } catch {
    return null;
  }
}

/**
 * Detects tactical motifs created by a specific move `uci` played from `fenBeforeMove`.
 */
export function detectSingleMoveMotifs(
  fenBeforeMove: string,
  uci: string,
): {
  motifs: TacticalMotifId[];
  forkTargets: Array<{ sq: Square; piece: PieceSymbol }>;
  pinTarget: { pinnedSq: Square; pinnedPiece: PieceSymbol; behindSq: Square; behindPiece: PieceSymbol } | null;
  skewerTarget: { frontSq: Square; frontPiece: PieceSymbol; behindSq: Square; behindPiece: PieceSymbol } | null;
  discoveredTarget: { sq: Square; piece: PieceSymbol; byPiece: PieceSymbol } | null;
  isCheck: boolean;
  isCheckmate: boolean;
  isBackRankMate: boolean;
  captured: PieceSymbol | null;
  movedPiece: PieceSymbol | null;
  toSq: Square | null;
  fromSq: Square | null;
  san: string;
} {
  const empty = {
    motifs: [] as TacticalMotifId[],
    forkTargets: [] as Array<{ sq: Square; piece: PieceSymbol }>,
    pinTarget: null as { pinnedSq: Square; pinnedPiece: PieceSymbol; behindSq: Square; behindPiece: PieceSymbol } | null,
    skewerTarget: null as { frontSq: Square; frontPiece: PieceSymbol; behindSq: Square; behindPiece: PieceSymbol } | null,
    discoveredTarget: null as { sq: Square; piece: PieceSymbol; byPiece: PieceSymbol } | null,
    isCheck: false,
    isCheckmate: false,
    isBackRankMate: false,
    captured: null as PieceSymbol | null,
    movedPiece: null as PieceSymbol | null,
    toSq: null as Square | null,
    fromSq: null as Square | null,
    san: uci,
  };

  try {
    const before = new Chess(fenBeforeMove);
    const moverColor = before.turn();
    const victimColor: Color = moverColor === 'w' ? 'b' : 'w';
    const after = new Chess(fenBeforeMove);
    const mv = applyUciSafe(after, uci);
    if (!mv) return empty;

    const motifs = new Set<TacticalMotifId>();
    const isCheck = after.inCheck();
    const isCheckmate = after.isCheckmate();
    let isBackRankMate = false;

    if (isCheckmate) {
      motifs.add('forced_mate');
      const victimKing = findKingSquare(after, victimColor);
      if (victimKing) {
        const backRank = victimColor === 'w' ? '1' : '8';
        if (victimKing[1] === backRank && (mv.piece === 'r' || mv.piece === 'q') && mv.to[1] === backRank) {
          isBackRankMate = true;
          motifs.add('back_rank');
        }
      }
    }

    if (mv.promotion) {
      motifs.add('promotion');
    }

    // 1. Fork detection: moved piece simultaneously attacks >= 2 valuable/undefended enemy pieces (or King + valuable piece)
    const forkTargets: Array<{ sq: Square; piece: PieceSymbol }> = [];
    const boardAfter = after.board();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const cell = boardAfter[r][c];
        if (!cell || cell.color !== victimColor) continue;
        const attackers = getAttackersOnSquare(after, cell.square, moverColor);
        if (!attackers.some((a) => a.sq === mv.to)) continue;
        const defenders = getAttackersOnSquare(after, cell.square, victimColor);
        const isValuableTarget =
          cell.type === 'k' ||
          PIECE_VALUE[cell.type] > PIECE_VALUE[mv.piece] ||
          (PIECE_VALUE[cell.type] >= 3 && defenders.length === 0) ||
          (cell.type === 'r' || cell.type === 'q');
        if (isValuableTarget) {
          forkTargets.push({ sq: cell.square, piece: cell.type });
        }
      }
    }
    if (forkTargets.length >= 2) {
      motifs.add('fork');
    }

    // 2. Pin & Skewer detection along rays from mv.to if moved piece is a slider (b, r, q)
    let pinTarget: { pinnedSq: Square; pinnedPiece: PieceSymbol; behindSq: Square; behindPiece: PieceSymbol } | null = null;
    let skewerTarget: { frontSq: Square; frontPiece: PieceSymbol; behindSq: Square; behindPiece: PieceSymbol } | null = null;
    const toRc = sqToRc(mv.to);
    const movedFinalPiece = (mv.promotion || mv.piece) as PieceSymbol;

    if (toRc && (movedFinalPiece === 'b' || movedFinalPiece === 'r' || movedFinalPiece === 'q')) {
      const dirs: Array<[number, number]> = [];
      if (movedFinalPiece === 'r' || movedFinalPiece === 'q') {
        dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
      }
      if (movedFinalPiece === 'b' || movedFinalPiece === 'q') {
        dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
      }

      for (const [dr, dc] of dirs) {
        let r = toRc.r + dr;
        let c = toRc.c + dc;
        let firstEnemy: { sq: Square; piece: PieceSymbol } | null = null;
        while (r >= 0 && r < 8 && c >= 0 && c < 8) {
          const cell = boardAfter[r][c];
          if (cell) {
            if (cell.color === moverColor) break;
            if (!firstEnemy) {
              firstEnemy = { sq: cell.square, piece: cell.type };
            } else {
              const frontVal = PIECE_VALUE[firstEnemy.piece];
              const behindVal = PIECE_VALUE[cell.type];
              // Pin: less valuable enemy piece in front of King or higher-value piece
              if (firstEnemy.piece !== 'k' && behindVal > frontVal && (cell.type === 'k' || behindVal >= 5)) {
                if (!pinTarget || behindVal > PIECE_VALUE[pinTarget.behindPiece]) {
                  pinTarget = {
                    pinnedSq: firstEnemy.sq,
                    pinnedPiece: firstEnemy.piece,
                    behindSq: cell.square,
                    behindPiece: cell.type,
                  };
                }
              }
              // Skewer: King or higher-value piece in front of a valuable piece (N/B/R/Q)
              if (frontVal > behindVal && behindVal >= 3 && (firstEnemy.piece === 'k' || frontVal >= 5)) {
                if (!skewerTarget || behindVal > PIECE_VALUE[skewerTarget.behindPiece]) {
                  skewerTarget = {
                    frontSq: firstEnemy.sq,
                    frontPiece: firstEnemy.piece,
                    behindSq: cell.square,
                    behindPiece: cell.type,
                  };
                }
              }
              break;
            }
          }
          r += dr;
          c += dc;
        }
      }
    }
    if (pinTarget) motifs.add('pin');
    if (skewerTarget) motifs.add('skewer');

    // 3. Discovered attack / check: another own slider now attacks an enemy high-value piece/king that it didn't attack before
    let discoveredTarget: { sq: Square; piece: PieceSymbol; byPiece: PieceSymbol } | null = null;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const cell = boardAfter[r][c];
        if (!cell || cell.color !== victimColor || PIECE_VALUE[cell.type] < 3) continue;
        const attBefore = getAttackersOnSquare(before, cell.square, moverColor);
        const attAfter = getAttackersOnSquare(after, cell.square, moverColor);
        for (const att of attAfter) {
          if (att.sq === mv.to) continue;
          if (att.piece !== 'b' && att.piece !== 'r' && att.piece !== 'q') continue;
          if (!attBefore.some((b) => b.sq === att.sq)) {
            if (!discoveredTarget || PIECE_VALUE[cell.type] > PIECE_VALUE[discoveredTarget.piece]) {
              discoveredTarget = { sq: cell.square, piece: cell.type, byPiece: att.piece };
            }
          }
        }
      }
    }
    if (discoveredTarget) motifs.add('discovered_attack');

    return {
      motifs: Array.from(motifs),
      forkTargets,
      pinTarget,
      skewerTarget,
      discoveredTarget,
      isCheck,
      isCheckmate,
      isBackRankMate,
      captured: mv.captured ?? null,
      movedPiece: mv.piece,
      toSq: mv.to,
      fromSq: mv.from,
      san: mv.san,
    };
  } catch {
    return empty;
  }
}

/**
 * Full tactical & pedagogical analysis comparing the player's move (and the opponent's
 * Stockfish refutation PV) against Stockfish's recommended best move & PV.
 */
export function analyzeMoveTactics(params: {
  fenBefore: string;
  playedUci: string;
  bestUci: string;
  bestPvUci?: string[];
  refutationPvUci?: string[];
  bestCp: number;
  playedCp: number;
  winLossPct: number;
  missedForcedMate?: boolean;
  blunderedIntoMate?: boolean;
  mateInForBest?: number;
  mateInForOpponent?: number;
  userElo?: number;
}): MoveTacticalFactSheet {
  const {
    fenBefore,
    playedUci,
    bestUci,
    bestPvUci = [],
    refutationPvUci = [],
    bestCp,
    playedCp,
    winLossPct,
    missedForcedMate = false,
    blunderedIntoMate = false,
    mateInForBest,
    mateInForOpponent,
    userElo = 1300,
  } = params;

  const isBeginner = userElo <= 1200;
  const bestFromSq = bestUci.slice(0, 2);
  const bestToSq = bestUci.slice(2, 4);

  const simBefore = new Chess(fenBefore);
  const moverColor = simBefore.turn();
  const oppColor: Color = moverColor === 'w' ? 'b' : 'w';

  const simAfterPlayed = new Chess(fenBefore);
  const playedMv = applyUciSafe(simAfterPlayed, playedUci);
  const playedSan = playedMv?.san ?? playedUci;
  const fenAfterPlayed = simAfterPlayed.fen();

  const simAfterBest = new Chess(fenBefore);
  const bestMv = applyUciSafe(simAfterBest, bestUci);
  const bestSan = bestMv?.san ?? bestUci;

  const cleanBestPv = bestPvUci.length > 0 ? bestPvUci.slice(0, 5) : [bestUci];
  const bestPvSan = pvUciToSanList(fenBefore, cleanBestPv, 5);

  const cleanRefPv = refutationPvUci.filter((u) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)).slice(0, 5);
  const refutationPvSan = cleanRefPv.length > 0 ? pvUciToSanList(fenAfterPlayed, cleanRefPv, 5) : [];
  const refutationFirstUci = cleanRefPv[0] ?? null;
  const refutationFirstSan = refutationPvSan[0] ?? null;

  const motifs = new Set<TacticalMotifId>();

  // 1. Inspect vulnerabilities immediately after played move
  const vulnerable = playedMv
    ? findMostVulnerablePiece(simAfterPlayed, moverColor, playedMv.to)
    : null;
  const abandoned = playedMv
    ? detectAbandonedDefense(fenBefore, fenAfterPlayed, moverColor, playedMv.from, playedMv.to)
    : null;

  // 2. Inspect opponent's refutation line (first reply + up to 4 plies)
  const refFirst = refutationFirstUci
    ? detectSingleMoveMotifs(fenAfterPlayed, refutationFirstUci)
    : null;

  // Simulate refutation sequence to see exact material swing & removing-the-defender pattern
  let materialLostInRefutation = 0;
  let refutationWonPiece: { sq: Square; piece: PieceSymbol } | null = null;
  let removingDefenderDetected = false;
  let refEndsInMate = false;

  if (cleanRefPv.length > 0) {
    try {
      const matStart = computeMaterialScore(simAfterPlayed, moverColor);
      const refSim = new Chess(fenAfterPlayed);
      let firstCapSq: Square | null = null;
      let thirdCapPiece: PieceSymbol | null = null;
      let thirdCapSq: Square | null = null;

      for (let i = 0; i < Math.min(4, cleanRefPv.length); i++) {
        const mv = applyUciSafe(refSim, cleanRefPv[i]);
        if (!mv) break;
        if (i === 0 && mv.captured) {
          firstCapSq = mv.to;
          refutationWonPiece = { sq: mv.to, piece: mv.captured };
        }
        if (i === 2 && mv.color === oppColor && mv.captured) {
          thirdCapPiece = mv.captured;
          thirdCapSq = mv.to;
          if (!refutationWonPiece || PIECE_VALUE[mv.captured] > PIECE_VALUE[refutationWonPiece.piece]) {
            refutationWonPiece = { sq: mv.to, piece: mv.captured };
          }
        }
        if (refSim.isCheckmate() && refSim.turn() === moverColor) {
          refEndsInMate = true;
        }
      }
      const matEnd = computeMaterialScore(refSim, moverColor);
      materialLostInRefutation = Math.max(0, matStart - matEnd);

      // Removing the defender: opponent traded/captured on ply 1 and then won a major/undefended piece on ply 3
      if (firstCapSq && thirdCapPiece && thirdCapSq && firstCapSq !== thirdCapSq && PIECE_VALUE[thirdCapPiece] >= 3) {
        removingDefenderDetected = true;
      }
    } catch {
      // ignore simulation failure
    }
  }

  // 3. Inspect best move's own tactical/positional intent
  const bestMeta = detectSingleMoveMotifs(fenBefore, bestUci);

  // Collect motifs in priority order
  if (missedForcedMate || blunderedIntoMate || refEndsInMate || refFirst?.isCheckmate) {
    motifs.add('forced_mate');
  }
  if (refFirst?.isBackRankMate || bestMeta.isBackRankMate) {
    motifs.add('back_rank');
  }
  if (refFirst?.motifs.includes('fork')) motifs.add('fork');
  if (refFirst?.motifs.includes('pin')) motifs.add('pin');
  if (refFirst?.motifs.includes('skewer')) motifs.add('skewer');
  if (refFirst?.motifs.includes('discovered_attack')) motifs.add('discovered_attack');
  if (removingDefenderDetected) motifs.add('removing_defender');
  if (abandoned) motifs.add('abandoned_defense');
  if (vulnerable) {
    motifs.add(vulnerable.undefended ? 'hanging' : 'bad_trade');
  }
  if (refFirst?.motifs.includes('promotion') || bestMeta.motifs.includes('promotion')) {
    motifs.add('promotion');
  }
  if (bestMeta.motifs.includes('fork')) motifs.add('fork');
  if (bestMeta.motifs.includes('pin')) motifs.add('pin');
  if (bestMeta.motifs.includes('skewer')) motifs.add('skewer');
  if (bestMeta.motifs.includes('discovered_attack')) motifs.add('discovered_attack');

  if (bestMv && (bestMv.flags.includes('k') || bestMv.flags.includes('q'))) {
    motifs.add('castling_safety');
  }
  if (motifs.size === 0) {
    if (bestMv && CENTER_SQUARES.has(bestMv.to)) {
      motifs.add('center_control');
    } else if (bestMv && (bestMv.piece === 'n' || bestMv.piece === 'b')) {
      motifs.add('development');
    } else if (bestMeta.isCheck || bestMeta.captured) {
      motifs.add('counter_attack');
    }
  }

  // Pick danger square for red 3D ring highlight
  let dangerSquare: string | null = null;
  if (blunderedIntoMate || refEndsInMate) {
    dangerSquare = findKingSquare(simAfterPlayed, moverColor);
  } else if (vulnerable) {
    dangerSquare = vulnerable.square;
  } else if (abandoned) {
    dangerSquare = abandoned.square;
  } else if (refutationWonPiece) {
    dangerSquare = refutationWonPiece.sq;
  } else if (refFirst?.toSq) {
    dangerSquare = refFirst.toSq;
  }

  const bestPieceZh = bestMv ? PIECE_NAME_ZH[bestMv.piece] : '棋子';
  const bestPieceEn = bestMv ? PIECE_NAME_EN[bestMv.piece] : 'piece';
  const playedPieceZh = playedMv ? PIECE_NAME_ZH[playedMv.piece] : '棋子';
  const playedPieceEn = playedMv ? PIECE_NAME_EN[playedMv.piece] : 'piece';

  // ---------------- Build "Why Bad" (为什么不该这么走) ----------------
  let whyBadZh = '';
  let whyBadEn = '';

  if (missedForcedMate) {
    const mSteps = mateInForBest ? `${Math.abs(mateInForBest)} 步内` : '直接';
    const mStepsEn = mateInForBest ? `in ${Math.abs(mateInForBest)} moves` : 'immediately';
    whyBadZh = `你手握${mSteps}强制将杀的机会，走 ${playedSan} 错过了直接终结对局的杀招，把胜机放跑了。`;
    whyBadEn = `You had a forced checkmate ${mStepsEn}; playing ${playedSan} lets the opponent escape a decisive finish.`;
  } else if (blunderedIntoMate || refEndsInMate) {
    const mSteps = mateInForOpponent ? `${Math.abs(mateInForOpponent)} 步内` : '连续';
    const mStepsEn = mateInForOpponent ? `in ${Math.abs(mateInForOpponent)}` : 'forcing';
    whyBadZh = `${playedSan} 暴露了己方王城防线，直接走进对手的${mSteps}将杀网！`;
    whyBadEn = `${playedSan} leaves your king exposed and walks straight into a ${mStepsEn} checkmate net!`;
  } else if (abandoned) {
    const abZh = PIECE_NAME_ZH[abandoned.piece];
    const abEn = PIECE_NAME_EN[abandoned.piece];
    whyBadZh = `把${playedPieceZh}从 ${playedMv?.from} 移走后，你在 ${abandoned.square} 的${abZh}失去了关键保护（自断防守）！`;
    whyBadEn = `Moving your ${playedPieceEn} off ${playedMv?.from} abandons defense of your ${abEn} on ${abandoned.square}!`;
  } else if (vulnerable && vulnerable.undefended) {
    const vZh = PIECE_NAME_ZH[vulnerable.piece];
    const vEn = PIECE_NAME_EN[vulnerable.piece];
    whyBadZh = vulnerable.isMovedPiece
      ? `${playedSan} 直接把${vZh}送到了对手火力下且无人保护（白亏 ${vulnerable.value} 分）。`
      : `走完 ${playedSan} 后，你在 ${vulnerable.square} 的${vZh}依然无人保护且正被瞄准（价值 ${vulnerable.value} 分）。`;
    whyBadEn = vulnerable.isMovedPiece
      ? `${playedSan} puts your ${vEn} on an attacked square with zero defenders (-${vulnerable.value} material).`
      : `After ${playedSan}, your ${vEn} on ${vulnerable.square} is left completely undefended (-${vulnerable.value}).`;
  } else if (vulnerable && vulnerable.seeLoss > 0) {
    const vZh = PIECE_NAME_ZH[vulnerable.piece];
    const vEn = PIECE_NAME_EN[vulnerable.piece];
    whyBadZh =
      vulnerable.attackers > vulnerable.defenders
        ? `${playedSan} 后，对手在 ${vulnerable.square} 形成「${vulnerable.attackers} 攻 ${vulnerable.defenders} 守」的火力压制，你的${vZh}守不住（净亏约 ${vulnerable.seeLoss} 分）。`
        : `${playedSan} 会导致 ${vulnerable.square} 上发生亏子交换（对手能以小换大吃掉你的${vZh}，净亏约 ${vulnerable.seeLoss} 分）。`;
    whyBadEn =
      vulnerable.attackers > vulnerable.defenders
        ? `After ${playedSan}, the opponent outnumbers your defense on ${vulnerable.square} (${vulnerable.attackers} attackers vs ${vulnerable.defenders} defenders), winning your ${vEn} (~${vulnerable.seeLoss} pts).`
        : `${playedSan} allows an unfavorable exchange on ${vulnerable.square}, losing ~${vulnerable.seeLoss} points of material on your ${vEn}.`;
  } else if (refFirst?.forkTargets && refFirst.forkTargets.length >= 2) {
    const tNamesZh = refFirst.forkTargets.slice(0, 2).map((t) => `${t.sq} 的${PIECE_NAME_ZH[t.piece]}`).join('和');
    const tNamesEn = refFirst.forkTargets.slice(0, 2).map((t) => `${PIECE_NAME_EN[t.piece]} on ${t.sq}`).join(' and ');
    whyBadZh = `${playedSan} 留下了双子并列的战术破绽，让对手得以一手「捉双」同时攻击你的${tNamesZh}。`;
    whyBadEn = `${playedSan} allows a tactical fork attacking both your ${tNamesEn} at once.`;
  } else if (refFirst?.pinTarget) {
    const pt = refFirst.pinTarget;
    whyBadZh = `${playedSan} 给对手留出了直线/斜线通道，导致你 ${pt.pinnedSq} 的${PIECE_NAME_ZH[pt.pinnedPiece]}被死死牵制在${PIECE_NAME_ZH[pt.behindPiece]}前面。`;
    whyBadEn = `${playedSan} allows a damaging pin on your ${PIECE_NAME_EN[pt.pinnedPiece]} at ${pt.pinnedSq} against your ${PIECE_NAME_EN[pt.behindPiece]}.`;
  } else if (refFirst?.skewerTarget) {
    const sk = refFirst.skewerTarget;
    whyBadZh = `${playedSan} 让对手抓住了「串击」机会，逼退你 ${sk.frontSq} 的${PIECE_NAME_ZH[sk.frontPiece]}后顺手吃掉后方的${PIECE_NAME_ZH[sk.behindPiece]}。`;
    whyBadEn = `${playedSan} walks into a skewer against your ${PIECE_NAME_EN[sk.frontPiece]} on ${sk.frontSq}, exposing the ${PIECE_NAME_EN[sk.behindPiece]} behind it.`;
  } else if (refFirst?.discoveredTarget) {
    const dt = refFirst.discoveredTarget;
    whyBadZh = `${playedSan} 忽略了对手潜伏的「闪击」路线，对手移开前子即可露出${PIECE_NAME_ZH[dt.byPiece]}直接打击你 ${dt.sq} 的${PIECE_NAME_ZH[dt.piece]}。`;
    whyBadEn = `${playedSan} misses a hidden discovered attack where the opponent's ${PIECE_NAME_EN[dt.byPiece]} strikes your ${PIECE_NAME_EN[dt.piece]} on ${dt.sq}.`;
  } else if (removingDefenderDetected && refutationWonPiece) {
    whyBadZh = `${playedSan} 没有巩固关键防守点，对手可以通过「消除保护」先扫掉守子，再吃走你 ${refutationWonPiece.sq} 的${PIECE_NAME_ZH[refutationWonPiece.piece]}。`;
    whyBadEn = `${playedSan} leaves a key defender vulnerable to removal, letting the opponent win your ${PIECE_NAME_EN[refutationWonPiece.piece]} on ${refutationWonPiece.sq}.`;
  } else if (materialLostInRefutation >= 2) {
    whyBadZh = `${playedSan} 漏算了对手的强制战术反击，后续变化中你将净亏约 ${materialLostInRefutation} 分子力（胜率骤降 ${winLossPct.toFixed(0)}%）。`;
    whyBadEn = `${playedSan} overlooks a forcing tactical sequence that costs you ~${materialLostInRefutation} points of material (-${winLossPct.toFixed(0)}% win chance).`;
  } else if (bestMeta.captured || bestMeta.forkTargets.length >= 2 || bestMeta.isCheck) {
    whyBadZh = `${playedSan} 过于平淡，白白错过了本回合主动发难的战术战机（错失约 ${winLossPct.toFixed(0)}% 胜率）。`;
    whyBadEn = `${playedSan} is too quiet and misses an active tactical strike that was on the board (-${winLossPct.toFixed(0)}% win chance).`;
  } else {
    whyBadZh = isBeginner
      ? `${playedSan} 没有解决当前盘面的关键矛盾，把主动权让给了对手（胜率下降 ${winLossPct.toFixed(0)}%）。`
      : `${playedSan} 放缓了子力协调与先手争夺，让对手得以舒适反击并夺走局面主动权（胜率 -${winLossPct.toFixed(0)}%）。`;
    whyBadEn = isBeginner
      ? `${playedSan} misses the key point of the position and hands the initiative to your opponent (-${winLossPct.toFixed(0)}% win chance).`
      : `${playedSan} concedes tempo and coordination, allowing the opponent comfortable counterplay (-${winLossPct.toFixed(0)}% win chance).`;
  }

  // ---------------- Build "Opponent Plan & Tactic" (对手会用什么战术/目的何在) ----------------
  let opponentPlanZh = '';
  let opponentPlanEn = '';
  const refLineStr = refutationPvSan.length > 0 ? refutationPvSan.slice(0, 4).join(' → ') : '';

  if (refFirst && refutationFirstSan) {
    if (refFirst.isBackRankMate) {
      opponentPlanZh = `对手立刻走 ${refutationFirstSan} 发动「底线杀」直接将死！`;
      opponentPlanEn = `The opponent plays ${refutationFirstSan} for an instant back-rank checkmate!`;
    } else if (blunderedIntoMate || refEndsInMate || refFirst.isCheckmate) {
      opponentPlanZh = `对手将以 ${refutationFirstSan} 为起点发动强制攻杀，目的是直接将死你的王（反击线：${refLineStr}）。`;
      opponentPlanEn = `The opponent launches a forced mating attack starting with ${refutationFirstSan} (line: ${refLineStr}).`;
    } else if (refFirst.forkTargets.length >= 2) {
      const tZh = refFirst.forkTargets.slice(0, 2).map((t) => `${t.sq}${PIECE_NAME_ZH[t.piece]}`).join('与');
      const tEn = refFirst.forkTargets.slice(0, 2).map((t) => `${PIECE_NAME_EN[t.piece]} on ${t.sq}`).join(' & ');
      opponentPlanZh = `对手会立刻用 ${refutationFirstSan} 发动「捉双」战术，同时瞄准你的 ${tZh}，逼你顾此失彼（后续：${refLineStr}）。`;
      opponentPlanEn = `The opponent strikes with ${refutationFirstSan}, forking your ${tEn} so you cannot save both (${refLineStr}).`;
    } else if (refFirst.pinTarget) {
      const pt = refFirst.pinTarget;
      opponentPlanZh = `对手会走 ${refutationFirstSan}「牵制」你 ${pt.pinnedSq} 的${PIECE_NAME_ZH[pt.pinnedPiece]}（背后是${PIECE_NAME_ZH[pt.behindPiece]}），再叠加火力强吃（后续：${refLineStr}）。`;
      opponentPlanEn = `The opponent plays ${refutationFirstSan} to pin your ${PIECE_NAME_EN[pt.pinnedPiece]} on ${pt.pinnedSq} to your ${PIECE_NAME_EN[pt.behindPiece]} (${refLineStr}).`;
    } else if (refFirst.skewerTarget) {
      const sk = refFirst.skewerTarget;
      opponentPlanZh = `对手会用 ${refutationFirstSan}「串击」你的${PIECE_NAME_ZH[sk.frontPiece]}，逼你让开后再吃掉后面的${PIECE_NAME_ZH[sk.behindPiece]}（后续：${refLineStr}）。`;
      opponentPlanEn = `The opponent plays ${refutationFirstSan} to skewer your ${PIECE_NAME_EN[sk.frontPiece]} and win the ${PIECE_NAME_EN[sk.behindPiece]} behind it (${refLineStr}).`;
    } else if (refFirst.discoveredTarget) {
      const dt = refFirst.discoveredTarget;
      opponentPlanZh = `对手会走 ${refutationFirstSan} 发动「闪击」，露出后方${PIECE_NAME_ZH[dt.byPiece]}直接打击你 ${dt.sq} 的${PIECE_NAME_ZH[dt.piece]}（后续：${refLineStr}）。`;
      opponentPlanEn = `The opponent unleashes a discovered attack with ${refutationFirstSan}, revealing their ${PIECE_NAME_EN[dt.byPiece]} on your ${PIECE_NAME_EN[dt.piece]} at ${dt.sq} (${refLineStr}).`;
    } else if (removingDefenderDetected && refutationWonPiece) {
      opponentPlanZh = `对手的计划是先走 ${refutationFirstSan}「消除保护」，紧接着强吃你 ${refutationWonPiece.sq} 的${PIECE_NAME_ZH[refutationWonPiece.piece]}（后续：${refLineStr}）。`;
      opponentPlanEn = `The opponent's plan is ${refutationFirstSan} to remove your defender, then win your ${PIECE_NAME_EN[refutationWonPiece.piece]} on ${refutationWonPiece.sq} (${refLineStr}).`;
    } else if (refFirst.captured) {
      const capZh = PIECE_NAME_ZH[refFirst.captured];
      const capEn = PIECE_NAME_EN[refFirst.captured];
      const matNoteZh = materialLostInRefutation >= 2 ? `，整套交换后对手净赚约 ${materialLostInRefutation} 分` : '';
      const matNoteEn = materialLostInRefutation >= 2 ? `, netting ~${materialLostInRefutation} points of material` : '';
      opponentPlanZh = `对手立刻走 ${refutationFirstSan} 吃掉你的${capZh}${matNoteZh}（反击线：${refLineStr}）。`;
      opponentPlanEn = `The opponent immediately answers ${refutationFirstSan}, capturing your ${capEn}${matNoteEn} (${refLineStr}).`;
    } else if (refFirst.isCheck) {
      opponentPlanZh = `对手会抢先手走 ${refutationFirstSan} 将军打乱你的阵型，借机夺取攻势或得子（反击线：${refLineStr}）。`;
      opponentPlanEn = `The opponent seizes the initiative with check ${refutationFirstSan} to disrupt your coordination (${refLineStr}).`;
    } else {
      opponentPlanZh = `对手最强反击是 ${refutationFirstSan}，目的是抢占关键格并放大你的局面弱点（后续：${refLineStr}）。`;
      opponentPlanEn = `The opponent's strongest reply is ${refutationFirstSan}, seizing key squares and pressing the advantage (${refLineStr}).`;
    }
  } else {
    opponentPlanZh = `走完 ${playedSan} 后，对手将借机夺回主动权并展开反击。`;
    opponentPlanEn = `After ${playedSan}, the opponent takes over the initiative and improves their pieces freely.`;
  }

  // ---------------- Build "Why Best" (为什么推荐正着更好) ----------------
  let whyBestZh = '';
  let whyBestEn = '';
  const bestLineStr = bestPvSan.length > 1 ? bestPvSan.slice(0, 4).join(' → ') : bestSan;

  if (missedForcedMate || bestMeta.isCheckmate) {
    whyBestZh = `改走 ${bestSan} 可直接发动强制将杀，对手无解（主线：${bestLineStr}）。`;
    whyBestEn = `${bestSan} forces checkmate with no defense (line: ${bestLineStr}).`;
  } else if (bestMeta.forkTargets.length >= 2) {
    const tZh = bestMeta.forkTargets.slice(0, 2).map((t) => `${t.sq}${PIECE_NAME_ZH[t.piece]}`).join('和');
    const tEn = bestMeta.forkTargets.slice(0, 2).map((t) => `${PIECE_NAME_EN[t.piece]} on ${t.sq}`).join(' & ');
    whyBestZh = `推荐 ${bestSan}：直接发动「捉双」同时攻击对方 ${tZh}，强迫对手丢子（主线：${bestLineStr}）。`;
    whyBestEn = `Play ${bestSan} to fork the opponent's ${tEn}, winning material by force (${bestLineStr}).`;
  } else if (bestMeta.pinTarget) {
    const pt = bestMeta.pinTarget;
    whyBestZh = `推荐 ${bestSan}：立刻「牵制」对方 ${pt.pinnedSq} 的${PIECE_NAME_ZH[pt.pinnedPiece]}（背后是${PIECE_NAME_ZH[pt.behindPiece]}），牢牢锁死对手反击（主线：${bestLineStr}）。`;
    whyBestEn = `Play ${bestSan} to pin their ${PIECE_NAME_EN[pt.pinnedPiece]} on ${pt.pinnedSq} against their ${PIECE_NAME_EN[pt.behindPiece]} (${bestLineStr}).`;
  } else if (bestMeta.discoveredTarget) {
    const dt = bestMeta.discoveredTarget;
    whyBestZh = `推荐 ${bestSan}：借「闪击」露出${PIECE_NAME_ZH[dt.byPiece]}威胁对方 ${dt.sq} 的${PIECE_NAME_ZH[dt.piece]}，一举抢占大优（主线：${bestLineStr}）。`;
    whyBestEn = `Play ${bestSan} for a discovered attack revealing your ${PIECE_NAME_EN[dt.byPiece]} on their ${PIECE_NAME_EN[dt.piece]} at ${dt.sq} (${bestLineStr}).`;
  } else if (bestMeta.captured) {
    const capZh = PIECE_NAME_ZH[bestMeta.captured];
    const capEn = PIECE_NAME_EN[bestMeta.captured];
    whyBestZh = `推荐 ${bestSan}：果断吃掉对方${capZh}${bestMeta.isCheck ? '并带先手将军' : ''}，先发制人拿到实惠（主线：${bestLineStr}）。`;
    whyBestEn = `Play ${bestSan} to win their ${capEn}${bestMeta.isCheck ? ' with check' : ''} and seize the initiative (${bestLineStr}).`;
  } else if (bestMv && (bestMv.flags.includes('k') || bestMv.flags.includes('q'))) {
    whyBestZh = `推荐 ${bestSan}：先把王转移到安全区并连通双车，彻底化解对手的中路攻势（主线：${bestLineStr}）。`;
    whyBestEn = `Castle (${bestSan}) first to shelter your king and connect rooks before launching attacks (${bestLineStr}).`;
  } else if (bestMeta.isCheck) {
    whyBestZh = `推荐 ${bestSan}：用先手将军打断对手计划，顺势化解威胁并掌握主动（主线：${bestLineStr}）。`;
    whyBestEn = `Play ${bestSan} with check to disrupt the opponent's plan and keep the initiative (${bestLineStr}).`;
  } else if (vulnerable || abandoned || blunderedIntoMate || refEndsInMate) {
    whyBestZh = `推荐 ${bestSan}：提前化解对手 ${refutationFirstSan || '反击'} 的威胁，保住关键子力与阵型稳定（主线：${bestLineStr}）。`;
    whyBestEn = `Play ${bestSan} to neutralize the threat of ${refutationFirstSan || 'the counterplay'} and keep your structure solid (${bestLineStr}).`;
  } else if (bestMv && CENTER_SQUARES.has(bestMv.to)) {
    whyBestZh = `推荐 ${bestSan}：主动争夺核心中心格 ${bestMv.to}，压缩对手子力空间（主线：${bestLineStr}）。`;
    whyBestEn = `Play ${bestSan} to contest the central square ${bestMv.to} and restrict opponent counterplay (${bestLineStr}).`;
  } else {
    whyBestZh = `推荐 ${bestSan}：改善${bestPieceZh}的位置与全局子力协调，比 ${playedSan} 多保住约 ${winLossPct.toFixed(1)}% 胜率（主线：${bestLineStr}）。`;
    whyBestEn = `Play ${bestSan} to improve your ${bestPieceEn}'s activity and preserve ~${winLossPct.toFixed(1)}% more win chance (${bestLineStr}).`;
  }

  // ---------------- Build Stage 1 (Non-spoiler Socratic Nudge) ----------------
  let stage1HintZh = '';
  let stage1HintEn = '';
  if (missedForcedMate) {
    stage1HintZh = `先停一下！你有直接将杀对手的机会。先别急着走 ${playedSan}，仔细看看 ${bestFromSq} 上的${bestPieceZh}。`;
    stage1HintEn = `Hold on! You have a forced checkmate available. Pause before ${playedSan} and inspect your ${bestPieceEn} on ${bestFromSq}.`;
  } else if (blunderedIntoMate || refEndsInMate) {
    stage1HintZh = `高危警报！${playedSan} 会让对手找到强制杀王路线。先排查王城隐患，留意 ${bestFromSq} 上的${bestPieceZh}能否救驾。`;
    stage1HintEn = `Danger! ${playedSan} walks into a forced checkmate. Check your king safety first and look at your ${bestPieceEn} on ${bestFromSq}.`;
  } else if (abandoned) {
    const abZh = PIECE_NAME_ZH[abandoned.piece];
    const abEn = PIECE_NAME_EN[abandoned.piece];
    stage1HintZh = `注意「自断防守」！把${playedPieceZh}移开后，${abandoned.square} 的${abZh}没人护着了。试试先看 ${bestFromSq} 上的${bestPieceZh}。`;
    stage1HintEn = `Watch out — moving that ${playedPieceEn} abandons your ${abEn} on ${abandoned.square}! Look at your ${bestPieceEn} on ${bestFromSq} instead.`;
  } else if (vulnerable) {
    const vZh = PIECE_NAME_ZH[vulnerable.piece];
    const vEn = PIECE_NAME_EN[vulnerable.piece];
    stage1HintZh = vulnerable.undefended
      ? `小心丢子！${playedSan} 后，${vulnerable.square} 的${vZh}处于无保护受攻状态。先化解危险，重点看 ${bestFromSq} 上的${bestPieceZh}。`
      : `小心亏子！${playedSan} 后对手在 ${vulnerable.square} 火力占优，你的${vZh}守不住。再看看 ${bestFromSq} 上的${bestPieceZh}。`;
    stage1HintEn = vulnerable.undefended
      ? `Careful! After ${playedSan}, your ${vEn} on ${vulnerable.square} is left undefended. Check your ${bestPieceEn} on ${bestFromSq}.`
      : `Careful! After ${playedSan}, your ${vEn} on ${vulnerable.square} is outnumbered in an exchange. Re-examine your ${bestPieceEn} on ${bestFromSq}.`;
  } else if (refFirst?.forkTargets && refFirst.forkTargets.length >= 2) {
    stage1HintZh = `小心对手的「捉双」战术！走完 ${playedSan} 对手会同时攻击你两个目标。想想用 ${bestFromSq} 上的${bestPieceZh}怎么提前化解。`;
    stage1HintEn = `Watch out for an opponent fork after ${playedSan}! See how your ${bestPieceEn} on ${bestFromSq} prevents it.`;
  } else if (refFirst?.pinTarget || refFirst?.skewerTarget) {
    const labelZh = refFirst.pinTarget ? '牵制' : '串击';
    const labelEn = refFirst.pinTarget ? 'pin' : 'skewer';
    stage1HintZh = `留意直线/斜线隐患！${playedSan} 会让对手发动「${labelZh}」战术。先观察 ${bestFromSq} 上的${bestPieceZh}。`;
    stage1HintEn = `Watch the lines! ${playedSan} allows a strong ${labelEn}. Look at your ${bestPieceEn} on ${bestFromSq}.`;
  } else if (refFirst?.discoveredTarget) {
    stage1HintZh = `当心对手暗藏的「闪击」战术！走 ${playedSan} 前先检查对方潜伏的远射棋子，看看 ${bestFromSq} 上的${bestPieceZh}。`;
    stage1HintEn = `Watch for a hidden discovered attack! Before playing ${playedSan}, check your ${bestPieceEn} on ${bestFromSq}.`;
  } else if (bestMeta.forkTargets.length >= 2 || bestMeta.pinTarget || bestMeta.captured) {
    stage1HintZh = `棋盘上有更锋利的战术先手被你错过了！先别走 ${playedSan}，观察 ${bestFromSq} 上的${bestPieceZh}能否主动发难。`;
    stage1HintEn = `You have a sharper tactical strike available! Pause before ${playedSan} and look at your ${bestPieceEn} on ${bestFromSq}.`;
  } else {
    stage1HintZh = `${playedSan} 有些被动（预计少约 ${winLossPct.toFixed(0)}% 胜率）。想想对手接下来想干什么，再看看 ${bestFromSq} 上的${bestPieceZh}。`;
    stage1HintEn = `${playedSan} cedes initiative (~${winLossPct.toFixed(0)}% win chance). Ask what the opponent wants next and inspect your ${bestPieceEn} on ${bestFromSq}.`;
  }

  const motifList = Array.from(motifs).slice(0, 3);
  const motifLabelsZh = motifList.map((m) => MOTIF_LABELS[m].zh);
  const motifLabelsEn = motifList.map((m) => MOTIF_LABELS[m].en);

  const stage2SummaryZh = `${whyBadZh} ${opponentPlanZh} ${whyBestZh}`;
  const stage2SummaryEn = `${whyBadEn} ${opponentPlanEn} ${whyBestEn}`;

  void bestCp;
  void playedCp;

  return {
    moverColor,
    playedUci,
    playedSan,
    bestUci,
    bestSan,
    bestFromSq,
    bestToSq,
    refutationFirstUci,
    refutationFirstSan,
    refutationPvUci: cleanRefPv,
    refutationPvSan,
    bestPvUci: cleanBestPv,
    bestPvSan,
    dangerSquare,
    motifs: motifList,
    motifLabelsZh,
    motifLabelsEn,
    materialLostInRefutation,
    abandonedSquare: abandoned?.square ?? null,
    abandonedPiece: abandoned?.piece ?? null,
    whyBadZh,
    whyBadEn,
    opponentPlanZh,
    opponentPlanEn,
    whyBestZh,
    whyBestEn,
    stage1HintZh,
    stage1HintEn,
    stage2SummaryZh,
    stage2SummaryEn,
  };
}

/**
 * P1: Opponent Threat Radar
 * Interprets the opponent's last move using both direct board inspection and a
 * Stockfish Null-Move probe ("if opponent got a second turn in a row, what would they do?").
 */
export function analyzeOpponentLastMoveThreat(params: {
  fenBeforeOpp: string;
  oppMoveUci: string;
  fenAfterOpp: string;
  nullMoveBestUci?: string | null;
  nullMovePv?: string[];
  nullMoveCp?: number;
  nullMoveIsMate?: boolean;
  nullMoveMateIn?: number;
}): OpponentThreatAnalysis {
  const {
    fenBeforeOpp,
    oppMoveUci,
    fenAfterOpp,
    nullMoveBestUci = null,
    nullMovePv = [],
    nullMoveIsMate = false,
    nullMoveMateIn,
  } = params;

  const oppMeta = detectSingleMoveMotifs(fenBeforeOpp, oppMoveUci);
  const oppSan = oppMeta.san;

  const empty: OpponentThreatAnalysis = {
    hasThreat: false,
    severity: 'low',
    oppMoveUci,
    oppMoveSan: oppSan,
    threatUci: null,
    threatSan: null,
    targetSquare: null,
    motifs: [],
    motifLabelsZh: [],
    motifLabelsEn: [],
    headlineZh: '',
    headlineEn: '',
    detailZh: '',
    detailEn: '',
  };

  try {
    const afterOpp = new Chess(fenAfterOpp);
    const playerColor = afterOpp.turn();
    const oppColor: Color = playerColor === 'w' ? 'b' : 'w';

    // Flip turn in fenAfterOpp so we can inspect what nullMoveBestUci actually does!
    const parts = fenAfterOpp.split(' ');
    let nullMeta: ReturnType<typeof detectSingleMoveMotifs> | null = null;
    if (nullMoveBestUci && parts.length >= 4 && !afterOpp.inCheck()) {
      const nullFen = `${parts[0]} ${oppColor} ${parts[2]} - ${parts[4] || '0'} ${parts[5] || '1'}`;
      nullMeta = detectSingleMoveMotifs(nullFen, nullMoveBestUci);
    }

    const motifs = new Set<TacticalMotifId>();
    let severity: 'low' | 'medium' | 'high' = 'low';
    let targetSquare: string | null = null;
    let headlineZh = '';
    let headlineEn = '';
    let detailZh = '';
    let detailEn = '';

    // 1. Direct check or mate threat from Null-Move probe
    if (nullMoveIsMate && typeof nullMoveMateIn === 'number' && nullMoveMateIn > 0 && nullMoveMateIn <= 3) {
      motifs.add('forced_mate');
      severity = 'high';
      targetSquare = findKingSquare(afterOpp, playerColor);
      const tSan = nullMeta?.san || nullMoveBestUci || '';
      headlineZh = `对手 ${oppSan} 构成直接杀王威胁！`;
      headlineEn = `Mate threat after ${oppSan}!`;
      detailZh = `如果不加防守，对手下一步将走 ${tSan} 发动 ${nullMoveMateIn} 步内强制将杀，务必优先护王。`;
      detailEn = `If ignored, the opponent threatens ${tSan} leading to forced mate in ${nullMoveMateIn}. Defend your king first!`;
    }
    // 2. Direct pin / fork / skewer already set up by opponent's move
    else if (oppMeta.forkTargets.length >= 2) {
      motifs.add('fork');
      severity = 'high';
      targetSquare = oppMeta.forkTargets[0].sq;
      const tZh = oppMeta.forkTargets.slice(0, 2).map((t) => `${t.sq} 的${PIECE_NAME_ZH[t.piece]}`).join('和');
      const tEn = oppMeta.forkTargets.slice(0, 2).map((t) => `${PIECE_NAME_EN[t.piece]} on ${t.sq}`).join(' & ');
      headlineZh = `对手 ${oppSan} 正在对你发动「捉双」`;
      headlineEn = `${oppSan} forks two of your pieces!`;
      detailZh = `对方同时瞄准了你的${tZh}，需要立刻寻找先手反击、将军救子或保住价值更高的棋子。`;
      detailEn = `The opponent attacks both your ${tEn}. Look for a counter-check, defense, or save the higher-value piece.`;
    } else if (oppMeta.pinTarget) {
      motifs.add('pin');
      severity = 'medium';
      targetSquare = oppMeta.pinTarget.pinnedSq;
      const pt = oppMeta.pinTarget;
      headlineZh = `对手 ${oppSan} 牵制了你的 ${pt.pinnedSq} ${PIECE_NAME_ZH[pt.pinnedPiece]}`;
      headlineEn = `${oppSan} pins your ${PIECE_NAME_EN[pt.pinnedPiece]} on ${pt.pinnedSq}`;
      detailZh = `你的${PIECE_NAME_ZH[pt.pinnedPiece]}被钉在${PIECE_NAME_ZH[pt.behindPiece]}前面无法自由移动，对手接下来可能会继续加压进攻 ${pt.pinnedSq}。`;
      detailEn = `Your ${PIECE_NAME_EN[pt.pinnedPiece]} is pinned to your ${PIECE_NAME_EN[pt.behindPiece]}; expect pressure piling onto ${pt.pinnedSq}.`;
    } else if (oppMeta.skewerTarget) {
      motifs.add('skewer');
      severity = 'high';
      targetSquare = oppMeta.skewerTarget.frontSq;
      const sk = oppMeta.skewerTarget;
      headlineZh = `对手 ${oppSan} 构成「串击」威胁`;
      headlineEn = `${oppSan} skewers your ${PIECE_NAME_EN[sk.frontPiece]}`;
      detailZh = `对手瞄准你 ${sk.frontSq} 的${PIECE_NAME_ZH[sk.frontPiece]}，并盯着后方 ${sk.behindSq} 的${PIECE_NAME_ZH[sk.behindPiece]}。`;
      detailEn = `Your ${PIECE_NAME_EN[sk.frontPiece]} on ${sk.frontSq} is skewered in front of your ${PIECE_NAME_EN[sk.behindPiece]} on ${sk.behindSq}.`;
    }
    // 3. Null-Move probe reveals a concrete capture or tactical threat on next move
    else if (nullMeta && (nullMeta.forkTargets.length >= 2 || nullMeta.isCheckmate || nullMeta.captured)) {
      if (nullMeta.isCheckmate) {
        motifs.add('forced_mate');
        severity = 'high';
        targetSquare = findKingSquare(afterOpp, playerColor);
        headlineZh = `警报：对手 ${oppSan} 瞄准一步将杀`;
        headlineEn = `Alert: ${oppSan} threatens checkmate in 1`;
        detailZh = `对手企图下一步走 ${nullMeta.san} 直接将死！请立刻封堵或防守该线路。`;
        detailEn = `The opponent plans ${nullMeta.san}# on the next turn. Block or defend immediately!`;
      } else if (nullMeta.forkTargets.length >= 2) {
        motifs.add('fork');
        severity = 'high';
        targetSquare = nullMeta.toSq;
        const tZh = nullMeta.forkTargets.slice(0, 2).map((t) => `${t.sq}${PIECE_NAME_ZH[t.piece]}`).join('与');
        const tEn = nullMeta.forkTargets.slice(0, 2).map((t) => `${PIECE_NAME_EN[t.piece]} on ${t.sq}`).join(' & ');
        headlineZh = `对手 ${oppSan} 准备下一步「捉双」`;
        headlineEn = `${oppSan} sets up a fork threat`;
        detailZh = `对手的意图是下一步走 ${nullMeta.san} 同时攻击你的 ${tZh}，建议提前防范 ${nullMeta.toSq} 格。`;
        detailEn = `Their idea is ${nullMeta.san}, forking your ${tEn}. Control ${nullMeta.toSq} or move a target.`;
      } else if (nullMeta.captured && nullMeta.toSq) {
        // Only warn if the capture actually wins material (or threatens undefended piece)
        const targetCell = afterOpp.get(nullMeta.toSq);
        if (targetCell && targetCell.color === playerColor) {
          const att = getAttackersOnSquare(afterOpp, nullMeta.toSq, oppColor);
          const def = getAttackersOnSquare(afterOpp, nullMeta.toSq, playerColor);
          const targetVal = PIECE_VALUE[targetCell.type];
          const attackerVal = nullMeta.movedPiece ? PIECE_VALUE[nullMeta.movedPiece] : 3;
          const isRealThreat =
            def.length === 0 ||
            targetVal > attackerVal ||
            att.length > def.length;
          if (isRealThreat && targetVal >= 1) {
            motifs.add(def.length === 0 ? 'hanging' : 'bad_trade');
            severity = targetVal >= 3 ? 'high' : 'medium';
            targetSquare = nullMeta.toSq;
            const tZh = PIECE_NAME_ZH[targetCell.type];
            const tEn = PIECE_NAME_EN[targetCell.type];
            headlineZh = `对手 ${oppSan} 威胁吃掉你 ${nullMeta.toSq} 的${tZh}`;
            headlineEn = `${oppSan} threatens your ${tEn} on ${nullMeta.toSq}`;
            detailZh =
              def.length === 0
                ? `你的 ${nullMeta.toSq} ${tZh} 目前无人保护，对手企图下一步走 ${nullMeta.san} 白吃！`
                : `对手计划下一步走 ${nullMeta.san} 强吃你的 ${nullMeta.toSq} ${tZh}（对方火力占优或以小换大）。`;
            detailEn =
              def.length === 0
                ? `Your ${tEn} on ${nullMeta.toSq} is undefended — they threaten ${nullMeta.san} next.`
                : `They threaten ${nullMeta.san} to win material on your ${tEn} at ${nullMeta.toSq}.`;
          }
        }
      }
    }

    if (!headlineZh) {
      return empty;
    }

    const motifList = Array.from(motifs).slice(0, 2);
    void nullMovePv;
    return {
      hasThreat: true,
      severity,
      oppMoveUci,
      oppMoveSan: oppSan,
      threatUci: nullMoveBestUci || oppMoveUci,
      threatSan: nullMeta?.san || oppSan,
      targetSquare,
      motifs: motifList,
      motifLabelsZh: motifList.map((m) => MOTIF_LABELS[m].zh),
      motifLabelsEn: motifList.map((m) => MOTIF_LABELS[m].en),
      headlineZh,
      headlineEn,
      detailZh,
      detailEn,
    };
  } catch {
    return empty;
  }
}
