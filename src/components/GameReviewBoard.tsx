import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AnalyzedMoveItem, MatchRecord, MoveQuality } from '../data/matchRecords';
import type { ReplayCell, ReplayFrame, ReplayPieceType } from '../ai/gameReplay';
import type { LivePositionHint, MoveRationale } from '../ai/moveExplanation';
import { formatEloLabel } from '../ai/trainingData';
import { uciToCoords } from '../ai/stockfishAgent';
import { formatEvalWhite, formatUciReadable } from '../ai/postGameAnalyzer';
import { wizardAudio } from '../audio/wizardAudio';
import { pieceCharToType, squareToPan } from '../audio/proceduralSynth';
import { type Locale, UI_TEXT } from '../i18n/locale';

interface GameReviewBoardProps {
  match: MatchRecord;
  frames: ReplayFrame[];
  activePly: number;
  analyzedMove: AnalyzedMoveItem | null;
  liveHint: LivePositionHint | null;
  liveHintLoading: boolean;
  rationale: MoveRationale | null;
  hasAnalysis: boolean;
  locale: Locale;
  onChangePly: (ply: number) => void;
  onPracticeFenIn3D?: (fen: string, playerColor: 'w' | 'b', aiElo: number) => void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

const CAPTURED_GLYPH: Record<ReplayPieceType, string> = {
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
  k: '♚',
};

const QUALITY_BADGE_SYM: Record<MoveQuality, string> = {
  book: 'B',
  best: '★',
  good: '✓',
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??',
  miss: '✗',
};

const QUALITY_CLS: Record<MoveQuality, string> = {
  book: 'q-book',
  best: 'q-best',
  good: 'q-good',
  inaccuracy: 'q-inacc',
  mistake: 'q-mistake',
  blunder: 'q-blunder',
  miss: 'q-miss',
};

function cpToWhiteBarPct(cpWhite: number, mateWhite?: number): number {
  if (mateWhite !== undefined && mateWhite !== 0) {
    return mateWhite > 0 ? 96 : 4;
  }
  const clamped = Math.max(-900, Math.min(900, cpWhite));
  const pct = 50 + 46 * (2 / (1 + Math.exp(-0.0042 * clamped)) - 1);
  return Math.max(4, Math.min(96, pct));
}

/**
 * Crisp Staunton-style inline SVG chess pieces (consistent across macOS/Windows/Linux
 * with unmistakable silhouettes and high contrast on both light and dark squares).
 */
export const ChessPieceSvg: React.FC<{ cell: ReplayCell }> = React.memo(({ cell }) => {
  const isWhite = cell.color === 'w';
  const fill = isWhite ? '#f8f5ec' : '#1b202b';
  const stroke = isWhite ? '#1b1d24' : '#e6dcc2';
  const detailStroke = isWhite ? '#2c303a' : '#cfc3a4';
  const strokeWidth = isWhite ? 1.85 : 1.75;

  return (
    <svg
      viewBox="0 0 45 45"
      className={`rb-piece-svg ${isWhite ? 'rb-piece-w' : 'rb-piece-b'}`}
      aria-hidden="true"
    >
      {cell.type === 'p' && (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
          <path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" />
        </g>
      )}
      {cell.type === 'r' && (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5" />
          <path d="M34 14l-3 3H14l-3-3" />
          <path d="M31 17v12.5H14V17" />
          <path d="M31 29.5l1.5 2.5h-20l1.5-2.5" />
          <path d="M11 14h23" fill="none" stroke={detailStroke} strokeWidth={1.25} />
          <path d="M14 29.5h17" fill="none" stroke={detailStroke} strokeWidth={1.15} />
        </g>
      )}
      {cell.type === 'n' && (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21" />
          <path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3" />
          <circle cx="15" cy="15.5" r="1.2" fill={detailStroke} stroke="none" />
          <path d="M9.5 25.5a.8.8 0 1 1-1.6 0 .8.8 0 0 1 1.6 0z" fill={detailStroke} stroke="none" />
        </g>
      )}
      {cell.type === 'b' && (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z" />
          <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z" />
          <circle cx="22.5" cy="8" r="2.4" />
          <path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" fill="none" stroke={detailStroke} strokeWidth={1.35} />
        </g>
      )}
      {cell.type === 'q' && (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="6" cy="12" r="2.2" />
          <circle cx="14" cy="9" r="2.2" />
          <circle cx="22.5" cy="8" r="2.2" />
          <circle cx="31" cy="9" r="2.2" />
          <circle cx="39" cy="12" r="2.2" />
          <path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z" />
          <path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" />
          <path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none" stroke={detailStroke} strokeWidth={1.25} />
        </g>
      )}
      {cell.type === 'k' && (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
          <path d="M22.5 11.63V6M20 8h5" fill="none" stroke={stroke} strokeWidth={2} />
          <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" />
          <path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" />
          <path d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0M11.5 37c5.5-3 15.5-3 21 0" fill="none" stroke={detailStroke} strokeWidth={1.2} />
        </g>
      )}
    </svg>
  );
});

ChessPieceSvg.displayName = 'ChessPieceSvg';

function squareCenterSvg(r: number, c: number, flipped: boolean): { x: number; y: number } {
  const visualC = flipped ? 7 - c : c;
  const visualR = flipped ? 7 - r : r;
  return {
    x: visualC * 100 + 50,
    y: visualR * 100 + 50,
  };
}

function buildArrowGeometry(
  fromR: number,
  fromC: number,
  toR: number,
  toC: number,
  flipped: boolean
) {
  const start = squareCenterSvg(fromR, fromC, flipped);
  const end = squareCenterSvg(toR, toC, flipped);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return null;

  const ux = dx / dist;
  const uy = dy / dist;
  const startTrim = 22;
  const headLen = 28;
  const headHalfW = 20;

  const sx = start.x + ux * startTrim;
  const sy = start.y + uy * startTrim;
  const tipX = end.x - ux * 10;
  const tipY = end.y - uy * 10;
  const baseX = tipX - ux * headLen;
  const baseY = tipY - uy * headLen;

  const px = -uy;
  const py = ux;

  const headPoints = [
    `${tipX.toFixed(1)},${tipY.toFixed(1)}`,
    `${(baseX + px * headHalfW).toFixed(1)},${(baseY + py * headHalfW).toFixed(1)}`,
    `${(baseX - px * headHalfW).toFixed(1)},${(baseY - py * headHalfW).toFixed(1)}`,
  ].join(' ');

  return {
    x1: sx,
    y1: sy,
    x2: baseX + ux * 3,
    y2: baseY + uy * 3,
    headPoints,
  };
}

export const GameReviewBoard: React.FC<GameReviewBoardProps> = ({
  match,
  frames,
  activePly,
  analyzedMove,
  liveHint,
  liveHintLoading,
  rationale,
  hasAnalysis,
  locale,
  onChangePly,
  onPracticeFenIn3D,
}) => {
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];
  const maxPly = Math.max(0, frames.length - 1);
  const clampedPly = Math.max(0, Math.min(maxPly, activePly));
  const frame = frames[clampedPly] || frames[0];

