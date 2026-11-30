// Pure Chess Game Replay Timeline Builder
// Reconstructs exact 8x8 board snapshots, valid FEN strings, check state, and
// captured material for every ply (0..N) from a saved MatchRecord.
import { uciToCoords } from './stockfishAgent.ts';
import type { MatchRecord } from '../data/matchRecords';

export type ReplayPieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type ReplayColor = 'w' | 'b';

export interface ReplayCell {
  type: ReplayPieceType;
  color: ReplayColor;
}

export interface ReplayMoveCoords {
  fromR: number;
  fromC: number;
  toR: number;
  toC: number;
  promo?: string;
}

export interface ReplayFrame {
  ply: number; // 0 = starting position, 1..N = after uciMoves[ply - 1]
  moveNumber: number; // fullmove number of the move that led to this frame (or starting fullmove for ply 0)
  sideMoved: ReplayColor | null;
  turn: ReplayColor;
  uci: string | null;
  displayMove: string | null;
  lastMove: ReplayMoveCoords | null;
  board: (ReplayCell | null)[][];
  fen: string;
  fenBeforeMove: string | null;
  checkedKing: { r: number; c: number } | null;
  capturedByWhite: ReplayPieceType[];
  capturedByBlack: ReplayPieceType[];
  materialDiffWhite: number; // positive = White ahead
}

const DEFAULT_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const FILES = 'abcdefgh';

const PIECE_VALUE: Record<ReplayPieceType, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const CAPTURE_SORT_ORDER: Record<ReplayPieceType, number> = {
  q: 0,
  r: 1,
  b: 2,
  n: 3,
  p: 4,
  k: 5,
};

interface InternalSim {
  board: (ReplayCell | null)[][];
  turn: ReplayColor;
  castling: string;
  epSquare: string;
  halfMove: number;
  fullMove: number;
}

function cloneBoard(board: (ReplayCell | null)[][]): (ReplayCell | null)[][] {
  return board.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
}

function parseFen(fen: string): InternalSim {
  const parts = (fen || DEFAULT_START_FEN).trim().split(/\s+/);
  const rows = (parts[0] || '').split('/');
  const board: (ReplayCell | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));

  for (let r = 0; r < 8 && r < rows.length; r++) {
    let c = 0;
    for (const ch of rows[r]) {
      if (ch >= '1' && ch <= '8') {
        c += parseInt(ch, 10);
      } else if (c < 8) {
        const lower = ch.toLowerCase();
        if (
          lower === 'p' ||
          lower === 'n' ||
          lower === 'b' ||
          lower === 'r' ||
          lower === 'q' ||
          lower === 'k'
        ) {
          board[r][c] = {
            type: lower,
            color: ch === ch.toUpperCase() ? 'w' : 'b',
          };
          c++;
        }
      }
    }
  }

  return {
    board,
    turn: parts[1] === 'b' ? 'b' : 'w',
    castling: parts[2] || '-',
    epSquare: parts[3] && parts[3] !== '-' ? parts[3] : '-',
    halfMove: Math.max(0, parseInt(parts[4] || '0', 10) || 0),
    fullMove: Math.max(1, parseInt(parts[5] || '1', 10) || 1),
  };
}

function serializeFen(sim: InternalSim): string {
  const rows: string[] = [];
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    let s = '';
    for (let c = 0; c < 8; c++) {
      const cell = sim.board[r][c];
      if (!cell) {
        empty++;
      } else {
        if (empty > 0) {
          s += String(empty);
          empty = 0;
        }
        s += cell.color === 'w' ? cell.type.toUpperCase() : cell.type;
      }
    }
    if (empty > 0) s += String(empty);
    rows.push(s);
  }
  return `${rows.join('/')} ${sim.turn} ${sim.castling || '-'} ${sim.epSquare || '-'} ${sim.halfMove} ${sim.fullMove}`;
}

