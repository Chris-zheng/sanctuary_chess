// Post-Game Stockfish Analysis & Player Coaching Engine
// Evaluates every ply via Stockfish Web Worker to compute accuracy, phase breakdowns,
// move-by-move player coaching notes, key turning points, and personalized improvement suggestions.
import { stockfishAgent, uciToCoords } from './stockfishAgent.ts';
import { ELO_PRESETS, OPENING_LINES, formatEloLabel } from './trainingData.ts';
// Type-only: these are erased at runtime, and importing them as values makes Node
// throw "does not provide an export named ..." when the module is loaded directly.
import type {
  AnalyzedMoveItem,
  GamePhase,
  ImprovementSuggestion,
  KeyMomentReview,
  MatchAnalysisResult,
  MatchRecord,
  MoveQuality,
  PhaseAccuracyStats,
  PlayerCoachingReport,
} from '../data/matchRecords.ts';

interface SimpleCell {
  type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
  color: 'w' | 'b';
}

interface SimState {
  board: (SimpleCell | null)[][];
  turn: 'w' | 'b';
  castling: string;
  fullMove: number;
}

interface MoveSimContext {
  movedPiece: SimpleCell | null;
  capturedPiece: SimpleCell | null;
  isCastle: boolean;
  isPromotion: boolean;
}

const FILES = 'abcdefgh';

const PIECE_CN: Record<SimpleCell['type'], string> = {
  p: '兵',
  n: '马',
  b: '象',
  r: '车',
  q: '后',
  k: '王',
};

const PHASE_CN: Record<GamePhase, string> = {
  opening: '开局',
  middlegame: '中局',
  endgame: '残局',
};

function parseFenToSim(fen: string): SimState {
  const parts = fen.trim().split(/\s+/);
  const rows = (parts[0] || '').split('/');
  const board: (SimpleCell | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (let r = 0; r < 8 && r < rows.length; r++) {
    let c = 0;
    for (const ch of rows[r]) {
      if (ch >= '1' && ch <= '8') {
        c += parseInt(ch, 10);
      } else if (c < 8) {
        const lower = ch.toLowerCase() as SimpleCell['type'];
        board[r][c] = { type: lower, color: ch === ch.toUpperCase() ? 'w' : 'b' };
        c++;
      }
    }
  }
  return {
    board,
    turn: parts[1] === 'b' ? 'b' : 'w',
    castling: parts[2] || '-',
    fullMove: Math.max(1, parseInt(parts[5] || '1', 10) || 1),
  };
}

function simToFen(st: SimState): string {
  const rows: string[] = [];
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    let s = '';
    for (let c = 0; c < 8; c++) {
      const cell = st.board[r][c];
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
  return `${rows.join('/')} ${st.turn} ${st.castling || '-'} - 0 ${st.fullMove}`;
}

function detectBoardPhase(st: SimState, plyOneBased: number): GamePhase {
  let nonKingPieces = 0;
  let queens = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const cell = st.board[r][c];
      if (!cell || cell.type === 'k') continue;
      nonKingPieces++;
      if (cell.type === 'q') queens++;
    }
  }
  if (nonKingPieces <= 10 || (queens === 0 && nonKingPieces <= 14)) {
    return 'endgame';
  }
  if (plyOneBased <= 16) {
    return 'opening';
  }
  return 'middlegame';
}

function applyUciToSim(st: SimState, uci: string): MoveSimContext {
  const coords = uciToCoords(uci);
  if (!coords) {
    return { movedPiece: null, capturedPiece: null, isCastle: false, isPromotion: false };
  }
  const { fromR, fromC, toR, toC, promo } = coords;
  const piece = st.board[fromR]?.[fromC] || null;
  if (!piece) {
    return { movedPiece: null, capturedPiece: null, isCastle: false, isPromotion: false };
  }
  const capturedPiece = st.board[toR]?.[toC] || null;
  const isCastle = piece.type === 'k' && fromR === toR && Math.abs(toC - fromC) === 2;
  const isPromotion = piece.type === 'p' && (toR === 0 || toR === 7);

  // Handle castling rook shift
  if (isCastle) {
    const rFrom = toC > fromC ? 7 : 0;
    const rTo = toC > fromC ? 5 : 3;
    st.board[fromR][rTo] = st.board[fromR][rFrom];
    st.board[fromR][rFrom] = null;
  }

  st.board[fromR][fromC] = null;
  if (isPromotion) {
    const promoType = (promo && ['q', 'r', 'b', 'n'].includes(promo) ? promo : 'q') as SimpleCell['type'];
    st.board[toR][toC] = { type: promoType, color: piece.color };
  } else {
    st.board[toR][toC] = piece;
  }

  // Update castling flags
  let cast = st.castling;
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
  st.castling = cast || '-';

  if (st.turn === 'b') st.fullMove++;
  st.turn = st.turn === 'w' ? 'b' : 'w';

  return { movedPiece: piece, capturedPiece, isCastle, isPromotion };
}

