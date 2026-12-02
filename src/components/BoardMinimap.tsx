import React, { useCallback, useEffect, useRef, useState } from 'react';
import { type Locale, UI_TEXT } from '../i18n/locale';

export interface MinimapCell {
  type: 'pawn' | 'rook' | 'knight' | 'bishop' | 'queen' | 'king';
  color: 'w' | 'b';
}

export interface BoardMinimapState {
  cells: (MinimapCell | null)[][];
  selectedSquare: { r: number; c: number } | null;
  validMoves: Array<{ r: number; c: number; castle?: boolean; rookFromC?: number }>;
  lastMove: { fromR: number; fromC: number; toR: number; toC: number } | null;
  checkedKing: { r: number; c: number } | null;
}

interface BoardMinimapProps {
  visible: boolean;
  locale: Locale;
  playerColor: string;
  board: BoardMinimapState;
  onSquareClick: (r: number, c: number) => void;
  onToggleOpen: () => void;
  hideMoveHints?: boolean;
}

interface MinimapPos {
  x: number;
  y: number;
}

const MINIMAP_POS_KEY = 'wizard_chess_minimap_pos_v1';

const PIECE_UNICODE: Record<MinimapCell['type'], { w: string; b: string }> = {
  king: { w: '♔', b: '♚' },
  queen: { w: '♕', b: '♛' },
  rook: { w: '♖', b: '♜' },
  bishop: { w: '♗', b: '♝' },
  knight: { w: '♘', b: '♞' },
  pawn: { w: '♙', b: '♟' },
};

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

function loadSavedPos(): MinimapPos | null {
  try {
    const raw = localStorage.getItem(MINIMAP_POS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.x === 'number' &&
      typeof parsed.y === 'number' &&
      Number.isFinite(parsed.x) &&
      Number.isFinite(parsed.y)
    ) {
      return { x: parsed.x, y: parsed.y };
    }
  } catch {
    // ignore
  }
  return null;
}

function savePos(pos: MinimapPos | null): void {
  try {
    if (!pos) {
      localStorage.removeItem(MINIMAP_POS_KEY);
    } else {
      localStorage.setItem(MINIMAP_POS_KEY, JSON.stringify(pos));
    }
  } catch {
    // ignore
  }
}

function clampToViewport(x: number, y: number, width: number, height: number): MinimapPos {
  const pad = 8;
  const maxX = Math.max(pad, window.innerWidth - width - pad);
  const maxY = Math.max(pad, window.innerHeight - height - pad);
  return {
    x: Math.round(Math.min(maxX, Math.max(pad, x))),
    y: Math.round(Math.min(maxY, Math.max(pad, y))),
  };
}