export function isSquareAttacked(
  board: (ReplayCell | null)[][],
  targetR: number,
  targetC: number,
  byColor: ReplayColor
): boolean {
  // Pawn attacks
  const pawnDir = byColor === 'w' ? 1 : -1; // pawns of byColor sitting on targetR + pawnDir attack targetR
  const pr = targetR + pawnDir;
  if (pr >= 0 && pr < 8) {
    for (const dc of [-1, 1]) {
      const pc = targetC + dc;
      if (pc >= 0 && pc < 8) {
        const cell = board[pr][pc];
        if (cell && cell.color === byColor && cell.type === 'p') return true;
      }
    }
  }

  // Knight attacks
  const knightOffsets = [
    [-2, -1],
    [-2, 1],
    [-1, -2],
    [-1, 2],
    [1, -2],
    [1, 2],
    [2, -1],
    [2, 1],
  ];
  for (const [dr, dc] of knightOffsets) {
    const nr = targetR + dr;
    const nc = targetC + dc;
    if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
      const cell = board[nr][nc];
      if (cell && cell.color === byColor && cell.type === 'n') return true;
    }
  }

  // King attacks
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = targetR + dr;
      const nc = targetC + dc;
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const cell = board[nr][nc];
        if (cell && cell.color === byColor && cell.type === 'k') return true;
      }
    }
  }

  // Orthogonal rays (rook / queen)
  const orthoDirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];
  for (const [dr, dc] of orthoDirs) {
    let nr = targetR + dr;
    let nc = targetC + dc;
    while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
      const cell = board[nr][nc];
      if (cell) {
        if (cell.color === byColor && (cell.type === 'r' || cell.type === 'q')) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  // Diagonal rays (bishop / queen)
  const diagDirs = [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ];
  for (const [dr, dc] of diagDirs) {
    let nr = targetR + dr;
    let nc = targetC + dc;
    while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
      const cell = board[nr][nc];
      if (cell) {
        if (cell.color === byColor && (cell.type === 'b' || cell.type === 'q')) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  return false;
}

function findCheckedKing(
  board: (ReplayCell | null)[][],
  sideToCheck: ReplayColor
): { r: number; c: number } | null {
  const enemy: ReplayColor = sideToCheck === 'w' ? 'b' : 'w';
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const cell = board[r][c];
      if (cell && cell.color === sideToCheck && cell.type === 'k') {
        if (isSquareAttacked(board, r, c, enemy)) {
          return { r, c };
        }
        return null;
      }
    }
  }
  return null;
}

function computeMaterialDiffWhite(board: (ReplayCell | null)[][]): number {
  let diff = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const cell = board[r][c];
      if (!cell) continue;
      const val = PIECE_VALUE[cell.type] || 0;
      diff += cell.color === 'w' ? val : -val;
    }
  }
  return diff;
}

function sortCaptures(list: ReplayPieceType[]): ReplayPieceType[] {
  return [...list].sort((a, b) => CAPTURE_SORT_ORDER[a] - CAPTURE_SORT_ORDER[b]);
}

function formatReadableUciFallback(uci: string): string {
  if (!uci || uci.length < 4) return uci;
  const promo = uci.length >= 5 ? `=${uci[4].toUpperCase()}` : '';
  return `${uci.slice(0, 2)}→${uci.slice(2, 4)}${promo}`;
}