function cpToWinPct(cpFromSide: number): number {
  const clamped = Math.max(-1500, Math.min(1500, cpFromSide));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

/**
 * Per-move accuracy, using lichess's published curve
 * (`AccuracyPercent.fromWinPercents`): 103.1668100711649 * exp(-0.04354415386753951 *
 * winDiff) - 3.166924740191411, plus their +1 "uncertainty bonus" for imperfect
 * analysis. Without the +1 every move scored about a point below lichess for the
 * same win-probability drop.
 */
export function moveAccuracyFromLoss(winLossPct: number, playedEngineTop = false): number {
  if (playedEngineTop || winLossPct <= 0) return 100;
  const raw =
    103.1668100711649 * Math.exp(-0.04354415386753951 * winLossPct) - 3.166924740191411;
  return Math.max(0, Math.min(100, raw + 1));
}

/** Win probability from White's side, treating mate as a decided game. */
export function whiteWinPercent(
  evaluation: { cp: number; isMate: boolean; mateIn?: number },
  sideToMove: 'w' | 'b'
): number {
  if (evaluation.isMate && typeof evaluation.mateIn === 'number') {
    const moverWins = evaluation.mateIn > 0;
    const whiteWins = sideToMove === 'w' ? moverWins : !moverWins;
    return whiteWins ? 100 : 0;
  }
  return cpToWinPct(sideToMove === 'w' ? evaluation.cp : -evaluation.cp);
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function standardDeviation(values: number[]): number {
  if (values.length === 0) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

/**
 * Whole-game accuracy, following lichess's `AccuracyPercent.gameAccuracy`.
 *
 * Their reasoning: a plain average lets one disaster hide among thirty clean moves,
 * so per-move accuracies are averaged twice — once weighted by how volatile the
 * position was (a quiet stretch should not dominate), once by harmonic mean (which
 * a low outlier pulls down hard) — and the two results are averaged.
 *
 * Input is the win-probability series from White's side, including the starting
 * position, so `length - 1` equals the number of plies.
 */
export function gameAccuracyFromWinPercents(
  winPercents: number[],
  startColor: 'w' | 'b'
): { w: number; b: number } {
  const count = winPercents.length;
  const pairs = count - 1;
  if (pairs < 1) return { w: 100, b: 100 };

  // Window size and weight bounds are lichess's own: (n-1)/10 clamped to 2..8, and
  // the per-window standard deviation clamped to 0.5..12.
  const windowSize = clampNumber(Math.floor((count - 1) / 10), 2, 8);
  const prefixCopies = Math.max(0, Math.min(windowSize, count) - 2);
  const windows: number[][] = [];
  for (let i = 0; i < prefixCopies; i++) windows.push(winPercents.slice(0, windowSize));
  for (let i = 0; i + windowSize <= count; i++) {
    windows.push(winPercents.slice(i, i + windowSize));
  }
  const weights = windows.map((window) => clampNumber(standardDeviation(window), 0.5, 12));

  const samples: { color: 'w' | 'b'; accuracy: number; weight: number }[] = [];
  for (let i = 0; i < pairs; i++) {
    const prev = winPercents[i];
    const next = winPercents[i + 1];
    const moverIsWhite = (i % 2 === 0) === (startColor === 'w');
    const color = moverIsWhite ? 'w' : 'b';
    // Both values are White's perspective, so Black's series is read in reverse.
    const before = moverIsWhite ? prev : next;
    const after = moverIsWhite ? next : prev;
    samples.push({
      color,
      accuracy: moveAccuracyFromLoss(Math.max(0, before - after)),
      weight: weights[i] ?? 1,
    });
  }

  const forColor = (color: 'w' | 'b'): number => {
    const list = samples.filter((sample) => sample.color === color);
    if (list.length === 0) return 100;

    const totalWeight = list.reduce((sum, sample) => sum + sample.weight, 0);
    const weighted =
      totalWeight > 0
        ? list.reduce((sum, sample) => sum + sample.accuracy * sample.weight, 0) / totalWeight
        : 0;
    // A single zero accuracy makes the harmonic mean zero, which is the point: one
    // total collapse cannot be averaged away.
    const harmonic =
      list.some((sample) => sample.accuracy <= 0)
        ? 0
        : list.length / list.reduce((sum, sample) => sum + 1 / sample.accuracy, 0);

    return Math.round((weighted + harmonic) / 2);
  };

  return { w: forColor('w'), b: forColor('b') };
}

/**
 * Thresholds follow chess.com's expected-points model (2 / 5 / 10 / 20 percentage
 * points of win probability), which is the scale our label set comes from. The
 * previous 2.2 / 6.5 / 13.5 / 24.5 numbers had no source and under-reported errors.
 */
export function classifyWinLoss(lossPct: number): MoveQuality {
  if (lossPct <= 2) return 'best';
  if (lossPct <= 5) return 'good';
  if (lossPct <= 10) return 'inaccuracy';
  if (lossPct <= 20) return 'mistake';
  return 'blunder';
}

const CAPTURE_POINTS: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Material the engine's suggested move wins on the destination square, if any. */
export function uciCaptureValue(
  board: ({ type: string; color: 'w' | 'b' } | null)[][],
  uci: string
): number {
  const coords = uciToCoords(uci);
  if (!coords) return 0;
  const target = board[coords.toR]?.[coords.toC];
  return target ? CAPTURE_POINTS[target.type] ?? 0 : 0;
}

/**
 * True when the move history so far is a prefix of a known opening line.
 *
 * The book is the same UCI repertoire the training modes use (OPENING_LINES), so
 * "book" means "this is theory we teach", not "Stockfish happens to agree". It is a
 * small hand-written repertoire, not a full opening database — a real Ruy Lopez
 * mainline that is not in it will simply be graded normally.
 */
export function isOpeningBookMove(history: string[]): boolean {
  if (history.length === 0 || history.length > 24) return false;
  return OPENING_LINES.some(
    (line) =>
      line.moves.length >= history.length && history.every((move, i) => move === line.moves[i])
  );
}

export interface MoveClassificationInput {
  winLossPct: number;
  playedEngineTop: boolean;
  /** Material the engine's best move wins outright; 0 when it captures nothing. */
  bestGain: number;
  /** The engine's best move mates the opponent; the player did not play it. */
  bestIsMate: boolean;
  /** Win probability before the move, from the mover's side. */
  winBefore: number;
  /** The move is part of a known opening line. */
  isBook?: boolean;
}

/**
 * Adds "miss" and "book" to the usual best/good/inaccuracy/mistake/blunder scale.
 *
 * A miss is not "your move was bad", it is "the position handed you something and
 * you did not take it" — the distinction chess.com draws. Two cases qualify: a
 * forced mate you did not play, and a tactic worth a piece while you were at least
 * equal. Material is read off the best move's destination square, which is an
 * approximation (a defended capture still looks like a gain), so the equal-position
 * guard keeps it from firing on quiet positions.
 *
 * Book takes precedence: an opening move is not graded on engine deltas, because the
 * point of it is that it is already known theory.
 */
export function classifyMoveQuality(input: MoveClassificationInput): MoveQuality {
  if (input.isBook) return 'book';
  if (input.playedEngineTop) return 'best';

  const base = classifyWinLoss(input.winLossPct);
  if (input.bestIsMate) return 'miss';
  if (base === 'best' || base === 'good') return base;
  if (input.bestGain >= 3 && input.winBefore >= 45) return 'miss';
  return base;
}

export function formatEvalWhite(cpWhite: number, mateWhite?: number): string {
  if (mateWhite !== undefined && mateWhite !== 0) {
    return `${mateWhite > 0 ? '+' : '-'}M${Math.abs(mateWhite)}`;
  }
  const pawns = cpWhite / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

export function formatUciReadable(uci: string): string {
  if (!uci || uci.length < 4) return uci;
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const promo = uci.length >= 5 ? `=${uci[4].toUpperCase()}` : '';
  return `${from}→${to}${promo}`;
}

function buildMoveCoachNote(params: {
  phase: GamePhase;
  quality: MoveQuality;
  winLossPct: number;
  bestBefore?: string;
  ctx: MoveSimContext;
  moverCpBefore: number;
  moverCpAfter: number;
  ply: number;
  hasCastledYet: boolean;
}): string {
  const { phase, quality, winLossPct, bestBefore, ctx, moverCpBefore, moverCpAfter, ply, hasCastledYet } = params;
  const bestLabel = bestBefore ? formatUciReadable(bestBefore) : '';
  const pieceLabel = ctx.movedPiece ? PIECE_CN[ctx.movedPiece.type] : '棋子';

  if (quality === 'best') {
    if (ctx.isCastle) return '及时完成王车易位，巩固王城安全并连通双车。';
    if (ctx.isPromotion) return '精准推进升变，奠定胜势。';
    if (moverCpBefore <= -150 && moverCpAfter > -120) return '逆境中的精准防守，有效化解对手攻势。';
    if (ctx.capturedPiece) return `果断吃掉对方${PIECE_CN[ctx.capturedPiece.type]}，与引擎首选一致。`;
    return `与 Stockfish 首选吻合，准确把握了${PHASE_CN[phase]}节奏。`;
  }

  if (quality === 'good') {
    if (ctx.isCastle) return '稳健完成易位，兼顾王城防御与出子效率。';
    return '合理的实战着法，局面保持稳固。';
  }

  if (quality === 'inaccuracy') {
    if (phase === 'opening' && ctx.movedPiece?.type === 'q' && ply <= 10) {
      return `开局过早出动皇后，容易被对方轻子赶着走而丢先手${bestLabel ? `；建议优先走 ${bestLabel}` : ''}。`;
    }
    if (phase === 'opening' && !hasCastledYet && ply >= 10) {
      return `开局阶段稍显拖沓，胜率小幅回落 ${winLossPct.toFixed(1)}%${bestLabel ? `；推荐 ${bestLabel} 加快出子或易位` : ''}。`;
    }
    return `略显保守或精准度不足（胜率 -${winLossPct.toFixed(1)}%）${bestLabel ? `，引擎更推荐 ${bestLabel}` : ''}。`;
  }

  if (quality === 'mistake') {
    if (moverCpBefore >= 200 && moverCpAfter < 80) {
      return `错失扩大胜势的良机，优势被显著削弱（胜率 -${winLossPct.toFixed(1)}%）${bestLabel ? `；走 ${bestLabel} 可继续施压` : ''}。`;
    }
    if (phase === 'endgame') {
      return `残局精度下滑，给出对手反扑机会（胜率 -${winLossPct.toFixed(1)}%）${bestLabel ? `；关键应手是 ${bestLabel}` : ''}。`;
    }
    return `移动${pieceLabel}造成明显失误（胜率 -${winLossPct.toFixed(1)}%）${bestLabel ? `；更稳妥的选择是 ${bestLabel}` : ''}。`;
  }

  // Blunder
  if (moverCpBefore >= 220 && moverCpAfter <= -120) {
    return `致命逆转漏着！原本占优的局面瞬间陷入被动（胜率暴跌 ${winLossPct.toFixed(1)}%）${bestLabel ? `，应改为 ${bestLabel}` : ''}。`;
  }
  if (phase === 'opening') {
    return `开局大漏着，导致失子或王城暴露（胜率 -${winLossPct.toFixed(1)}%）${bestLabel ? `；正着应为 ${bestLabel}` : ''}。`;
  }
  if (phase === 'endgame') {
    return `残局关键漏算，直接改变胜负走向（胜率 -${winLossPct.toFixed(1)}%）${bestLabel ? `；正确应手为 ${bestLabel}` : ''}。`;
  }
  return `战术大漏着！移动${pieceLabel}留下致命破绽（胜率 -${winLossPct.toFixed(1)}%）${bestLabel ? `，引擎推荐 ${bestLabel}` : ''}。`;
}

function getNextEloPreset(currentElo: number): number | null {
  const idx = ELO_PRESETS.findIndex((p) => p.elo >= currentElo);
  if (idx < 0) return ELO_PRESETS[ELO_PRESETS.length - 1].elo;
  if (idx + 1 < ELO_PRESETS.length) return ELO_PRESETS[idx + 1].elo;
  return null;
}

export function computeCoachingReport(params: {
  record: MatchRecord;
  moves: AnalyzedMoveItem[];
  whiteAccuracy: number;
  blackAccuracy: number;
  /** Win probability of the starting position, for the first phase's slice. */
  initialWinPct: number;
  playerCastledPly: number | null;
  earlyQueenMoves: number;
  peakPlayerCp: number;
  locale?: 'zh' | 'en';
}): PlayerCoachingReport {
  const {
    record,
    moves,
    whiteAccuracy,
    blackAccuracy,
    initialWinPct,
    playerCastledPly,
    earlyQueenMoves,
    peakPlayerCp,
    locale = 'zh',
  } = params;
  const isEn = locale === 'en';
  const playerSide = record.playerColor;
  const playerAccuracy = playerSide === 'w' ? whiteAccuracy : blackAccuracy;
  const opponentAccuracy = playerSide === 'w' ? blackAccuracy : whiteAccuracy;

  const playerMoves = moves.filter((m) => m.side === playerSide);

  const phaseOf = (move: AnalyzedMoveItem): GamePhase =>
    move.phase || (move.ply <= 16 ? 'opening' : 'middlegame');

  /**
   * Phase accuracy uses the same aggregation as the whole game (lichess runs
   * gameAccuracy on the phase's slice of evals). It needs the win-probability series,
   * so it only applies to analyses that stored it; older ones fall back to the mean.
   */
  const buildPhaseStats = (phase: GamePhase): PhaseAccuracyStats => {
    const slice = moves.filter((m) => phaseOf(m) === phase);
    const list = slice.filter((m) => m.side === playerSide);
    if (list.length === 0) {
      return { moves: 0, accuracy: null, mistakes: 0, blunders: 0 };
    }

    const aligned = slice.every((m) => typeof m.whiteWinPct === 'number');
    let accuracy: number;
    if (aligned) {
      const first = slice[0];
      const index = moves.indexOf(first);
      const previous = index > 0 ? moves[index - 1] : null;
      const startWin =
        previous && typeof previous.whiteWinPct === 'number' ? previous.whiteWinPct : initialWinPct;
      const series = [startWin, ...slice.map((m) => m.whiteWinPct as number)];
      accuracy = gameAccuracyFromWinPercents(series, first.side)[playerSide];
    } else {
      const accSum = list.reduce(
        (sum, mv) => sum + moveAccuracyFromLoss(mv.winLossPct, mv.quality === 'best' && !mv.bestUci),
        0
      );
      accuracy = Math.round(accSum / list.length);
    }

    return {
      moves: list.length,
      accuracy,
      mistakes: list.filter((m) => m.quality === 'mistake').length,
      blunders: list.filter((m) => m.quality === 'blunder').length,
    };
  };

  const phases = {
    opening: buildPhaseStats('opening'),
    middlegame: buildPhaseStats('middlegame'),
    endgame: buildPhaseStats('endgame'),
  };

  const playerBlunders = playerMoves.filter((m) => m.quality === 'blunder');
  const playerMistakes = playerMoves.filter((m) => m.quality === 'mistake');
  const playerInaccs = playerMoves.filter((m) => m.quality === 'inaccuracy');
  const playerMisses = playerMoves.filter((m) => m.quality === 'miss');
  const playerBests = playerMoves.filter((m) => m.quality === 'best');

  const phaseEnMap: Record<GamePhase, string> = {
    opening: 'Opening',
    middlegame: 'Middlegame',
    endgame: 'Endgame',
  };

  const errorsSorted = [...playerBlunders, ...playerMistakes, ...playerMisses, ...playerInaccs]
    .filter((m) => m.winLossPct >= 7.5)
    .sort((a, b) => b.winLossPct - a.winLossPct)
    .slice(0, 3);

  const keyMoments: KeyMomentReview[] = errorsSorted.map((mv) => {
    const ph = mv.phase || (mv.ply <= 16 ? 'opening' : 'middlegame');
    const phaseLabel = isEn ? phaseEnMap[ph] : PHASE_CN[ph];
    const bestFmt = mv.bestUci ? formatUciReadable(mv.bestUci) : undefined;
    const badge = isEn
      ? {
          book: 'Book',
          best: 'Best',
          good: 'Good',
          inaccuracy: 'Inaccuracy',
          mistake: 'Mistake',
          blunder: 'Blunder',
          miss: 'Miss',
        }[mv.quality]
      : {
          book: '开局定式',
          best: '最佳',
          good: '良好',
          inaccuracy: '不精确',
          mistake: '失误',
          blunder: '漏着',
          miss: '错失',
        }[mv.quality];
    const headline = isEn
      ? `Move ${mv.moveNumber} · ${phaseLabel} ${badge} (-${mv.winLossPct.toFixed(0)}% win)`
      : `第 ${mv.moveNumber} 回合 · ${phaseLabel} ${badge} (-${mv.winLossPct.toFixed(0)}% 胜率)`;

    const explanation = isEn
      ? `This move dropped your win probability by ${mv.winLossPct.toFixed(1)}%${
          bestFmt ? `; Stockfish preferred ${bestFmt}` : ''
        }.`
      : mv.coachNote ||
        `此着导致胜率下降 ${mv.winLossPct.toFixed(1)}%${bestFmt ? `，引擎建议改走 ${bestFmt}` : ''}。`;

    return {
      ply: mv.ply,
      moveNumber: mv.moveNumber,
      playedMove: mv.displayMove,
      bestMove: bestFmt,
      quality: mv.quality,
      winLossPct: mv.winLossPct,
      headline,
      explanation,
    };
  });

  if (playerBests.length > 0 && keyMoments.length < 4) {
    const standout =
      playerBests.find((m) => m.ply >= 8 && m.phase !== 'opening') ||
      playerBests.find((m) => m.ply >= 4) ||
      playerBests[0];
    if (standout && !keyMoments.some((k) => k.ply === standout.ply)) {
      keyMoments.push({
        ply: standout.ply,
        moveNumber: standout.moveNumber,
        playedMove: standout.displayMove,
        quality: 'best',
        winLossPct: standout.winLossPct,
        headline: isEn
          ? `Move ${standout.moveNumber} · Standout Best Move`
          : `第 ${standout.moveNumber} 回合 · 亮点佳着`,
        explanation: isEn
          ? 'Matched the top Stockfish line with strong positional judgment.'
          : standout.coachNote || '精准捕捉到引擎首选着法，展现出良好的局面嗅觉。',
      });
    }
  }

  keyMoments.sort((a, b) => a.ply - b.ply);

  const suggestions: ImprovementSuggestion[] = [];

  if (playerBlunders.length >= 1 || playerMistakes.length >= 2) {
    const openingErrors = phases.opening.blunders + phases.opening.mistakes;
    const midErrors = phases.middlegame.blunders + phases.middlegame.mistakes;
    const worstPhase = openingErrors > midErrors ? (isEn ? 'opening' : '开局') : isEn ? 'middlegame' : '中局';
    suggestions.push({
      id: 'tactical_blunder_check',
      category: 'tactics',
      title: isEn
        ? 'Run a 3-second "Checks, Captures & Loose Pieces" scan'
        : '落子前执行「将军 · 吃子 · 悬空子」三步核查',
      detail: isEn
        ? `You had ${playerBlunders.length} blunder(s) and ${playerMistakes.length} mistake(s), mostly in the ${worstPhase}. Pausing 3 seconds to check forcing replies and undefended pieces cuts material drops dramatically.`
        : `本局你出现了 ${playerBlunders.length} 次大漏着与 ${playerMistakes.length} 次失误（主要集中在${worstPhase}）。每次走子前花 3 秒扫视对手的强制反击与己方无保护棋子，可立竿见影减少 60% 以上丢子失误。`,
      actionLabel: isEn ? 'Switch to Sharp Tactical Goal' : '切换到「尖锐对攻」练战术算度',
      actionType: 'set_goal',
      actionPayload: 'sharp_tactical',
    });
  }

  if (
    earlyQueenMoves >= 1 ||
    (phases.opening.accuracy !== null && phases.opening.accuracy < 80) ||
    phases.opening.blunders > 0
  ) {
    const openingDetail = isEn
      ? earlyQueenMoves >= 1
        ? 'Your queen came out within the first 5 moves, inviting tempo-gaining attacks from minor pieces. Prioritize center pawns, knights/bishops, and early castling.'
        : `Your opening accuracy was ${phases.opening.accuracy ?? 0}%. Practicing a consistent positional opening structure will stabilize your first 10 moves.`
      : earlyQueenMoves >= 1
      ? '你在前 5 回合便过早出动了皇后，容易被对方轻子借机出子赶后。开局前 8 步应优先争夺中心、出动双马双象并尽早易位。'
      : `你的开局阶段准确率为 ${phases.opening.accuracy ?? 0}%，在开局谱应对上仍有提升空间。建议先固定一套稳健阵地开局熟悉子力出动秩序。`;
    suggestions.push({
      id: 'opening_structure',
      category: 'opening',
      title: isEn
        ? 'Stick to opening fundamentals: center, minor pieces, tempo'
        : '夯实开局三原则：抢中心、快出轻子、少重复动子',
      detail: openingDetail,
      actionLabel: isEn ? 'Practice Solid Positional Book' : '开启「稳健阵地」开局库练习',
      actionType: 'set_goal',
      actionPayload: 'solid_positional',
    });
  }

  if (playerMoves.length >= 8 && (playerCastledPly === null || playerCastledPly > 20)) {
    suggestions.push({
      id: 'king_safety',
      category: 'king_safety',
      title: isEn ? 'Castle earlier to shelter your king' : '尽早完成王车易位，避免国王滞留中心',
      detail: isEn
        ? playerCastledPly === null
          ? 'Your king stayed uncastled in the center, exposing you to central file attacks. Aim to castle within the first 10 moves and connect your rooks.'
          : 'Castling arrived slightly late, giving the AI an initiative window. Practice king defense under pressure with Aggressive Gambit lines.'
        : playerCastledPly === null
        ? '整局未见王车易位，国王长期暴露在中路开放线附近，极易遭到对手弃兵或直车打击。建议在 10 回合内完成易位并连通双车。'
        : '易位时机偏晚，给对手留下了先手攻王窗口。可用「激进弃兵」开局库专练高压下的王城防御节奏。',
      actionLabel: isEn ? 'Drill vs Aggressive Gambit' : '用「激进弃兵」练抗压防守',
      actionType: 'set_goal',
      actionPayload: 'aggressive_gambit',
    });
  }

  const blewWinningAdvantage = peakPlayerCp >= 250 && record.result !== 'win';
  if (
    blewWinningAdvantage ||
    (phases.endgame.moves >= 3 &&
      ((phases.endgame.accuracy !== null && phases.endgame.accuracy < 82) ||
        phases.endgame.blunders + phases.endgame.mistakes > 0))
  ) {
    suggestions.push({
      id: 'endgame_conversion',
      category: 'endgame',
      title: isEn
        ? blewWinningAdvantage
          ? 'Simplify and convert winning advantages cleanly'
          : 'Sharpen endgame king activity and passed pawns'
        : blewWinningAdvantage
        ? '稳住胜势转化：简化兑子、步步为营'
        : '强化残局基本功：国王积极参战与通路兵推进',
      detail: isEn
        ? blewWinningAdvantage
          ? `You reached a strong +${(peakPlayerCp / 100).toFixed(1)} advantage before letting it slip. When clearly ahead, trade off active pieces to eliminate counterplay.`
          : `Endgame accuracy was ${phases.endgame.accuracy ?? 0}%. Activate your king toward the center and push passed pawns systematically.`
        : blewWinningAdvantage
        ? `你一度手握 +${(peakPlayerCp / 100).toFixed(1)} 兵的明显胜势，但后期未能顺利兑现。大优局面下应主动兑掉对手活跃大子、消除反击点，而非急于贪吃边兵。`
        : `残局阶段准确率为 ${phases.endgame.accuracy ?? 0}%。进入残局后国王应主动向中心靠拢，优先制造并护送通路兵升变。`,
      actionLabel: isEn ? 'Open Endgame Lab Mode' : '开启「残局专训」模式',
      actionType: 'set_mode',
      actionPayload: 'endgame',
    });
  }

  if (record.termination === 'timeout' && record.result === 'loss') {
    suggestions.push({
      id: 'time_management',
      category: 'time',
      title: isEn ? 'Pace your clock better in critical moments' : '优化用时分配，避免后程陷入时间恐慌',
      detail: isEn
        ? 'This game ended on time. Play familiar opening moves briskly and save clock time for tactical turning points, or try a 15+10 increment clock.'
        : '本局因超时判负。开局常规步应果断落子节省时间，把主要思考配额留给中局关键转折点，或在设置中改用 15+10 等带加秒的赛制。',
      actionLabel: isEn ? 'Switch to Solid Positional' : '切至「稳健阵地」减少复杂耗算',
      actionType: 'set_goal',
      actionPayload: 'solid_positional',
    });
  }

  if (suggestions.length < 3) {
    const nextElo = getNextEloPreset(record.aiElo);
    if (record.result === 'win' && nextElo && nextElo > record.aiElo) {
      const nextLabel = formatEloLabel(nextElo);
      suggestions.push({
        id: 'step_up_elo',
        category: 'next_level',
        title: isEn
          ? `Ready to step up beyond ELO ${record.aiEloLabel}`
          : `实力已稳压 ELO ${record.aiEloLabel}，准备冲击更高段位`,
        detail: isEn
          ? `You posted ${playerAccuracy}% accuracy${
              playerBlunders.length === 0 ? ' with zero blunders' : ''
            }. Challenge ELO ${nextLabel} next to push your calculation ceiling.`
          : `本局你的综合准确度达到 ${playerAccuracy}%${
              playerBlunders.length === 0 ? ' 且全程零大漏着' : ''
            }。建议将 AI 提升至 ELO ${nextLabel}，检验更高强度下的中局算度。`,
        actionLabel: isEn ? `Challenge ELO ${nextLabel}` : `立即挑战 ELO ${nextLabel}`,
        actionType: 'step_elo',
        actionPayload: String(nextElo),
      });
    } else {
      const nextGoal =
        record.trainingGoal === 'aggressive_gambit' ? 'solid_positional' : 'aggressive_gambit';
      suggestions.push({
        id: 'expand_repertoire',
        category: 'opening',
        title: isEn ? 'Broaden your opening repertoire' : '拓宽开局武器库，适应不同节奏的对手',
        detail: isEn
          ? nextGoal === 'aggressive_gambit'
            ? 'Switch your Training Goal to Aggressive Gambit to sharpen defensive calculation against early sacrifices.'
            : 'Switch your Training Goal to Solid Positional to practice patient maneuvering and pawn structure play.'
          : nextGoal === 'aggressive_gambit'
          ? '尝试将训练目标切换为「激进弃兵」，在高频战术冲突中锻炼主动反击与算度。'
          : '尝试将训练目标切换为「稳健阵地」，打磨长远局面计划与兵型微调能力。',
        actionLabel: isEn
          ? nextGoal === 'aggressive_gambit'
            ? 'Try Aggressive Gambit'
            : 'Try Solid Positional'
          : nextGoal === 'aggressive_gambit'
          ? '试练「激进弃兵」开局库'
          : '试练「稳健阵地」开局库',
        actionType: 'set_goal',
        actionPayload: nextGoal,
      });
    }
  }

  let headlineVerdict = '';
  if (playerMoves.length === 0) {
    headlineVerdict = isEn
      ? 'Too few moves played for a full phase breakdown.'
      : '本局有效步数较少，完成更多回合即可解锁完整阶段复盘。';
  } else if (record.result === 'win' && playerAccuracy >= 85 && playerBlunders.length === 0) {
    headlineVerdict = isEn
      ? `Commanding win at ${playerAccuracy}% accuracy with zero blunders.`
      : `极具统治力的胜利！你的准确度高达 ${playerAccuracy}% 且零大漏着，攻防转换流畅。`;
  } else if (record.result === 'win') {
    headlineVerdict = isEn
      ? `Solid victory (${playerAccuracy}% accuracy) with ${
          playerBlunders.length + playerMistakes.length
        } key moment(s) worth polishing.`
      : `成功拿下胜利（准确度 ${playerAccuracy}%）！复盘中仍有 ${
          playerBlunders.length + playerMistakes.length
        } 处可进一步打磨的关键着法。`;
  } else if (blewWinningAdvantage) {
    headlineVerdict = isEn
      ? `Tough slip: you built a +${(peakPlayerCp / 100).toFixed(
          1
        )} winning edge before the game turned. Review the turning points below.`
      : `惜败好局：你一度建立起 +${(peakPlayerCp / 100).toFixed(
          1
        )} 优势，重点复盘下方的关键转折点即可迅速突破。`;
  } else if (record.termination === 'timeout') {
    headlineVerdict = isEn
      ? `Competitive board play (${playerAccuracy}% accuracy), decided by clock pressure.`
      : `棋面仍有周旋余地（准确度 ${playerAccuracy}%），但时间告急导致遗憾告负。`;
  } else if (playerBlunders.length >= 2) {
    headlineVerdict = isEn
      ? `${playerAccuracy}% accuracy overall — ${playerBlunders.length} critical blunder(s) swung the game. Fixing these yields the fastest rating gains.`
      : `本局准确度 ${playerAccuracy}%，主要失分来自 ${playerBlunders.length} 次关键漏着；优先复盘这些拐点，棋力提升最快。`;
  } else if (record.result === 'draw') {
    headlineVerdict = isEn
      ? `Balanced draw at ${playerAccuracy}% accuracy with mutual chances.`
      : `势均力敌的和棋（准确度 ${playerAccuracy}%），双方在关键节点互有攻守。`;
  } else {
    headlineVerdict = isEn
      ? `Posted ${playerAccuracy}% accuracy against ELO ${record.aiEloLabel}. Target the highlighted phase below to close the gap.`
      : `面对 ELO ${record.aiEloLabel} 对手打出了 ${playerAccuracy}% 准确度，重点巩固下方的薄弱阶段即可实现反超。`;
  }

  return {
    playerSide,
    playerAccuracy,
    opponentAccuracy,
    playerMoveCount: playerMoves.length,
    headlineVerdict,
    phases,
    keyMoments,
    suggestions: suggestions.slice(0, 4),
  };
}

/**
 * Ensures any MatchAnalysisResult has a populated PlayerCoachingReport
 * localized in the active UI language ('zh' or 'en').
 */
export function ensureCoachingReport(
  record: MatchRecord,
  analysis: MatchAnalysisResult,
  locale: 'zh' | 'en' = 'zh'
): PlayerCoachingReport {
  if (locale === 'zh' && analysis.coaching) return analysis.coaching;

  const sim = parseFenToSim(
    record.startFen || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
  );
  let playerCastledPly: number | null = null;
  let earlyQueenMoves = 0;
  let peakPlayerCp = -9999;

  const enrichedMoves: AnalyzedMoveItem[] = analysis.moves.map((mv, idx) => {
    const phase = mv.phase || detectBoardPhase(sim, idx + 1);
    const ctx = applyUciToSim(sim, mv.uci);
    if (mv.side === record.playerColor) {
      if (ctx.isCastle && playerCastledPly === null) playerCastledPly = mv.ply;
      if (ctx.movedPiece?.type === 'q' && mv.ply <= 10) earlyQueenMoves++;
      const pCp = record.playerColor === 'w' ? mv.evalAfterWhiteCp : -mv.evalAfterWhiteCp;
      if (pCp > peakPlayerCp) peakPlayerCp = pCp;
    }
    return { ...mv, phase };
  });

  return computeCoachingReport({
    record,
    moves: enrichedMoves,
    whiteAccuracy: analysis.whiteAccuracy,
    blackAccuracy: analysis.blackAccuracy,
    // Older analyses have no stored series, so the phase fallback is used anyway.
    initialWinPct: 50,
    playerCastledPly,
    earlyQueenMoves,
    peakPlayerCp: peakPlayerCp === -9999 ? 0 : peakPlayerCp,
    locale,
  });
}

export interface MatchAnalysisOptions {
  useEvalWorker?: boolean;
  depth?: number;
  movetimeMs?: number;
  signal?: AbortSignal;
}

export async function analyzeMatchWithStockfish(
  record: MatchRecord,
  onProgress?: (current: number, total: number) => void,
  options?: MatchAnalysisOptions
): Promise<MatchAnalysisResult> {
  const totalPlies = record.uciMoves.length;
  const sim = parseFenToSim(record.startFen || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  const useEvalWorker = Boolean(options?.useEvalWorker);
  const evalDepth = options?.depth ?? (useEvalWorker ? 8 : 10);
  const evalMovetimeMs = options?.movetimeMs ?? (useEvalWorker ? 85 : 130);
  const signal = options?.signal;

  const evalPosition = async (
    fen: string,
    movetimeOverride?: number
  ): Promise<{ cp: number; isMate: boolean; mateIn?: number; bestMove?: string }> => {
    if (signal?.aborted) {
      throw new Error('ANALYSIS_ABORTED');
    }
    const mt = movetimeOverride ?? evalMovetimeMs;
    if (!useEvalWorker) {
      return stockfishAgent.evaluatePosition(fen, evalDepth, mt);
    }
    let res = await stockfishAgent.evaluatePositionLive(fen, evalDepth, mt);
    if (!res && !signal?.aborted) {
      await new Promise((r) => setTimeout(r, 220));
      if (signal?.aborted) throw new Error('ANALYSIS_ABORTED');
      res = await stockfishAgent.evaluatePositionLive(fen, evalDepth, mt);
    }
    if (signal?.aborted) {
      throw new Error('ANALYSIS_ABORTED');
    }
    if (!res) {
      return { cp: 0, isMate: false };
    }
    return {
      cp: res.cp,
      isMate: res.isMate,
      mateIn: res.mateIn,
      bestMove: res.bestMove,
    };
  };

  const summary = {
    w: { book: 0, best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0, miss: 0 } as Record<MoveQuality, number>,
    b: { book: 0, best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0, miss: 0 } as Record<MoveQuality, number>,
  };

  if (totalPlies === 0) {
    const emptyCoaching = computeCoachingReport({
      record,
      moves: [],
      whiteAccuracy: 100,
      blackAccuracy: 100,
      initialWinPct: 50,
      playerCastledPly: null,
      earlyQueenMoves: 0,
      peakPlayerCp: 0,
    });
    return {
      analyzedAt: Date.now(),
      whiteAccuracy: 100,
      blackAccuracy: 100,
      summary,
      moves: [],
      coaching: emptyCoaching,
    };
  }

  // Evaluate initial position
  let prevEval = await evalPosition(simToFen(sim), useEvalWorker ? evalMovetimeMs : 140);
  let prevWhiteCp = sim.turn === 'w' ? prevEval.cp : -prevEval.cp;

  const analyzedMoves: AnalyzedMoveItem[] = [];
  // Full win-probability series (White's side, starting position included) for the
  // game-level accuracy aggregation.
  const startColor = sim.turn;
  const whiteWinSeries: number[] = [whiteWinPercent(prevEval, sim.turn)];
  let playerCastledPly: number | null = null;
  let earlyQueenMoves = 0;
  let peakPlayerCp = -9999;

  for (let i = 0; i < totalPlies; i++) {
    if (signal?.aborted) {
      throw new Error('ANALYSIS_ABORTED');
    }
    const side = sim.turn;
    const moveNumber = sim.fullMove;
    const uci = record.uciMoves[i];
    const bestBefore = prevEval.bestMove;
    const phase = detectBoardPhase(sim, i + 1);
    // Read the tactic off the pre-move board: the best move's destination holds the
    // piece it wins. applyUciToSim mutates sim, so this must happen first.
    const bestGain = bestBefore ? uciCaptureValue(sim.board, bestBefore) : 0;
    const bestIsMate = Boolean(prevEval.isMate && (prevEval.mateIn ?? 0) > 0);
    const isBook = isOpeningBookMove(record.uciMoves.slice(0, i + 1));

    const ctx = applyUciToSim(sim, uci);
    if (side === record.playerColor) {
      if (ctx.isCastle && playerCastledPly === null) playerCastledPly = i + 1;
      if (ctx.movedPiece?.type === 'q' && i + 1 <= 10) earlyQueenMoves++;
    }

    const curFen = simToFen(sim);
    const nextEval = await evalPosition(curFen);
    // nextEval.cp is from next side-to-move (sim.turn) perspective
    const whiteCp = sim.turn === 'w' ? nextEval.cp : -nextEval.cp;
    whiteWinSeries.push(whiteWinPercent(nextEval, sim.turn));
    const mateWhite =
      nextEval.isMate && nextEval.mateIn !== undefined
        ? sim.turn === 'w'
          ? nextEval.mateIn
          : -nextEval.mateIn
        : undefined;

    // Compare win probability from the mover's perspective before vs after move
    const moverCpBefore = side === 'w' ? prevWhiteCp : -prevWhiteCp;
    const moverCpAfter = side === 'w' ? whiteCp : -whiteCp;
    if (side === record.playerColor && moverCpAfter > peakPlayerCp) {
      peakPlayerCp = moverCpAfter;
    }

    const winBefore = cpToWinPct(moverCpBefore);
    const winAfter = cpToWinPct(moverCpAfter);
    const winLossPct = Math.max(0, winBefore - winAfter);

    const playedEngineTop = Boolean(bestBefore && bestBefore.slice(0, 4) === uci.slice(0, 4));
    const quality: MoveQuality = classifyMoveQuality({
      winLossPct,
      playedEngineTop,
      bestGain,
      bestIsMate,
      winBefore,
      isBook,
    });
    summary[side][quality]++;

    const coachNote = buildMoveCoachNote({
      phase,
      quality,
      winLossPct,
      bestBefore: !playedEngineTop ? bestBefore : undefined,
      ctx,
      moverCpBefore,
      moverCpAfter,
      ply: i + 1,
      hasCastledYet: side === record.playerColor ? playerCastledPly !== null : true,
    });

    analyzedMoves.push({
      ply: i + 1,
      moveNumber,
      side,
      uci,
      displayMove: record.displayMoves?.[i] || formatUciReadable(uci),
      evalAfterWhiteCp: whiteCp,
      mateAfterWhite: mateWhite,
      whiteWinPct: whiteWinSeries[whiteWinSeries.length - 1],
      winLossPct: Number(winLossPct.toFixed(1)),
      quality,
      bestUci: !playedEngineTop && bestBefore ? bestBefore : undefined,
      phase,
      coachNote,
    });

    prevEval = nextEval;
    prevWhiteCp = whiteCp;
    if (onProgress) onProgress(i + 1, totalPlies);
    if (useEvalWorker) {
      await new Promise((r) => setTimeout(r, 12));
    }
  }

  const gameAccuracy = gameAccuracyFromWinPercents(whiteWinSeries, startColor);
  const whiteAccuracy = gameAccuracy.w;
  const blackAccuracy = gameAccuracy.b;

  const coaching = computeCoachingReport({
    record,
    moves: analyzedMoves,
    whiteAccuracy,
    blackAccuracy,
    initialWinPct: whiteWinSeries[0] ?? 50,
    playerCastledPly,
    earlyQueenMoves,
    peakPlayerCp: peakPlayerCp === -9999 ? 0 : peakPlayerCp,
  });

  return {
    analyzedAt: Date.now(),
    whiteAccuracy,
    blackAccuracy,
    summary,
    moves: analyzedMoves,
    coaching,
  };
}

export function uciToFileRankLabel(fromR: number, fromC: number, toR: number, toC: number, isCapture: boolean): string {
  const f = `${FILES[fromC]}${8 - fromR}`;
  const t = `${FILES[toC]}${8 - toR}`;
  return `${f}${isCapture ? '×' : '→'}${t}`;
}