  const [manualFlip, setManualFlip] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showArrows, setShowArrows] = useState(true);
  const prevAudioStepRef = useRef<{ matchId: string; ply: number }>({
    matchId: match.id,
    ply: clampedPly,
  });

  // Reset playback and manual flip when switching match
  useEffect(() => {
    setManualFlip(false);
    setIsPlaying(false);
    prevAudioStepRef.current = { matchId: match.id, ply: clampedPly };
  }, [match.id]);

  // Play tactile stone impact & crystal chime feedback when stepping through replay moves
  useEffect(() => {
    const prev = prevAudioStepRef.current;
    if (prev.matchId !== match.id) {
      prevAudioStepRef.current = { matchId: match.id, ply: clampedPly };
      return;
    }
    if (prev.ply === clampedPly) return;
    prevAudioStepRef.current = { matchId: match.id, ply: clampedPly };
    if (clampedPly <= 0 || !frame) return;

    const toSq = frame.uci && frame.uci.length >= 4 ? frame.uci.slice(2, 4) : '';
    const isFlipped = (match.playerColor === 'b') !== manualFlip;
    const pan = squareToPan(toSq, isFlipped);
    const san = frame.displayMove || '';
    const movedCell =
      frame.lastMove && frame.board?.[frame.lastMove.toR]?.[frame.lastMove.toC]
        ? frame.board[frame.lastMove.toR][frame.lastMove.toC]
        : null;
    const pieceType = pieceCharToType(movedCell?.type || 'p');

    if (san.includes('=')) {
      wizardAudio.playPromotion(pan);
    } else if (san.includes('x') || san.includes('×')) {
      // The SAN tells us what was captured (e.g. "Nxf3" → knight, "exd5" → pawn);
      // the destination square already holds the capturing piece.
      const mark = Math.max(san.indexOf('x'), san.indexOf('×'));
      const captured = (san[mark + 1] || '').toLowerCase();
      const victimType = pieceCharToType('nbrq'.includes(captured) ? captured : 'p');
      wizardAudio.playCaptureContact(pieceType, victimType, pan);
      wizardAudio.playCaptureImpact(victimType, pan);
    } else if (san.startsWith('O-O')) {
      wizardAudio.playCastle(pan);
    } else {
      wizardAudio.playMoveLand(pieceType, pan);
    }
    if (san.endsWith('+')) {
      wizardAudio.playCheck(false);
    }
  }, [match.id, match.playerColor, manualFlip, clampedPly, frame]);

  // Auto-play timer
  useEffect(() => {
    if (!isPlaying) return;
    if (clampedPly >= maxPly) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      onChangePly(Math.min(maxPly, clampedPly + 1));
    }, 850);
    return () => window.clearTimeout(timer);
  }, [isPlaying, clampedPly, maxPly, onChangePly]);

  // Keyboard navigation (Left/Right/Home/End/Space)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        onChangePly(Math.max(0, clampedPly - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        onChangePly(Math.min(maxPly, clampedPly + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setIsPlaying(false);
        onChangePly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setIsPlaying(false);
        onChangePly(maxPly);
      } else if (e.key === ' ') {
        e.preventDefault();
        if (maxPly === 0) return;
        if (!isPlaying && clampedPly >= maxPly) {
          onChangePly(0);
          setIsPlaying(true);
        } else {
          setIsPlaying((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clampedPly, maxPly, isPlaying, onChangePly]);

  const flipped = (match.playerColor === 'b') !== manualFlip;
  const rows = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const cols = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  // Eval bar values: prefer batch analysis score, fall back to live Stockfish hint on raw move records
  const evalInfo = useMemo(() => {
    if (hasAnalysis && analyzedMove) {
      const whitePct = cpToWhiteBarPct(analyzedMove.evalAfterWhiteCp, analyzedMove.mateAfterWhite);
      const label = formatEvalWhite(analyzedMove.evalAfterWhiteCp, analyzedMove.mateAfterWhite);
      const whiteLeads =
        analyzedMove.mateAfterWhite !== undefined && analyzedMove.mateAfterWhite !== 0
          ? analyzedMove.mateAfterWhite > 0
          : analyzedMove.evalAfterWhiteCp >= 0;
      return { whitePct, label, whiteLeads, active: true };
    }
    if (liveHint) {
      const whitePct = cpToWhiteBarPct(liveHint.cpWhite, liveHint.mateWhite);
      const label = formatEvalWhite(liveHint.cpWhite, liveHint.mateWhite);
      const whiteLeads =
        liveHint.mateWhite !== undefined && liveHint.mateWhite !== 0
          ? liveHint.mateWhite > 0
          : liveHint.cpWhite >= 0;
      return { whitePct, label, whiteLeads, active: true };
    }
    return {
      whitePct: 50,
      label: clampedPly === 0 ? '0.0' : '—',
      whiteLeads: true,
      active: false,
    };
  }, [hasAnalysis, analyzedMove, liveHint, clampedPly]);

  // SVG arrows:
  // 1) Engine Threat / Best Response from CURRENT position (sky-cyan dashed) — works on raw move records & analyzed matches!
  const threatArrow = useMemo(() => {
    if (!showArrows || !liveHint?.bestMove) return null;
    const coords = uciToCoords(liveHint.bestMove);
    if (!coords) return null;
    return {
      uci: liveHint.bestMove,
      geom: buildArrowGeometry(coords.fromR, coords.fromC, coords.toR, coords.toC, flipped),
    };
  }, [showArrows, liveHint, flipped]);

  // 2) Engine Best Alternative to the move just played (emerald green solid)
  const bestArrow = useMemo(() => {
    if (!showArrows || !analyzedMove?.bestUci) return null;
    if (frame.uci && analyzedMove.bestUci.slice(0, 4) === frame.uci.slice(0, 4)) return null;
    const coords = uciToCoords(analyzedMove.bestUci);
    if (!coords) return null;
    return buildArrowGeometry(coords.fromR, coords.fromC, coords.toR, coords.toC, flipped);
  }, [showArrows, analyzedMove, frame.uci, flipped]);

  // 3) Played Error Move arrow (amber/red solid)
  const playedErrorArrow = useMemo(() => {
    if (!showArrows || !frame.lastMove || !analyzedMove) return null;
    if (
      analyzedMove.quality !== 'blunder' &&
      analyzedMove.quality !== 'mistake' &&
      analyzedMove.quality !== 'inaccuracy'
    ) {
      return null;
    }
    return {
      geom: buildArrowGeometry(
        frame.lastMove.fromR,
        frame.lastMove.fromC,
        frame.lastMove.toR,
        frame.lastMove.toC,
        flipped
      ),
      color:
        analyzedMove.quality === 'blunder'
          ? 'rgba(239, 68, 68, 0.86)'
          : analyzedMove.quality === 'mistake'
          ? 'rgba(245, 158, 11, 0.86)'
          : 'rgba(234, 179, 8, 0.78)',
    };
  }, [showArrows, frame.lastMove, analyzedMove, flipped]);

  const topColor: 'w' | 'b' = flipped ? 'w' : 'b';
  const bottomColor: 'w' | 'b' = flipped ? 'b' : 'w';
  const topIsPlayer = match.playerColor === topColor;
  const bottomIsPlayer = match.playerColor === bottomColor;

  const topCaptures = topColor === 'w' ? frame.capturedByWhite : frame.capturedByBlack;
  const bottomCaptures = bottomColor === 'w' ? frame.capturedByWhite : frame.capturedByBlack;
  const topMatPlus = topColor === 'w' ? frame.materialDiffWhite : -frame.materialDiffWhite;
  const bottomMatPlus = bottomColor === 'w' ? frame.materialDiffWhite : -frame.materialDiffWhite;

  const isPlayerMistake =
    Boolean(analyzedMove) &&
    Boolean(frame.fenBeforeMove) &&
    frame.sideMoved === match.playerColor &&
    (analyzedMove?.quality === 'inaccuracy' ||
      analyzedMove?.quality === 'mistake' ||
      analyzedMove?.quality === 'blunder');

  const handleTogglePlay = () => {
    if (maxPly === 0) return;
    if (!isPlaying && clampedPly >= maxPly) {
      onChangePly(0);
      setIsPlaying(true);
    } else {
      setIsPlaying((prev) => !prev);
    }
  };

  const squareQualityTone =
    analyzedMove && clampedPly > 0
      ? analyzedMove.quality === 'blunder'
        ? 'rb-last-blunder'
        : analyzedMove.quality === 'mistake'
        ? 'rb-last-mistake'
        : analyzedMove.quality === 'best'
        ? 'rb-last-best'
        : 'rb-last-normal'
      : 'rb-last-normal';

  const aiEloDisplay = formatEloLabel(match.aiElo);

  const topSideName = topIsPlayer
    ? `${topColor === 'w' ? t.whiteSide : t.blackSide} · ${t.youTag}`
    : `${topColor === 'w' ? t.whiteSide : t.blackSide} · Stockfish ${aiEloDisplay}`;

  const bottomSideName = bottomIsPlayer
    ? `${bottomColor === 'w' ? t.whiteSide : t.blackSide} · ${t.youTag}`
    : `${bottomColor === 'w' ? t.whiteSide : t.blackSide} · Stockfish ${aiEloDisplay}`;

  // White portion sits at bottom when not flipped, top when flipped
  const whiteFillStyle: React.CSSProperties = flipped
    ? { top: 0, height: `${evalInfo.whitePct}%` }
    : { bottom: 0, height: `${evalInfo.whitePct}%` };

  const evalTextAtTop = (evalInfo.whiteLeads && flipped) || (!evalInfo.whiteLeads && !flipped);

  return (
    <div className="rb-panel">
      {/* Top Player Strip */}
      <div className="rb-player-strip">
        <span className={`rb-side-dot ${topColor === 'w' ? 'side-w' : 'side-b'}`} aria-hidden="true" />
        <span className="rb-player-name">{topSideName}</span>
        <span className="rb-captures" aria-hidden="true">
          {topCaptures.map((pt, idx) => (
            <span key={idx} className="rb-cap-glyph">
              {CAPTURED_GLYPH[pt]}
            </span>
          ))}
          {topMatPlus > 0 && <span className="rb-mat-diff">+{topMatPlus}</span>}
        </span>
      </div>

      {/* Eval Bar + 8x8 Board + SVG Overlay */}
      <div className="rb-board-row">
        <div
          className={`rb-eval-bar ${evalInfo.active ? '' : 'is-neutral'}`}
          title={
            evalInfo.active
              ? `${t.evalLabel}: ${evalInfo.label}`
              : isEn
              ? 'Run Stockfish review for evaluation'
              : '运行引擎复盘以查看局势评估'
          }
          role="meter"
          aria-label={t.evalLabel}
          aria-valuenow={Math.round(evalInfo.whitePct)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="rb-eval-white-fill" style={whiteFillStyle} />
          <div className="rb-eval-midline" aria-hidden="true" />
          <span
            className={`rb-eval-val ${evalTextAtTop ? 'at-top' : 'at-bottom'} ${
              evalInfo.whiteLeads ? 'on-white' : 'on-black'
            }`}
          >
            {evalInfo.label}
          </span>
        </div>

        <div className="rb-board-stage">
          <div className="rb-grid" role="grid" aria-label={t.reviewBoardAria}>
            {rows.map((r, rIdx) =>
              cols.map((c, cIdx) => {
                const cell = frame.board[r]?.[c] || null;
                const isLight = (r + c) % 2 === 0;
                const isFrom =
                  frame.lastMove !== null && frame.lastMove.fromR === r && frame.lastMove.fromC === c;
                const isTo =
                  frame.lastMove !== null && frame.lastMove.toR === r && frame.lastMove.toC === c;
                const isCheck =
                  frame.checkedKing !== null &&
                  frame.checkedKing.r === r &&
                  frame.checkedKing.c === c;
                const showRank = cIdx === 0;
                const showFile = rIdx === 7;

                return (
                  <div
                    key={`${r}-${c}`}
                    className={[
                      'rb-sq',
                      isLight ? 'rb-light' : 'rb-dark',
                      isFrom || isTo ? squareQualityTone : '',
                      isCheck ? 'rb-check' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    role="gridcell"
                    aria-label={`${FILES[c]}${8 - r}`}
                  >
                    {showRank && <span className="rb-coord-rank">{8 - r}</span>}
                    {showFile && <span className="rb-coord-file">{FILES[c]}</span>}
                    {cell && <ChessPieceSvg cell={cell} />}
                    {isTo && analyzedMove && clampedPly > 0 && (
                      <span
                        className={`rb-sq-badge ${QUALITY_CLS[analyzedMove.quality]}`}
                        title={t.quality[analyzedMove.quality]}
                      >
                        {QUALITY_BADGE_SYM[analyzedMove.quality]}
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Crisp SVG Tactical Arrows Overlay */}
          {(bestArrow || playedErrorArrow?.geom || threatArrow?.geom) && (
            <svg
              className="rb-arrows-svg"
              viewBox="0 0 800 800"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {playedErrorArrow?.geom && (
                <g opacity="0.88">
                  <line
                    x1={playedErrorArrow.geom.x1}
                    y1={playedErrorArrow.geom.y1}
                    x2={playedErrorArrow.geom.x2}
                    y2={playedErrorArrow.geom.y2}
                    stroke={playedErrorArrow.color}
                    strokeWidth={17}
                    strokeLinecap="round"
                  />
                  <polygon
                    points={playedErrorArrow.geom.headPoints}
                    fill={playedErrorArrow.color}
                  />
                </g>
              )}
              {bestArrow && (
                <g opacity="0.92">
                  <line
                    x1={bestArrow.x1}
                    y1={bestArrow.y1}
                    x2={bestArrow.x2}
                    y2={bestArrow.y2}
                    stroke="#22c55e"
                    strokeWidth={18}
                    strokeLinecap="round"
                  />
                  <polygon points={bestArrow.headPoints} fill="#22c55e" />
                </g>
              )}
              {threatArrow?.geom && (
                <g opacity="0.92">
                  <line
                    x1={threatArrow.geom.x1}
                    y1={threatArrow.geom.y1}
                    x2={threatArrow.geom.x2}
                    y2={threatArrow.geom.y2}
                    stroke="#38bdf8"
                    strokeWidth={15}
                    strokeDasharray="24 14"
                    strokeLinecap="round"
                  />
                  <polygon points={threatArrow.geom.headPoints} fill="#38bdf8" />
                </g>
              )}
            </svg>
          )}
        </div>
      </div>

      {/* Bottom Player Strip */}
      <div className="rb-player-strip">
        <span
          className={`rb-side-dot ${bottomColor === 'w' ? 'side-w' : 'side-b'}`}
          aria-hidden="true"
        />
        <span className="rb-player-name">{bottomSideName}</span>
        <span className="rb-captures" aria-hidden="true">
          {bottomCaptures.map((pt, idx) => (
            <span key={idx} className="rb-cap-glyph">
              {CAPTURED_GLYPH[pt]}
            </span>
          ))}
          {bottomMatPlus > 0 && <span className="rb-mat-diff">+{bottomMatPlus}</span>}
        </span>
      </div>

      {/* Move Caption & Arrow Legend */}
      <div className="rb-caption-bar">
        <div className="rb-caption-main">
          {clampedPly === 0 ? (
            <span className="rb-cap-move">{t.reviewStartPos}</span>
          ) : (
            <>
              <span className="rb-cap-move">
                {frame.moveNumber}. {frame.sideMoved === match.playerColor ? t.youTag : t.aiTag} ·{' '}
                <strong>{frame.displayMove}</strong>
              </span>
              {analyzedMove && (
                <span className={`rb-cap-quality ${QUALITY_CLS[analyzedMove.quality]}`}>
                  {t.quality[analyzedMove.quality]}
                </span>
              )}
            </>
          )}
          <span className="rb-ply-counter">
            {liveHintLoading && !analyzedMove ? t.reviewComputingHint : `${clampedPly} / ${maxPly}`}
          </span>
        </div>

        {(bestArrow || threatArrow?.geom || playedErrorArrow?.geom) && (
          <div className="rb-arrow-legend">
            {threatArrow?.geom && (
              <span className="rb-legend-item">
                <span className="rb-legend-swatch swatch-threat" />
                {t.reviewLegendThreat}: {formatUciReadable(threatArrow.uci)}
              </span>
            )}
            {bestArrow && analyzedMove?.bestUci && (
              <span className="rb-legend-item">
                <span className="rb-legend-swatch swatch-best" />
                {t.reviewLegendBest}: {formatUciReadable(analyzedMove.bestUci)}
              </span>
            )}
            {playedErrorArrow?.geom && (
              <span className="rb-legend-item">
                <span className="rb-legend-swatch swatch-played" />
                {t.reviewLegendPlayed}: {frame.displayMove}
              </span>
            )}
          </div>
        )}

        {rationale?.pvReadable && (
          <div className="rb-pv-line">
            {t.reviewLinePrefix}: <span>{rationale.pvReadable}</span>
          </div>
        )}
      </div>

      {/* Playback Controls */}
      <div className="rb-controls-bar">
        <div className="rb-nav-group" role="group" aria-label={t.reviewControlsAria}>
          <button
            type="button"
            className="rb-ctrl-btn"
            disabled={clampedPly <= 0}
            onClick={() => {
              setIsPlaying(false);
              onChangePly(0);
            }}
            title={t.reviewFirst}
            aria-label={t.reviewFirst}
          >
            |◀
          </button>
          <button
            type="button"
            className="rb-ctrl-btn"
            disabled={clampedPly <= 0}
            onClick={() => {
              setIsPlaying(false);
              onChangePly(Math.max(0, clampedPly - 1));
            }}
            title={t.reviewPrev}
            aria-label={t.reviewPrev}
          >
            ◀
          </button>
          <button
            type="button"
            className={`rb-ctrl-btn rb-play-btn ${isPlaying ? 'active' : ''}`}
            disabled={maxPly === 0}
            onClick={handleTogglePlay}
            title={isPlaying ? t.reviewPause : t.reviewPlay}
            aria-label={isPlaying ? t.reviewPause : t.reviewPlay}
          >
            {isPlaying ? '⏸' : '▶'}
          </button>
          <button
            type="button"
            className="rb-ctrl-btn"
            disabled={clampedPly >= maxPly}
            onClick={() => {
              setIsPlaying(false);
              onChangePly(Math.min(maxPly, clampedPly + 1));
            }}
            title={t.reviewNext}
            aria-label={t.reviewNext}
          >
            ▶
          </button>
          <button
            type="button"
            className="rb-ctrl-btn"
            disabled={clampedPly >= maxPly}
            onClick={() => {
              setIsPlaying(false);
              onChangePly(maxPly);
            }}
            title={t.reviewLast}
            aria-label={t.reviewLast}
          >
            ▶|
          </button>
        </div>

        <div className="rb-util-group">
          <button
            type="button"
            className={`rb-ctrl-btn rb-text-btn ${showArrows ? 'active' : ''}`}
            onClick={() => setShowArrows((v) => !v)}
            title={t.reviewToggleArrows}
          >
            {t.reviewArrowsShort}
          </button>
          <button
            type="button"
            className="rb-ctrl-btn rb-text-btn"
            onClick={() => setManualFlip((v) => !v)}
            title={t.reviewFlip}
            aria-label={t.reviewFlip}
          >
            ⇅ {t.reviewFlipShort}
          </button>
        </div>
      </div>

      {/* Practice in 3D Entry */}
      {onPracticeFenIn3D && (
        <div className="rb-practice-row">
          <button
            type="button"
            className="rb-practice-btn primary"
            onClick={() => {
              setIsPlaying(false);
              onPracticeFenIn3D(frame.fen, match.playerColor, match.aiElo);
            }}
          >
            {t.reviewPractice3D}
          </button>
          {isPlayerMistake && frame.fenBeforeMove && (
            <button
              type="button"
              className="rb-practice-btn secondary"
              onClick={() => {
                setIsPlaying(false);
                onPracticeFenIn3D(frame.fenBeforeMove!, match.playerColor, match.aiElo);
              }}
            >
              {t.reviewRetryMove3D}
            </button>
          )}
        </div>
      )}

      <div className="rb-kbd-hint">{t.reviewKbdHint}</div>
    </div>
  );
};