export function buildReplayTimeline(match: MatchRecord): ReplayFrame[] {
  const startFen = (match.startFen || DEFAULT_START_FEN).trim();
  const sim = parseFen(startFen);

  const capturedByWhite: ReplayPieceType[] = [];
  const capturedByBlack: ReplayPieceType[] = [];

  const frames: ReplayFrame[] = [
    {
      ply: 0,
      moveNumber: sim.fullMove,
      sideMoved: null,
      turn: sim.turn,
      uci: null,
      displayMove: null,
      lastMove: null,
      board: cloneBoard(sim.board),
      fen: serializeFen(sim),
      fenBeforeMove: null,
      checkedKing: findCheckedKing(sim.board, sim.turn),
      capturedByWhite: [],
      capturedByBlack: [],
      materialDiffWhite: computeMaterialDiffWhite(sim.board),
    },
  ];

  const moves = match.uciMoves || [];
  for (let i = 0; i < moves.length; i++) {
    const uci = moves[i];
    const fenBeforeMove = serializeFen(sim);
    const moveNumber = sim.fullMove;
    const sideMoved = sim.turn;
    const coords = uciToCoords(uci);

    if (coords) {
      const { fromR, fromC, toR, toC, promo } = coords;
      const piece = sim.board[fromR]?.[fromC] || null;

      if (piece) {
        let captured: ReplayCell | null = sim.board[toR]?.[toC] || null;
        const isCastle = piece.type === 'k' && fromR === toR && Math.abs(toC - fromC) === 2;
        const isEnPassant =
          piece.type === 'p' && fromC !== toC && !captured && sim.board[fromR]?.[toC]?.type === 'p';
        const isPromotion = piece.type === 'p' && (toR === 0 || toR === 7);

        if (isEnPassant) {
          captured = sim.board[fromR][toC];
          sim.board[fromR][toC] = null;
        }

        if (captured) {
          if (piece.color === 'w') {
            capturedByWhite.push(captured.type);
          } else {
            capturedByBlack.push(captured.type);
          }
        }

        if (isCastle) {
          const rFrom = toC > fromC ? 7 : 0;
          const rTo = toC > fromC ? 5 : 3;
          sim.board[fromR][rTo] = sim.board[fromR][rFrom];
          sim.board[fromR][rFrom] = null;
        }

        sim.board[fromR][fromC] = null;
        if (isPromotion) {
          const promoType: ReplayPieceType =
            promo === 'r' || promo === 'b' || promo === 'n' || promo === 'q' ? promo : 'q';
          sim.board[toR][toC] = { type: promoType, color: piece.color };
        } else {
          sim.board[toR][toC] = piece;
        }

        // Update castling flags
        let cast = sim.castling;
        if (piece.type === 'k') {
          cast = piece.color === 'w' ? cast.replace(/[KQ]/g, '') : cast.replace(/[kq]/g, '');
        }
        if (fromR === 7 && fromC === 7) cast = cast.replace('K', '');
        if (fromR === 7 && fromC === 0) cast = cast.replace('Q', '');
        if (fromR === 0 && fromC === 7) cast = cast.replace('k', '');
        if (fromR === 0 && fromC === 0) cast = cast.replace('q', '');
        if (toR === 7 && toC === 7) cast = cast.replace('K', '');
        if (toR === 7 && toC === 0) cast = cast.replace('Q', '');
        if (toR === 0 && toC === 7) cast = cast.replace('k', '');
        if (toR === 0 && toC === 0) cast = cast.replace('q', '');
        sim.castling = cast || '-';

        // Update en passant square
        if (piece.type === 'p' && Math.abs(toR - fromR) === 2) {
          const epR = (fromR + toR) / 2;
          sim.epSquare = `${FILES[fromC]}${8 - epR}`;
        } else {
          sim.epSquare = '-';
        }

        // Halfmove clock
        if (piece.type === 'p' || captured) {
          sim.halfMove = 0;
        } else {
          sim.halfMove++;
        }

        if (sim.turn === 'b') {
          sim.fullMove++;
        }
        sim.turn = sim.turn === 'w' ? 'b' : 'w';
      }
    }

    frames.push({
      ply: i + 1,
      moveNumber,
      sideMoved,
      turn: sim.turn,
      uci,
      displayMove: match.displayMoves?.[i] || formatReadableUciFallback(uci),
      lastMove: coords
        ? {
            fromR: coords.fromR,
            fromC: coords.fromC,
            toR: coords.toR,
            toC: coords.toC,
            promo: coords.promo,
          }
        : null,
      board: cloneBoard(sim.board),
      fen: serializeFen(sim),
      fenBeforeMove,
      checkedKing: findCheckedKing(sim.board, sim.turn),
      capturedByWhite: sortCaptures(capturedByWhite),
      capturedByBlack: sortCaptures(capturedByBlack),
      materialDiffWhite: computeMaterialDiffWhite(sim.board),
    });
  }

  return frames;
}