export const BoardMinimap: React.FC<BoardMinimapProps> = ({
  visible,
  locale,
  playerColor,
  board,
  onSquareClick,
  onToggleOpen,
  hideMoveHints = false,
}) => {
  const [manualFlip, setManualFlip] = useState(false);
  const [pos, setPos] = useState<MinimapPos | null>(() => loadSavedPos());
  const [dragging, setDragging] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    width: number;
    height: number;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  const t = UI_TEXT[locale];

  const flipped = (playerColor === 'b') !== manualFlip;
  const rows = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const cols = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  // Re-clamp custom position on window resize or open/collapsed size change
  const ensureClamped = useCallback(() => {
    setPos((prev) => {
      if (!prev || !anchorRef.current) return prev;
      const rect = anchorRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return prev;
      const clamped = clampToViewport(prev.x, prev.y, rect.width, rect.height);
      if (clamped.x === prev.x && clamped.y === prev.y) return prev;
      savePos(clamped);
      return clamped;
    });
  }, []);

  useEffect(() => {
    const raf = window.requestAnimationFrame(ensureClamped);
    window.addEventListener('resize', ensureClamped);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', ensureClamped);
    };
  }, [visible, ensureClamped]);

  const handleDragStart = (e: React.PointerEvent<HTMLElement>) => {
    // Ignore right-click or clicks on action buttons inside header
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('.minimap-head-actions')) return;
    if (!anchorRef.current) return;

    const rect = anchorRef.current.getBoundingClientRect();
    dragStateRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: rect.left,
      originY: rect.top,
      width: rect.width,
      height: rect.height,
    };
    suppressNextClickRef.current = false;
    setDragging(true);
  };

  useEffect(() => {
    if (!dragging) return;

    const handleMove = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds || !ds.active) return;
      const dx = e.clientX - ds.startClientX;
      const dy = e.clientY - ds.startClientY;
      if (!ds.moved && Math.hypot(dx, dy) > 4) {
        ds.moved = true;
        suppressNextClickRef.current = true;
      }
      if (!ds.moved) return;
      const next = clampToViewport(ds.originX + dx, ds.originY + dy, ds.width, ds.height);
      setPos(next);
    };

    const handleUp = () => {
      const ds = dragStateRef.current;
      if (ds && ds.moved) {
        setPos((latest) => {
          if (latest) savePos(latest);
          return latest;
        });
      }
      dragStateRef.current = null;
      setDragging(false);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [dragging]);

  const handleResetPosition = () => {
    setPos(null);
    savePos(null);
  };

  const anchorStyle: React.CSSProperties | undefined = pos
    ? { left: `${pos.x}px`, top: `${pos.y}px`, bottom: 'auto', right: 'auto' }
    : undefined;

  return (
    <div
      ref={anchorRef}
      className={`minimap-anchor ${dragging ? 'is-dragging' : ''}`}
      style={anchorStyle}
    >
      {!visible ? (
        <button
          type="button"
          className="minimap-reopen-btn"
          onPointerDown={handleDragStart}
          onClick={() => {
            if (suppressNextClickRef.current) {
              suppressNextClickRef.current = false;
              return;
            }
            onToggleOpen();
          }}
          title={`${t.minimapOpen} · ${t.minimapDragTip}`}
        >
          <span className="minimap-drag-grip" aria-hidden="true">⋮⋮</span>
          <span className="minimap-reopen-icon" aria-hidden="true">▦</span>
          <span>{t.minimapShort}</span>
        </button>
      ) : (
        <section className="minimap-panel" aria-label={t.minimapTitle}>
          <div
            className="minimap-header"
            onPointerDown={handleDragStart}
            onDoubleClick={handleResetPosition}
            title={t.minimapDragTip}
          >
            <div className="minimap-title-wrap">
              <span className="minimap-drag-grip" aria-hidden="true">⋮⋮</span>
              <span className="minimap-title">{t.minimapTitle}</span>
            </div>
            <div className="minimap-head-actions">
              {pos && (
                <button
                  type="button"
                  className="minimap-icon-btn"
                  onClick={handleResetPosition}
                  title={t.minimapResetPos}
                  aria-label={t.minimapResetPos}
                >
                  ↺
                </button>
              )}
              <button
                type="button"
                className="minimap-icon-btn"
                onClick={() => setManualFlip((v) => !v)}
                title={t.minimapFlip}
                aria-label={t.minimapFlip}
              >
                ⇅
              </button>
              <button
                type="button"
                className="minimap-icon-btn"
                onClick={onToggleOpen}
                title={t.minimapHide}
                aria-label={t.minimapHide}
              >
                —
              </button>
            </div>
          </div>

          <div className="minimap-grid" role="grid" aria-label={t.minimapTitle}>
            {rows.map((r, rIdx) =>
              cols.map((c, cIdx) => {
                const cell = board.cells[r]?.[c] || null;
                const isLight = (r + c) % 2 === 0;
                const isSelected =
                  board.selectedSquare?.r === r && board.selectedSquare?.c === c;
                const isLastMove =
                  board.lastMove &&
                  ((board.lastMove.fromR === r && board.lastMove.fromC === c) ||
                    (board.lastMove.toR === r && board.lastMove.toC === c));
                const isLegal =
                  !hideMoveHints &&
                  board.validMoves.some(
                    (m) => (m.r === r && m.c === c) || (m.castle && m.r === r && m.rookFromC === c)
                  );
                const isCheck =
                  board.checkedKing?.r === r && board.checkedKing?.c === c;

                const showRank = cIdx === 0;
                const showFile = rIdx === 7;

                return (
                  <button
                    key={`${r}-${c}`}
                    type="button"
                    className={[
                      'mm-sq',
                      isLight ? 'mm-light' : 'mm-dark',
                      isLastMove ? 'mm-last' : '',
                      isSelected ? 'mm-selected' : '',
                      isCheck ? 'mm-check' : '',
                      isLegal ? (cell ? 'mm-capture' : 'mm-legal') : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => onSquareClick(r, c)}
                    aria-label={`${FILES[c]}${8 - r}`}
                  >
                    {showRank && <span className="mm-coord-rank">{8 - r}</span>}
                    {showFile && <span className="mm-coord-file">{FILES[c]}</span>}
                    {cell && (
                      <span className={`mm-piece ${cell.color === 'w' ? 'mm-w' : 'mm-b'}`}>
                        {PIECE_UNICODE[cell.type][cell.color]}
                      </span>
                    )}
                    {isLegal && !cell && <span className="mm-dot" aria-hidden="true" />}
                  </button>
                );
              })
            )}
          </div>

          <div className="minimap-foot">{t.minimapHint}</div>
        </section>
      )}
    </div>
  );
};
