import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import type { MatchRecord } from '../data/matchRecords';
import { fetchCloudExternalGames } from '../data/cloudAccount';
import {
  addMistakeCards,
  extractMistakeCardsFromMatch,
  gradeMistakeCard,
  removeMistakeCard,
  scanExternalGamesForMistakes,
  type ExternalScanProgress,
} from '../data/mistakeVault';
import {
  scheduleNextReview,
  summarizeMistakeCards,
  type MistakeCard,
  type MistakeSource,
  type ReviewGrade,
} from '../../shared/srs';
import { uciToCoords } from '../ai/stockfishAgent';
import { formatUciReadable } from '../ai/postGameAnalyzer';
import { ChessPieceSvg } from './GameReviewBoard';
import { type Locale } from '../i18n/locale';
import './MistakeVaultPanel.css';

interface MistakeVaultPanelProps {
  cards: MistakeCard[];
  records: MatchRecord[];
  authenticated: boolean;
  hasExternalAccount: boolean;
  locale: Locale;
  onCardsUpdated: (cards: MistakeCard[]) => void;
  onPlayOutIn3D: (fen: string, playerColor: 'w' | 'b', aiElo: number) => void;
  onOpenAccount?: () => void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

type DrillStatus = 'idle' | 'solved' | 'wrong' | 'repeated_blunder' | 'revealed';

function squareCenterSvg(r: number, c: number, flipped: boolean): { x: number; y: number } {
  const visualC = flipped ? 7 - c : c;
  const visualR = flipped ? 7 - r : r;
  return { x: visualC * 100 + 50, y: visualR * 100 + 50 };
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
  const sx = start.x + ux * 20;
  const sy = start.y + uy * 20;
  const tipX = end.x - ux * 10;
  const tipY = end.y - uy * 10;
  const baseX = tipX - ux * 26;
  const baseY = tipY - uy * 26;
  const px = -uy;
  const py = ux;
  const headPoints = [
    `${tipX.toFixed(1)},${tipY.toFixed(1)}`,
    `${(baseX + px * 19).toFixed(1)},${(baseY + py * 19).toFixed(1)}`,
    `${(baseX - px * 19).toFixed(1)},${(baseY - py * 19).toFixed(1)}`,
  ].join(' ');
  return { x1: sx, y1: sy, x2: baseX + ux * 3, y2: baseY + uy * 3, headPoints };
}

function formatDueRelative(nextReviewAt: number, nowMs: number, isEn: boolean): string {
  const diff = nextReviewAt - nowMs;
  if (diff <= 0) return isEn ? 'Due now' : '待复习';
  const mins = Math.round(diff / 60_000);
  if (mins < 60) return isEn ? `${mins}m` : `${mins}分钟`;
  const hours = Math.round(diff / 3_600_000);
  if (hours < 24) return isEn ? `${hours}h` : `${hours}小时`;
  const days = Math.round(diff / 86_400_000);
  return isEn ? `${days}d` : `${days}天`;
}

function formatIntervalPreview(card: MistakeCard, grade: ReviewGrade, isEn: boolean): string {
  const preview = scheduleNextReview(card, grade, 0);
  if (grade === 'again') return isEn ? '10m' : '10分钟';
  return isEn ? `${preview.intervalDays}d` : `${preview.intervalDays}天`;
}

export const MistakeVaultPanel: React.FC<MistakeVaultPanelProps> = ({
  cards,
  records,
  authenticated,
  hasExternalAccount,
  locale,
  onCardsUpdated,
  onPlayOutIn3D,
  onOpenAccount,
}) => {
  const isEn = locale === 'en';
  const [sourceFilter, setSourceFilter] = useState<'all' | MistakeSource>('all');
  const [selectedId, setSelectedId] = useState<string | null>(cards[0]?.id ?? null);
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [displayFen, setDisplayFen] = useState<string>('');
  const [drillStatus, setDrillStatus] = useState<DrillStatus>('idle');
  const [lastAttemptUci, setLastAttemptUci] = useState<string | null>(null);
  const [showHint, setShowHint] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ExternalScanProgress | null>(null);
  const [bannerMsg, setBannerMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);

  const nowMs = Date.now();
  const stats = useMemo(() => summarizeMistakeCards(cards, nowMs), [cards, nowMs]);

  const filteredCards = useMemo(() => {
    if (sourceFilter === 'all') return cards;
    return cards.filter((c) => c.source === sourceFilter);
  }, [cards, sourceFilter]);

  const activeCard = useMemo(() => {
    if (filteredCards.length === 0) return null;
    return filteredCards.find((c) => c.id === selectedId) || filteredCards[0];
  }, [filteredCards, selectedId]);

  useEffect(() => {
    if (activeCard) {
      setSelectedId(activeCard.id);
      setDisplayFen(activeCard.fen);
      setSelectedSquare(null);
      setDrillStatus('idle');
      setLastAttemptUci(null);
      setShowHint(false);
    } else {
      setDisplayFen('');
      setSelectedSquare(null);
      setDrillStatus('idle');
    }
  }, [activeCard?.id]);

  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
    };
  }, []);

  const chessBoard = useMemo(() => {
    if (!displayFen) return null;
    try {
      return new Chess(displayFen);
    } catch {
      return null;
    }
  }, [displayFen]);

  const legalTargets = useMemo(() => {
    if (!chessBoard || !selectedSquare || drillStatus === 'solved' || drillStatus === 'revealed') {
      return new Set<string>();
    }
    try {
      const moves = chessBoard.moves({ square: selectedSquare, verbose: true });
      return new Set(moves.map((m) => m.to));
    } catch {
      return new Set<string>();
    }
  }, [chessBoard, selectedSquare, drillStatus]);

  const flipped = activeCard?.playerColor === 'b';
  const rows = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const cols = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  const hintFromSquare = useMemo(() => {
    if (!showHint || !activeCard?.bestUci || drillStatus === 'solved') return null;
    return activeCard.bestUci.slice(0, 2);
  }, [showHint, activeCard, drillStatus]);

  const bestArrow = useMemo(() => {
    if (!activeCard || (drillStatus !== 'solved' && drillStatus !== 'revealed')) return null;
    const coords = uciToCoords(activeCard.bestUci);
    if (!coords) return null;
    return buildArrowGeometry(coords.fromR, coords.fromC, coords.toR, coords.toC, Boolean(flipped));
  }, [activeCard, drillStatus, flipped]);

  const blunderArrow = useMemo(() => {
    if (
      !activeCard ||
      (drillStatus !== 'revealed' && drillStatus !== 'repeated_blunder' && drillStatus !== 'solved')
    ) {
      return null;
    }
    const coords = uciToCoords(activeCard.playedUci);
    if (!coords) return null;
    return buildArrowGeometry(coords.fromR, coords.fromC, coords.toR, coords.toC, Boolean(flipped));
  }, [activeCard, drillStatus, flipped]);

  const handleSquareClick = (r: number, c: number) => {
    if (!activeCard || !chessBoard) return;
    if (drillStatus === 'solved' || drillStatus === 'revealed') return;

    const sq = `${FILES[c]}${8 - r}` as Square;

    if (selectedSquare && legalTargets.has(sq)) {
      const attemptChess = new Chess(activeCard.fen);
      try {
        const piece = attemptChess.get(selectedSquare);
        const isPromo =
          piece?.type === 'p' &&
          ((piece.color === 'w' && sq[1] === '8') || (piece.color === 'b' && sq[1] === '1'));
        const mv = attemptChess.move({
          from: selectedSquare,
          to: sq,
          promotion: isPromo ? 'q' : undefined,
        });
        if (!mv) return;

        const attemptedUci = `${mv.from}${mv.to}${mv.promotion || ''}`.toLowerCase();
        setSelectedSquare(null);
        setLastAttemptUci(attemptedUci);

        if (attemptedUci.slice(0, 4) === activeCard.bestUci.slice(0, 4)) {
          setDisplayFen(attemptChess.fen());
          setDrillStatus('solved');
        } else if (attemptedUci.slice(0, 4) === activeCard.playedUci.slice(0, 4)) {
          setDrillStatus('repeated_blunder');
        } else {
          setDrillStatus('wrong');
        }
      } catch {
        setSelectedSquare(null);
      }
      return;
    }

    const piece = chessBoard.get(sq);
    if (piece && piece.color === activeCard.playerColor) {
      setSelectedSquare(sq === selectedSquare ? null : sq);
    } else {
      setSelectedSquare(null);
    }
  };

  const handleReveal = () => {
    if (!activeCard) return;
    setDisplayFen(activeCard.fen);
    setSelectedSquare(null);
    setDrillStatus('revealed');
  };

  const handleResetDrill = () => {
    if (!activeCard) return;
    setDisplayFen(activeCard.fen);
    setSelectedSquare(null);
    setDrillStatus('idle');
    setLastAttemptUci(null);
    setShowHint(false);
  };

  const handleGrade = async (grade: ReviewGrade) => {
    if (!activeCard) return;
    const res = await gradeMistakeCard(activeCard.id, grade);
    onCardsUpdated(res.cards);

    // Move to the next due card (or next card in list)
    const remaining = (sourceFilter === 'all' ? res.cards : res.cards.filter((c) => c.source === sourceFilter));
    const nextDue = remaining.find((c) => c.id !== activeCard.id && c.nextReviewAt <= Date.now());
    const nextFallback = remaining.find((c) => c.id !== activeCard.id) || remaining[0] || null;
    setSelectedId(nextDue?.id ?? nextFallback?.id ?? null);
  };

  const handleDelete = async (cardId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const res = await removeMistakeCard(cardId);
    onCardsUpdated(res.cards);
  };

  const handleImportSiteMatches = async () => {
    const analyzed = records.filter((r) => Boolean(r.analysis?.moves?.length));
    if (analyzed.length === 0) {
      setBannerMsg({
        text: isEn
          ? 'No analyzed Sanctum matches yet. Run Stockfish review on any finished match first.'
          : '暂无已完成引擎复盘的站内对局，请先在「对局复盘」中分析至少一盘棋。',
      });
      return;
    }
    const harvested = analyzed.flatMap((m) => extractMistakeCardsFromMatch(m));
    if (harvested.length === 0) {
      setBannerMsg({
        text: isEn
          ? 'Your analyzed Sanctum matches had no major blunders (>=14% win-rate drop).'
          : '已复盘的站内对局中没有发现明显失误（胜率跌幅 ≥14%），发挥很稳健！',
      });
      return;
    }
    const res = await addMistakeCards(harvested);
    onCardsUpdated(res.cards);
    setBannerMsg({
      text: isEn
        ? res.saved > 0
          ? `Imported ${res.saved} new blunder card(s) from your Sanctum matches.`
          : 'All blunders from your analyzed Sanctum matches are already in the vault.'
        : res.saved > 0
        ? `已从站内复盘导入 ${res.saved} 道新错题。`
        : '站内已复盘对局中的错题均已收录，无需重复导入。',
    });
  };

  const handleScanExternalGames = async () => {
    if (scanning) {
      scanAbortRef.current?.abort();
      setScanning(false);
      return;
    }
    if (!authenticated) {
      setBannerMsg({
        text: isEn
          ? 'Sign in and link Chess.com or Lichess to scan your real external games.'
          : '请先登录云端账号并绑定 Chess.com 或 Lichess 用户名，再扫描外部实战错题。',
      });
      onOpenAccount?.();
      return;
    }

    setBannerMsg(null);
    setScanning(true);
    setScanProgress(null);
    const controller = new AbortController();
    scanAbortRef.current = controller;

    try {
      const externalGames = await fetchCloudExternalGames(24);
      if (externalGames.length === 0) {
        setBannerMsg({
          text: isEn
            ? hasExternalAccount
              ? 'No synced external games found yet. Click Sync in Account or Weekly Report first.'
              : 'Link your Chess.com or Lichess username in Account first, then sync games.'
            : hasExternalAccount
            ? '云端尚无已同步的外部实战记录，请先在账号设置或周报页点击同步 Chess.com / Lichess。'
            : '请先在账号面板绑定 Chess.com 或 Lichess 用户名并同步对局。',
        });
        return;
      }

      const found = await scanExternalGamesForMistakes(externalGames, {
        existingCards: cards,
        maxGames: 4,
        signal: controller.signal,
        onProgress: (p) => setScanProgress(p),
      });

      if (controller.signal.aborted) {
        setBannerMsg({
          text: isEn ? 'External blunder scan canceled.' : '已取消外部实战错题扫描。',
        });
        return;
      }

      if (found.length === 0) {
        setBannerMsg({
          text: isEn
            ? 'Scanned recent external games — no new major blunders found (or already harvested).'
            : '已扫描近期外部实战，未发现新的重大漏着（或均已收录进错题库）。',
        });
        return;
      }

      const res = await addMistakeCards(found);
      onCardsUpdated(res.cards);
      if (res.cards.length > 0 && !selectedId) {
        setSelectedId(res.cards[0].id);
      }
      setBannerMsg({
        text: isEn
          ? `Harvested ${res.saved} new blunder drill(s) from Chess.com / Lichess!`
          : `成功从 Chess.com / Lichess 实战中捕获 ${res.saved} 道新错题！`,
      });
    } catch {
      setBannerMsg({
        text: isEn
          ? 'Failed to scan external games. Please try again.'
          : '扫描外部实战错题时出现异常，请稍后重试。',
        isError: true,
      });
    } finally {
      setScanning(false);
      setScanProgress(null);
      scanAbortRef.current = null;
    }
  };

  const handlePlayOut = () => {
    if (!activeCard) return;
    // If solved, continue in 3D from the winning position after the player's correct move;
    // otherwise load the pre-blunder position so the player can practice finding & converting it in 3D.
    const fenToLoad = drillStatus === 'solved' && displayFen ? displayFen : activeCard.fen;
    onPlayOutIn3D(fenToLoad, activeCard.playerColor, activeCard.aiElo || 1400);
  };

  const phaseLabel = (phase: MistakeCard['phase']) => {
    if (isEn) return phase === 'opening' ? 'Opening' : phase === 'endgame' ? 'Endgame' : 'Middlegame';
    return phase === 'opening' ? '开局' : phase === 'endgame' ? '残局' : '中局';
  };

  const sourceLabel = (src: MistakeSource) => {
    if (src === 'chesscom') return 'Chess.com';
    if (src === 'lichess') return 'Lichess';
    return isEn ? 'Sanctum' : '站内对局';
  };

  const moveNum = activeCard ? Math.ceil(activeCard.ply / 2) : 1;

  return (
    <div className="mv-panel">
      {/* KPI Summary Strip */}
      <div className="mv-summary-bar">
        <div className={`mv-stat-tile ${stats.dueNow > 0 ? 'is-due' : ''}`}>
          <span className="mv-stat-label">{isEn ? 'Due Now' : '今日待复习'}</span>
          <span className="mv-stat-val">{stats.dueNow}</span>
          <span className="mv-stat-sub">
            {isEn ? 'SM-2 spaced queue' : 'SM-2 遗忘曲线队列'}
          </span>
        </div>
        <div className="mv-stat-tile">
          <span className="mv-stat-label">{isEn ? 'Vault Total' : '错题总量'}</span>
          <span className="mv-stat-val">{stats.total}</span>
          <span className="mv-stat-sub">
            {isEn
              ? `C:${stats.bySource.chesscom} · L:${stats.bySource.lichess} · S:${stats.bySource.site}`
              : `C:${stats.bySource.chesscom} · L:${stats.bySource.lichess} · 站内:${stats.bySource.site}`}
          </span>
        </div>
        <div className="mv-stat-tile">
          <span className="mv-stat-label">{isEn ? 'Mastered' : '已掌握'}</span>
          <span className="mv-stat-val">{stats.mastered}</span>
          <span className="mv-stat-sub">
            {isEn ? 'Interval ≥ 14d' : '巩固周期 ≥ 14天'}
          </span>
        </div>
        <div className="mv-stat-tile">
          <span className="mv-stat-label">{isEn ? 'Phase Split' : '阶段分布'}</span>
          <span className="mv-stat-val">
            {stats.byPhase.opening}/{stats.byPhase.middlegame}/{stats.byPhase.endgame}
          </span>
          <span className="mv-stat-sub">
            {isEn ? 'Open · Mid · End' : '开局 · 中局 · 残局'}
          </span>
        </div>
      </div>

      {/* Filter & Harvest Toolbar */}
      <div className="mv-toolbar">
        <div className="mv-filter-group" role="tablist">
          {(['all', 'chesscom', 'lichess', 'site'] as const).map((src) => (
            <button
              key={src}
              type="button"
              className={`mv-filter-btn ${sourceFilter === src ? 'active' : ''}`}
              onClick={() => setSourceFilter(src)}
            >
              {src === 'all'
                ? isEn
                  ? `All (${stats.total})`
                  : `全部 (${stats.total})`
                : `${sourceLabel(src)} (${stats.bySource[src]})`}
            </button>
          ))}
        </div>

        <div className="mv-harvest-actions">
          <button
            type="button"
            className={`mv-action-btn ${scanning ? 'danger' : ''}`}
            onClick={handleScanExternalGames}
          >
            {scanning
              ? isEn
                ? 'Cancel Scan'
                : '取消扫描'
              : isEn
              ? 'Scan Chess.com / Lichess Blunders'
              : '扫描 Chess.com / Lichess 错题'}
          </button>
          <button
            type="button"
            className="mv-action-btn secondary"
            disabled={scanning}
            onClick={handleImportSiteMatches}
          >
            {isEn ? 'Import Sanctum Reviews' : '从站内复盘导入'}
          </button>
        </div>
      </div>

      {scanning && scanProgress && (
        <div className="mv-scan-banner">
          <div className="mv-scan-head">
            <span>
              {isEn
                ? `Auditing ${sourceLabel(scanProgress.currentSource)} game ${scanProgress.gameIndex}/${scanProgress.totalGames} (ply ${scanProgress.ply}/${scanProgress.totalPlies})…`
                : `正在用本地 Stockfish 扫描 ${sourceLabel(scanProgress.currentSource)} 第 ${scanProgress.gameIndex}/${scanProgress.totalGames} 局（第 ${scanProgress.ply}/${scanProgress.totalPlies} 步）…`}
            </span>
            <strong>
              {isEn
                ? `${scanProgress.harvested} found`
                : `已捕获 ${scanProgress.harvested} 题`}
            </strong>
          </div>
          <div className="mv-scan-track">
            <div
              className="mv-scan-fill"
              style={{
                width: `${Math.min(
                  100,
                  Math.round(
                    (((scanProgress.gameIndex - 1) +
                      scanProgress.ply / Math.max(1, scanProgress.totalPlies)) /
                      Math.max(1, scanProgress.totalGames)) *
                      100
                  )
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {bannerMsg && (
        <div className={`mv-feedback-msg ${bannerMsg.isError ? 'error' : ''}`}>
          {bannerMsg.text}
        </div>
      )}

      {/* Main Drill Workspace */}
      {!activeCard || !chessBoard ? (
        <div className="mv-empty">
          <h4>
            {isEn
              ? 'Your Personal Blunder Vault is Ready'
              : '个人实战错题本尚未收录错题'}
          </h4>
          <p>
            {isEn
              ? 'Turn your real blunders from Chess.com, Lichess, and Sanctum games into spaced-repetition drills—then play out the winning continuation live in 3D against ELO-matched Stockfish.'
              : '把你在 Chess.com、Lichess 和站内实战中的真实失误自动转化为间隔重复战术题；答对后还可一键切入 3D 教堂棋盘，针对该局面与同段位 AI 续盘实战验证。'}
          </p>
          <div className="mv-harvest-actions">
            <button
              type="button"
              className="mv-action-btn"
              onClick={handleScanExternalGames}
            >
              {isEn ? 'Scan Synced External Games' : '立即扫描外部实战错题'}
            </button>
            <button
              type="button"
              className="mv-action-btn secondary"
              onClick={handleImportSiteMatches}
            >
              {isEn ? 'Import from Analyzed Matches' : '从站内复盘导入'}
            </button>
          </div>
        </div>
      ) : (
        <div className="mv-workspace">
          {/* Interactive 2D Board */}
          <div className="mv-board-col">
            <div className="mv-board-stage">
              <div className="mv-grid" role="grid" aria-label="Blunder drill board">
                {rows.map((r, rIdx) =>
                  cols.map((c, cIdx) => {
                    const sq = `${FILES[c]}${8 - r}` as Square;
                    const piece = chessBoard.get(sq);
                    const isLight = (r + c) % 2 === 0;
                    const isSelected = selectedSquare === sq;
                    const isLegalTarget = legalTargets.has(sq);
                    const isHintFrom = hintFromSquare === sq;
                    const isSolvedSquare =
                      drillStatus === 'solved' &&
                      (sq === activeCard.bestUci.slice(0, 2) ||
                        sq === activeCard.bestUci.slice(2, 4));
                    const isBadSquare =
                      (drillStatus === 'repeated_blunder' || drillStatus === 'wrong') &&
                      lastAttemptUci &&
                      (sq === lastAttemptUci.slice(0, 2) || sq === lastAttemptUci.slice(2, 4));

                    return (
                      <button
                        key={sq}
                        type="button"
                        className={[
                          'mv-sq',
                          isLight ? 'light' : 'dark',
                          isSelected ? 'is-selected' : '',
                          isHintFrom ? 'is-hint-from' : '',
                          isSolvedSquare ? 'is-last-good' : '',
                          isBadSquare ? 'is-last-bad' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        onClick={() => handleSquareClick(r, c)}
                        aria-label={sq}
                      >
                        {cIdx === 0 && <span className="mv-coord-rank">{8 - r}</span>}
                        {rIdx === 7 && <span className="mv-coord-file">{FILES[c]}</span>}
                        {piece && (
                          <ChessPieceSvg
                            cell={{ type: piece.type, color: piece.color }}
                          />
                        )}
                        {isLegalTarget && !piece && <span className="mv-legal-dot" />}
                        {isLegalTarget && piece && <span className="mv-legal-ring" />}
                      </button>
                    );
                  })
                )}
              </div>

              {(bestArrow || blunderArrow) && (
                <svg className="mv-arrows-svg" viewBox="0 0 800 800" aria-hidden="true">
                  {blunderArrow && (
                    <g opacity="0.82">
                      <line
                        x1={blunderArrow.x1}
                        y1={blunderArrow.y1}
                        x2={blunderArrow.x2}
                        y2={blunderArrow.y2}
                        stroke="#ef4444"
                        strokeWidth={16}
                        strokeLinecap="round"
                      />
                      <polygon points={blunderArrow.headPoints} fill="#ef4444" />
                    </g>
                  )}
                  {bestArrow && (
                    <g opacity="0.94">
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
                </svg>
              )}
            </div>

            <div className="mv-board-foot">
              <span>
                {activeCard.playerColor === 'w'
                  ? isEn
                    ? 'White to move'
                    : '白方执子走棋'
                  : isEn
                  ? 'Black to move'
                  : '黑方执子走棋'}
              </span>
              <span>
                {isEn
                  ? `Reps ${activeCard.repetitions} · Lapses ${activeCard.lapses}`
                  : `已复习 ${activeCard.repetitions} 次 · 遗忘 ${activeCard.lapses} 次`}
              </span>
            </div>
          </div>

          {/* Right Inspector & SRS Grading */}
          <div className="mv-inspector">
            <div className="mv-card-meta">
              <span className={`mv-tag src-${activeCard.source}`}>
                {sourceLabel(activeCard.source)}
              </span>
              <span className="mv-tag">
                {isEn ? `Move ${moveNum}` : `第 ${moveNum} 回合`}
              </span>
              <span className="mv-tag">{phaseLabel(activeCard.phase)}</span>
              <span className="mv-tag loss">-{activeCard.winLossPct.toFixed(1)}%</span>
              <span className="mv-tag">ELO {activeCard.aiElo}</span>
            </div>

            {activeCard.openingName && (
              <div className="mv-opening-line">{activeCard.openingName}</div>
            )}

            <div
              className={`mv-prompt-box ${
                drillStatus === 'solved'
                  ? 'solved'
                  : drillStatus === 'wrong' || drillStatus === 'repeated_blunder'
                  ? 'wrong'
                  : drillStatus === 'revealed'
                  ? 'revealed'
                  : ''
              }`}
            >
              {drillStatus === 'idle' &&
                (isEn
                  ? `In this game you played ${activeCard.playedSan || formatUciReadable(activeCard.playedUci)} (-${activeCard.winLossPct.toFixed(1)}% win). Click a piece on the board to find Stockfish's best move.`
                  : `实战中你走了 ${activeCard.playedSan || formatUciReadable(activeCard.playedUci)}（胜率骤降 ${activeCard.winLossPct.toFixed(1)}%）。请在左侧棋盘点击棋子，找出引擎推荐的正确应手。`)}
              {drillStatus === 'repeated_blunder' &&
                (isEn
                  ? `That was the exact blunder (${activeCard.playedSan || formatUciReadable(activeCard.playedUci)}) from your real game! Look for a safer or sharper alternative.`
                  : `这正是你实战中犯错的那一步（${activeCard.playedSan || formatUciReadable(activeCard.playedUci)}）！再重新算一下更稳妥或更有力的着法。`)}
              {drillStatus === 'wrong' &&
                (isEn
                  ? `Not quite the sharpest move (${lastAttemptUci ? formatUciReadable(lastAttemptUci) : ''}). Try again, or use Hint.`
                  : `这步还不够精准（${lastAttemptUci ? formatUciReadable(lastAttemptUci) : ''}），请再试一次，或点击「提示」。`)}
              {drillStatus === 'solved' &&
                (isEn
                  ? `Spot on! ${activeCard.bestSan || formatUciReadable(activeCard.bestUci)} avoids the ${activeCard.playedSan || formatUciReadable(activeCard.playedUci)} blunder. Rate recall difficulty below or play it out in 3D!`
                  : `漂亮！正解正是 ${activeCard.bestSan || formatUciReadable(activeCard.bestUci)}（避开了实战漏着 ${activeCard.playedSan || formatUciReadable(activeCard.playedUci)}）。请在下方自评记忆难度，或直接切入 3D 续盘实战！`)}
              {drillStatus === 'revealed' &&
                (isEn
                  ? `Best move: ${activeCard.bestSan || formatUciReadable(activeCard.bestUci)} (green arrow) vs. your game move ${activeCard.playedSan || formatUciReadable(activeCard.playedUci)} (red arrow).`
                  : `引擎正解：${activeCard.bestSan || formatUciReadable(activeCard.bestUci)}（绿色箭头），对比实战漏着 ${activeCard.playedSan || formatUciReadable(activeCard.playedUci)}（红色箭头）。`)}
            </div>

            {(drillStatus === 'solved' || drillStatus === 'revealed') && activeCard.note && (
              <div className="mv-note-box">{activeCard.note}</div>
            )}

            <div className="mv-drill-controls">
              {drillStatus !== 'solved' && drillStatus !== 'revealed' && (
                <>
                  <button
                    type="button"
                    className="mv-action-btn secondary"
                    onClick={() => setShowHint(true)}
                  >
                    {isEn ? 'Hint (Highlight Piece)' : '提示起点棋子'}
                  </button>
                  <button
                    type="button"
                    className="mv-action-btn secondary"
                    onClick={handleReveal}
                  >
                    {isEn ? 'Show Answer' : '查看正解'}
                  </button>
                </>
              )}
              {(drillStatus === 'solved' || drillStatus === 'revealed' || drillStatus === 'wrong' || drillStatus === 'repeated_blunder') && (
                <button
                  type="button"
                  className="mv-action-btn secondary"
                  onClick={handleResetDrill}
                >
                  {isEn ? 'Retry Position' : '重置再试'}
                </button>
              )}
            </div>

            {/* SM-2 Spaced Repetition Grading */}
            <div className="mv-srs-block">
              <span className="mv-srs-label">
                {isEn
                  ? 'SM-2 Spaced Repetition — Grade your recall:'
                  : 'SM-2 记忆调度 — 记录本次掌握程度：'}
              </span>
              <div className="mv-srs-grid">
                <button
                  type="button"
                  className="mv-srs-btn again"
                  onClick={() => handleGrade('again')}
                >
                  <span>{isEn ? 'Again' : '忘记'}</span>
                  <small>{formatIntervalPreview(activeCard, 'again', isEn)}</small>
                </button>
                <button
                  type="button"
                  className="mv-srs-btn hard"
                  onClick={() => handleGrade('hard')}
                >
                  <span>{isEn ? 'Hard' : '困难'}</span>
                  <small>{formatIntervalPreview(activeCard, 'hard', isEn)}</small>
                </button>
                <button
                  type="button"
                  className="mv-srs-btn good"
                  onClick={() => handleGrade('good')}
                >
                  <span>{isEn ? 'Good' : '良好'}</span>
                  <small>{formatIntervalPreview(activeCard, 'good', isEn)}</small>
                </button>
                <button
                  type="button"
                  className="mv-srs-btn easy"
                  onClick={() => handleGrade('easy')}
                >
                  <span>{isEn ? 'Easy' : '轻松'}</span>
                  <small>{formatIntervalPreview(activeCard, 'easy', isEn)}</small>
                </button>
              </div>
            </div>

            <button
              type="button"
              className="mv-play3d-btn"
              onClick={handlePlayOut}
            >
              {drillStatus === 'solved'
                ? isEn
                  ? `Play Out Continuation in 3D (vs ELO ${activeCard.aiElo})`
                  : `在 3D 棋盘续盘转化优势（对战 ELO ${activeCard.aiElo}）`
                : isEn
                ? `Practice This Position in 3D (vs ELO ${activeCard.aiElo})`
                : `在 3D 棋盘实战重演此局（对战 ELO ${activeCard.aiElo}）`}
            </button>
          </div>
        </div>
      )}

      {/* Queue List */}
      {filteredCards.length > 0 && (
        <div className="mv-queue-section">
          <div className="mv-queue-title">
            {isEn
              ? `Drill Queue (${filteredCards.length})`
              : `错题复习队列（${filteredCards.length} 题）`}
          </div>
          <div className="mv-queue-list">
            {filteredCards.map((c) => {
              const isDue = c.nextReviewAt <= nowMs;
              const isCurrent = activeCard?.id === c.id;
              return (
                <div
                  key={c.id}
                  role="button"
                  tabIndex={0}
                  className={`mv-queue-item ${isCurrent ? 'active' : ''}`}
                  onClick={() => setSelectedId(c.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedId(c.id);
                    }
                  }}
                >
                  <div className="mv-queue-main">
                    <div className="mv-queue-top">
                      {isDue && <span className="mv-due-dot" aria-hidden="true" />}
                      <span>
                        {sourceLabel(c.source)} · #{Math.ceil(c.ply / 2)} · -{c.winLossPct.toFixed(0)}%
                      </span>
                    </div>
                    <div className="mv-queue-sub">
                      {phaseLabel(c.phase)} · {formatDueRelative(c.nextReviewAt, nowMs, isEn)}
                      {c.openingName ? ` · ${c.openingName}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="mv-del-btn"
                    title={isEn ? 'Remove card' : '移出错题本'}
                    aria-label={isEn ? 'Remove card' : '移出错题本'}
                    onClick={(e) => handleDelete(c.id, e)}
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
