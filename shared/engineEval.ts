// Server-side engine evaluation.
//
// The weekly report used to be statistics + an LLM narrative: it could say "2 losses"
// but not "this move hung a knight". This module adds a real search so those tactical
// claims have numbers behind them.
//
// It is deliberately NOT full Stockfish: the Worker runtime cannot load the browser's
// worker-style WASM engine without dynamic code evaluation, and a 30s CPU budget cannot
// run a deep search over a whole week. What runs is a small alpha-beta negamax with
// quiescence over chess.js, at a shallow depth. That reliably finds hanging pieces,
// simple captures and mates in one — and is honest about nothing more. The report prompt
// is told the depth so it never presents these as Stockfish-grade.

import { Chess, type Move } from 'chess.js';

export type EngineQuality = 'inaccuracy' | 'mistake' | 'blunder';

export interface EngineMoment {
  /** 1-based ply within the game. */
  ply: number;
  moveNumber: number;
  san: string;
  bestSan: string | null;
  lossCp: number;
  quality: EngineQuality;
  /** Evaluation after the played move, from the mover's point of view. */
  evalAfterCp: number;
  phase: 'opening' | 'middlegame' | 'endgame';
}

export interface GameEngineSummary {
  games: number;
  plies: number;
  accuracy: number | null;
  avgLossCp: number | null;
  blunders: number;
  mistakes: number;
  inaccuracies: number;
  moments: EngineMoment[];
  /** The search budget ran out before the whole game was covered. */
  truncated: boolean;
}

export interface EngineWeekFacts {
  depth: number;
  games: number;
  plies: number;
  accuracy: number | null;
  avgLossCp: number | null;
  blunders: number;
  mistakes: number;
  inaccuracies: number;
  moments: EngineMoment[];
  truncated: boolean;
}

export interface EngineOptions {
  /** Search depth in plies (default 3). */
  depth?: number;
  /** Hard wall-clock budget for the whole week's analysis. */
  budgetMs?: number;
  /** Maximum positions evaluated across the week. */
  maxPlies?: number;
  /** Maximum games analysed. */
  maxGames?: number;
  /** Injectable clock for tests. */
  now?: () => number;
}

const INF = 1_000_000;
const MATE = 100_000;

const VALUE: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

// Piece-square tables, white's point of view, a8 first (chessprogramming.org's
// "simplified evaluation function"). Kept table-driven: a formula reads shorter but
// is harder to reason about when a knight should prefer the centre.
const PST_PAWN = [
  0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10,
  5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0,
  0, 0, 0,
];
const PST_KNIGHT = [
  -50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5,
  15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0,
  -20, -40, -50, -40, -30, -30, -30, -30, -40, -50,
];
const PST_BISHOP = [
  -20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5,
  10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5,
  -10, -20, -10, -10, -10, -10, -10, -10, -20,
];
const PST_ROOK = [
  0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5,
  0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0,
];
const PST_QUEEN = [
  -20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5,
  5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5,
  -5, -10, -10, -20,
];
const PST_KING_MID = [
  -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40,
  -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20,
  -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20,
];
const PST_KING_END = [
  -50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10,
  -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10,
  -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50,
];

const TABLES: Record<string, number[]> = {
  p: PST_PAWN,
  n: PST_KNIGHT,
  b: PST_BISHOP,
  r: PST_ROOK,
  q: PST_QUEEN,
  k: PST_KING_MID,
};

interface Ctx {
  nodes: number;
  deadline: number;
  now: () => number;
  aborted: boolean;
}

/** Material + piece-square score, white's point of view. */
export function evaluateChess(chess: Chess): number {
  const board = chess.board();
  let material = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (sq) material += VALUE[sq.type];
    }
  }
  // Kings become active in the endgame. Material is counted for both colours, so the
  // threshold is on the total: below ~20 pawns of material left.
  const endgame = material <= 2000;

  let score = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (!sq) continue;
      const idx = sq.color === 'w' ? r * 8 + c : (7 - r) * 8 + c;
      const table = sq.type === 'k' ? (endgame ? PST_KING_END : PST_KING_MID) : TABLES[sq.type];
      const position = table[idx];
      score += (sq.color === 'w' ? 1 : -1) * (VALUE[sq.type] + position);
    }
  }
  return score;
}

function sideScore(chess: Chess): number {
  const white = evaluateChess(chess);
  return chess.turn() === 'w' ? white : -white;
}

function scoreMove(move: Move): number {
  let s = 0;
  if (move.captured) s += 10 * (VALUE[move.captured] ?? 0) - (VALUE[move.piece] ?? 0);
  if (move.promotion) s += VALUE[move.promotion] ?? 0;
  return s;
}

function orderedMoves(chess: Chess): Move[] {
  return (chess.moves({ verbose: true }) as Move[]).sort((a, b) => scoreMove(b) - scoreMove(a));
}

function quiesce(chess: Chess, alpha: number, beta: number, ply: number, ctx: Ctx, qdepth: number): number {
  const standPat = sideScore(chess);
  if (standPat >= beta) return beta;
  if (standPat > alpha) alpha = standPat;
  if (qdepth >= 2) return alpha;

  const captures = orderedMoves(chess).filter((m) => m.captured || m.promotion);
  for (const move of captures) {
    chess.move({ from: move.from, to: move.to, promotion: move.promotion });
    const score = -quiesce(chess, -beta, -alpha, ply + 1, ctx, qdepth + 1);
    chess.undo();
    if (ctx.aborted) return alpha;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return alpha;
}

function negamax(chess: Chess, depth: number, alpha: number, beta: number, ply: number, ctx: Ctx): number {
  ctx.nodes++;
  if ((ctx.nodes & 127) === 0 && ctx.now() > ctx.deadline) ctx.aborted = true;
  if (ctx.aborted) return alpha;

  if (chess.isCheckmate()) return -MATE + ply;
  if (chess.isDraw() || chess.isStalemate()) return 0;

  if (depth <= 0) return quiesce(chess, alpha, beta, ply, ctx, 0);

  const moves = orderedMoves(chess);
  if (moves.length === 0) return 0;

  for (const move of moves) {
    chess.move({ from: move.from, to: move.to, promotion: move.promotion });
    const score = -negamax(chess, depth - 1, -beta, -alpha, ply + 1, ctx);
    chess.undo();
    if (ctx.aborted) return alpha;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return alpha;
}

interface RootResult {
  best: Move | null;
  /** Side-to-move perspective. */
  score: number;
  aborted: boolean;
}

function searchRoot(chess: Chess, depth: number, ctx: Ctx): RootResult {
  const before = ctx.nodes;
  ctx.nodes = 0;
  const moves = orderedMoves(chess);
  if (moves.length === 0) {
    const terminal = chess.isCheckmate() ? -MATE : 0;
    ctx.nodes = before;
    return { best: null, score: terminal, aborted: false };
  }

  let alpha = -INF;
  let best: Move | null = null;
  for (const move of moves) {
    chess.move({ from: move.from, to: move.to, promotion: move.promotion });
    const score = -negamax(chess, depth - 1, -INF, -alpha, 1, ctx);
    chess.undo();
    if (ctx.aborted) break;
    if (best === null || score > alpha) {
      alpha = score;
      best = move;
    }
  }
  ctx.nodes += before;
  return { best, score: best ? alpha : 0, aborted: ctx.aborted };
}

/** White-perspective centipawns → winning percentage (lichess's logistic scale). */
export function winPercentFromCp(cp: number): number {
  const clamped = Math.max(-2000, Math.min(2000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

function qualityOf(lossCp: number): EngineQuality | null {
  if (lossCp >= 300) return 'blunder';
  if (lossCp >= 150) return 'mistake';
  if (lossCp >= 50) return 'inaccuracy';
  return null;
}

function phaseOf(ply: number, pieceCount: number): EngineMoment['phase'] {
  if (ply <= 24) return 'opening';
  if (pieceCount <= 12) return 'endgame';
  return 'middlegame';
}

export interface GameAnalysisOptions extends EngineOptions {
  /** Only this colour's moves produce moments and accuracy. */
  playerColor: 'white' | 'black';
}

export function analyzeGameWithEngine(pgn: string, options: GameAnalysisOptions): GameEngineSummary {
  const now = options.now ?? (() => Date.now());
  const depth = Math.max(1, Math.min(6, options.depth ?? 1));
  const maxPlies = options.maxPlies ?? 80;
  const deadline = now() + (options.budgetMs ?? 5_000);
  const ctx: Ctx = { nodes: 0, deadline, now, aborted: false };

  const transcript = new Chess();
  try {
    transcript.loadPgn(pgn);
  } catch {
    return {
      games: 0,
      plies: 0,
      accuracy: null,
      avgLossCp: null,
      blunders: 0,
      mistakes: 0,
      inaccuracies: 0,
      moments: [],
      truncated: false,
    };
  }
  const history = transcript.history({ verbose: true }) as Move[];
  const playerIsWhite = options.playerColor === 'white';

  const board = new Chess();
  const losses: number[] = [];
  const accuracies: number[] = [];
  const moments: EngineMoment[] = [];
  let ply = 0;
  let truncated = false;

  // Evaluate every position once; the value after ply i is the value before ply i+1.
  let previous: RootResult = searchRoot(board, depth, ctx);
  if (previous.aborted) truncated = true;

  for (const move of history) {
    if (ply >= maxPlies || truncated) {
      truncated = truncated || ply < history.length;
      break;
    }
    board.move({ from: move.from, to: move.to, promotion: move.promotion });
    const current = searchRoot(board, depth, ctx);
    ply += 1;

    if (current.aborted) {
      truncated = true;
      break;
    }

    const moverIsWhite = move.color === 'w';
    const moverBefore = moverIsWhite ? previous.score : -previous.score;
    const moverAfter = moverIsWhite ? -current.score : current.score;
    const loss = Math.max(0, moverBefore - moverAfter);

    if (moverIsWhite === playerIsWhite) {
      losses.push(loss);
      const beforeWin = winPercentFromCp(clamp(moverBefore));
      const afterWin = winPercentFromCp(clamp(moverAfter));
      const accuracy = 103.1668 * Math.exp(-0.04354 * (beforeWin - afterWin)) - 3.1669;
      accuracies.push(Math.max(0, Math.min(100, accuracy)));

      const quality = qualityOf(loss);
      if (quality) {
        const best = previous.best;
        // A move is only "wrong" if the engine actually preferred something else.
        const playedIsBest = best !== null && best.from === move.from && best.to === move.to && (best.promotion ?? '') === (move.promotion ?? '');
        if (!playedIsBest) {
          moments.push({
            ply,
            moveNumber: Math.ceil(ply / 2),
            san: move.san,
            bestSan: best?.san ?? null,
            lossCp: Math.round(loss),
            quality,
            evalAfterCp: Math.round(moverAfter),
            phase: phaseOf(ply, countPieces(board)),
          });
        }
      }
    }

    previous = current;
  }

  const blunders = moments.filter((m) => m.quality === 'blunder').length;
  const mistakes = moments.filter((m) => m.quality === 'mistake').length;
  const inaccuracies = moments.filter((m) => m.quality === 'inaccuracy').length;

  return {
    games: 1,
    plies: ply,
    accuracy: accuracies.length ? round1(accuracies.reduce((a, b) => a + b, 0) / accuracies.length) : null,
    avgLossCp: losses.length ? Math.round(losses.reduce((a, b) => a + b, 0) / losses.length) : null,
    blunders,
    mistakes,
    inaccuracies,
    moments: moments.sort((a, b) => b.lossCp - a.lossCp).slice(0, 3),
    truncated,
  };
}

function clamp(cp: number): number {
  // Mate scores dwarf any centipawn scale; cap them so the accuracy formula stays sane.
  return Math.max(-1500, Math.min(1500, cp));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function countPieces(chess: Chess): number {
  return chess.board().flat().filter(Boolean).length;
}

/**
 * Runs the shallow search over the week's external games.
 *
 * Sorted newest first: when the budget runs out the most recent games were the ones
 * the player cares about. Returns undefined when there is nothing to analyse.
 */
export function analyzeWeekWithEngine(
  games: Array<{ pgn: string; playerColor: 'white' | 'black'; endTime?: number }>,
  options: EngineOptions = {},
): EngineWeekFacts | undefined {
  if (games.length === 0) return undefined;

  const now = options.now ?? (() => Date.now());
  const depth = Math.max(1, Math.min(6, options.depth ?? 1));
  const start = now();
  const deadline = start + (options.budgetMs ?? 6_000);
  const maxPlies = options.maxPlies ?? 80;
  const maxGames = options.maxGames ?? 2;

  const sorted = [...games].sort((a, b) => (b.endTime ?? 0) - (a.endTime ?? 0));

  let plies = 0;
  let gamesDone = 0;
  let accuracySum = 0;
  let accuracyCount = 0;
  let lossSum = 0;
  let lossCount = 0;
  let blunders = 0;
  let mistakes = 0;
  let inaccuracies = 0;
  let truncated = false;
  const moments: EngineMoment[] = [];

  for (const game of sorted) {
    if (gamesDone >= maxGames || plies >= maxPlies || now() > deadline) {
      truncated = true;
      break;
    }
    const remaining = maxPlies - plies;
    const result = analyzeGameWithEngine(game.pgn, {
      depth,
      playerColor: game.playerColor,
      maxPlies: remaining,
      budgetMs: Math.max(50, deadline - now()),
      now,
    });
    if (result.games === 0) continue;

    gamesDone += 1;
    plies += result.plies;
    truncated = truncated || result.truncated;
    if (result.accuracy !== null) {
      accuracySum += result.accuracy;
      accuracyCount += 1;
    }
    if (result.avgLossCp !== null) {
      lossSum += result.avgLossCp;
      lossCount += 1;
    }
    blunders += result.blunders;
    mistakes += result.mistakes;
    inaccuracies += result.inaccuracies;
    moments.push(...result.moments);
  }

  if (gamesDone === 0) return undefined;

  return {
    depth,
    games: gamesDone,
    plies,
    accuracy: accuracyCount ? round1(accuracySum / accuracyCount) : null,
    avgLossCp: lossCount ? Math.round(lossSum / lossCount) : null,
    blunders,
    mistakes,
    inaccuracies,
    moments: moments.sort((a, b) => b.lossCp - a.lossCp).slice(0, 5),
    truncated,
  };
}
