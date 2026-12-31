import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  type MatchAnalysisResult,
  type MatchRecord,
  type MoveQuality,
  computeStreakStats,
  saveMatchRecord,
  updateMatchAnalysis,
} from '../data/matchRecords';
import {
  buildPgnFromMatch,
  buildReplayFilename,
  parseImportedReplay,
  serializeReplayJson,
  triggerTextDownload,
} from '../data/replayCodec';
import {
  analyzeMatchWithStockfish,
  ensureCoachingReport,
  formatEvalWhite,
  formatUciReadable,
} from '../ai/postGameAnalyzer';
import { buildReplayTimeline } from '../ai/gameReplay';
import {
  type LivePositionHint,
  buildMoveRationale,
} from '../ai/moveExplanation';
import { stockfishAgent } from '../ai/stockfishAgent';
import { formatEloLabel, getTrainingGoal, getTrainingMode } from '../ai/trainingData';
import {
  type Locale,
  TIME_CONTROL_EN,
  TRAINING_GOAL_EN,
  TRAINING_MODE_EN,
  UI_TEXT,
  localizeOpeningName,
} from '../i18n/locale';
import { ChessComCoachPanel } from './ChessComCoachPanel';
import { GameReviewBoard } from './GameReviewBoard';
import { MistakeVaultPanel } from './MistakeVaultPanel';
import { SkillProfilePanel } from './SkillProfilePanel';
import type { TrainingScheduleDay } from '../ai/chessComCoach';
import { type CloudAccountState, getActiveUserId } from '../data/cloudAccount';
import { addMistakeCards, extractMistakeCardsFromMatch } from '../data/mistakeVault';
import type { MistakeCard } from '../../shared/srs';
import type { SkillDimensionId, SkillPrescription } from '../../shared/skillProfile';

export type HistoryModalTab = 'history' | 'analysis' | 'mistakes' | 'profile' | 'chesscom';

interface HistoryAnalysisModalProps {
  open: boolean;
  locale: Locale;
  account: CloudAccountState;
  coachSyncVersion: number;
  matches: MatchRecord[];
  mistakeCards: MistakeCard[];
  initialSelectedMatchId: string | null;
  initialTab?: HistoryModalTab;
  autoAnalyze: boolean;
  onClose: () => void;
  onMatchesChanged: () => void;
  onMistakeCardsChanged: (cards: MistakeCard[]) => void;
  onOpenAccount?: () => void;
  onCoachReportChanged?: () => void;
  onClearHistory: () => void;
  onApplyCoachAction?: (
    actionType: 'set_goal' | 'set_mode' | 'step_elo',
    payload: string
  ) => void;
  onLaunchScheduleDay?: (day: TrainingScheduleDay) => void;
  onLaunchSkillPrescription?: (prescription: SkillPrescription, dimensionId: SkillDimensionId) => void;
  onPracticeFenIn3D?: (fen: string, playerColor: 'w' | 'b', aiElo: number) => void;
  onAnalysisCompleted?: (matchId: string, result: MatchAnalysisResult) => void;
  onViewMatchAnalysis?: (matchId: string) => void;
}

const QUALITY_CLS: Record<MoveQuality, string> = {
  book: 'q-book',
  best: 'q-best',
  good: 'q-good',
  inaccuracy: 'q-inacc',
  mistake: 'q-mistake',
  blunder: 'q-blunder',
  miss: 'q-miss',
};

function formatDate(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export const HistoryAnalysisModal: React.FC<HistoryAnalysisModalProps> = ({
  open,
  locale,
  account,
  coachSyncVersion,
  matches,
  mistakeCards,
  initialSelectedMatchId,
  initialTab = 'history',
  autoAnalyze,
  onClose,
  onMatchesChanged,
  onMistakeCardsChanged,
  onOpenAccount,
  onCoachReportChanged,
  onClearHistory,
  onApplyCoachAction,
  onLaunchScheduleDay,
  onLaunchSkillPrescription,
  onPracticeFenIn3D,
  onAnalysisCompleted,
  onViewMatchAnalysis,
}) => {
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];
  const [tab, setTab] = useState<HistoryModalTab>(initialTab);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedMatchId);
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState<{ cur: number; total: number }>({ cur: 0, total: 0 });
  const [activePly, setActivePly] = useState<number>(0);
  const [moveFilter, setMoveFilter] = useState<'mine' | 'all'>('all');
  const [confirmClear, setConfirmClear] = useState(false);
  const [liveHint, setLiveHint] = useState<LivePositionHint | null>(null);
  const [liveHintLoading, setLiveHintLoading] = useState(false);
  const [replayNotice, setReplayNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const activeMoveRowRef = useRef<HTMLDivElement | null>(null);
  const liveHintCacheRef = useRef<Map<string, LivePositionHint>>(new Map());
  const importFileInputRef = useRef<HTMLInputElement | null>(null);

  const showReplayNotice = (kind: 'ok' | 'err', text: string) => {
    setReplayNotice({ kind, text });
    window.setTimeout(() => {
      setReplayNotice((curr) => (curr && curr.text === text ? null : curr));
    }, 3200);
  };

  const handleDownloadPgn = (m: MatchRecord) => {
    const pgn = buildPgnFromMatch(m);
    triggerTextDownload(buildReplayFilename(m, 'pgn'), pgn, 'application/x-chess-pgn;charset=utf-8');
  };

  const handleDownloadReplayJson = (m: MatchRecord) => {
    const json = serializeReplayJson(m);
    triggerTextDownload(buildReplayFilename(m, 'json'), json, 'application/json;charset=utf-8');
  };

  const handleCopyPgn = async (m: MatchRecord) => {
    const pgn = buildPgnFromMatch(m);
    try {
      await navigator.clipboard.writeText(pgn);
      showReplayNotice('ok', t.copiedPgnToast);
    } catch {
      handleDownloadPgn(m);
    }
  };

  const handleImportReplayFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportedReplay(text, file.name);
      if (!parsed.ok) {
        showReplayNotice('err', t.importReplayError);
        return;
      }
      saveMatchRecord(parsed.record);
      onMatchesChanged();
      setSelectedId(parsed.record.id);
      setActivePly(parsed.record.uciMoves.length);
      setTab('analysis');
      showReplayNotice('ok', t.importReplaySuccess);
    } catch {
      showReplayNotice('err', t.importReplayError);
    }
  };

  const selectedMatch = useMemo(
    () => matches.find((m) => m.id === selectedId) || matches[0] || null,
    [matches, selectedId]
  );

  const replayFrames = useMemo(
    () => (selectedMatch ? buildReplayTimeline(selectedMatch) : []),
    [selectedMatch]
  );

  const activeFrame = useMemo(
    () => replayFrames[Math.max(0, Math.min(replayFrames.length - 1, activePly))] || null,
    [replayFrames, activePly]
  );

  const prevFrame = useMemo(
    () => (activePly > 0 ? replayFrames[activePly - 1] || null : null),
    [replayFrames, activePly]
  );

  // Reset match selection and cached live hints whenever the active account changes
  useEffect(() => {
    liveHintCacheRef.current.clear();
    setLiveHint(null);
    setLiveHintLoading(false);
    setSelectedId(matches[0]?.id ?? null);
    setActivePly(matches[0]?.uciMoves?.length || 0);
  }, [account.authenticated, account.user?.id]);

  // Keep selectedId valid if matches list changes (e.g., cleared or hydrated)
  useEffect(() => {
    if (selectedId && !matches.some((m) => m.id === selectedId)) {
      setSelectedId(matches[0]?.id ?? null);
    }
  }, [matches, selectedId]);

  // Default to final move position whenever switching to a different match
  useEffect(() => {
    if (!selectedMatch) {
      setActivePly(0);
      return;
    }
    setActivePly(selectedMatch.uciMoves?.length || 0);
  }, [selectedMatch?.id]);

  // Keep active row visible inside the move-by-move scroll container
  useEffect(() => {
    if (tab !== 'analysis') return;
    activeMoveRowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activePly, tab]);

  // On-demand Stockfish evaluation for the currently selected ply (threat / best response arrow + live eval)
  useEffect(() => {
    if (!open || tab !== 'analysis' || !activeFrame) {
      setLiveHint(null);
      setLiveHintLoading(false);
      return;
    }
    const fen = activeFrame.fen;
    const cached = liveHintCacheRef.current.get(fen);
    if (cached) {
      setLiveHint(cached);
      setLiveHintLoading(false);
      return;
    }

    let cancelled = false;
    setLiveHint(null);
    setLiveHintLoading(true);
    const timer = window.setTimeout(() => {
      stockfishAgent
        .evaluatePositionLive(fen, 11, 220)
        .then((res) => {
          if (cancelled) return;
          setLiveHintLoading(false);
          if (!res) return;
          const cpWhite = activeFrame.turn === 'w' ? res.cp : -res.cp;
          const mateWhite =
            res.isMate && res.mateIn !== undefined
              ? activeFrame.turn === 'w'
                ? res.mateIn
                : -res.mateIn
              : undefined;
          const hint: LivePositionHint = {
            fen,
            cpWhite,
            isMate: res.isMate,
            mateWhite,
            bestMove: res.bestMove,
            pv: res.pv,
          };
          liveHintCacheRef.current.set(fen, hint);
          setLiveHint(hint);
        })
        .catch(() => {
          if (!cancelled) setLiveHintLoading(false);
        });
    }, 90);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, tab, activeFrame]);

  useEffect(() => {
    if (!open) {
      setConfirmClear(false);
      return;
    }
    if (initialTab === 'chesscom' || initialTab === 'mistakes' || initialTab === 'profile') {
      setTab(initialTab);
      return;
    }
    if (initialSelectedMatchId) {
      setSelectedId(initialSelectedMatchId);
      setTab('analysis');
    } else {
      setTab(initialTab);
      if (!selectedId && matches.length > 0) {
        setSelectedId(matches[0].id);
      }
    }
  }, [open, initialSelectedMatchId, initialTab, matches.length]);

  const runAnalysis = async (match: MatchRecord) => {
    if (analyzing) return;
    const expectedUserId = getActiveUserId();
    setAnalyzing(true);
    setProgress({ cur: 0, total: match.uciMoves.length });
    try {
      const result: MatchAnalysisResult = await analyzeMatchWithStockfish(match, (cur, total) => {
        setProgress({ cur, total });
      });
      // Do not write analysis into a different account if user switched/logged out mid-analysis
      if (getActiveUserId() !== expectedUserId) return;
      updateMatchAnalysis(match.id, result);
      onMatchesChanged();
      onAnalysisCompleted?.(match.id, result);
      const harvested = extractMistakeCardsFromMatch({ ...match, analysis: result });
      if (harvested.length > 0) {
        void addMistakeCards(harvested)
          .then((res) => {
            if (getActiveUserId() === expectedUserId) {
              onMistakeCardsChanged(res.cards);
            }
          })
          .catch(() => {});
      }
    } finally {
      setAnalyzing(false);
    }
  };

  useEffect(() => {
    if (open && tab === 'analysis' && selectedMatch?.analysis) {
      onViewMatchAnalysis?.(selectedMatch.id);
    }
  }, [open, tab, selectedMatch?.id, selectedMatch?.analysis, onViewMatchAnalysis]);

  useEffect(() => {
    if (open && autoAnalyze && selectedMatch && !selectedMatch.analysis && !analyzing) {
      setTab('analysis');
      runAnalysis(selectedMatch);
    }
  }, [open, autoAnalyze, selectedMatch?.id]);

  const analysis = selectedMatch?.analysis;
  const coaching = useMemo(
    () => (selectedMatch && analysis ? ensureCoachingReport(selectedMatch, analysis, locale) : null),
    [selectedMatch, analysis, locale]
  );

  const displayedMoves = useMemo(() => {
    if (!analysis || !selectedMatch) return [];
    if (moveFilter === 'mine') {
      return analysis.moves.filter((mv) => mv.side === selectedMatch.playerColor);
    }
    return analysis.moves;
  }, [analysis, selectedMatch, moveFilter]);

  const selectedMoveObj = useMemo(() => {
    if (!analysis || activePly <= 0) return null;
    return analysis.moves.find((m) => m.ply === activePly) || null;
  }, [analysis, activePly]);

  const prevAnalyzedMoveObj = useMemo(() => {
    if (!analysis || activePly <= 1) return null;
    return analysis.moves.find((m) => m.ply === activePly - 1) || null;
  }, [analysis, activePly]);

  const moveRationale = useMemo(() => {
    if (!activeFrame || !selectedMatch) return null;
    return buildMoveRationale({
      frame: activeFrame,
      prevFrame,
      analyzedMove: selectedMoveObj,
      prevAnalyzedMove: prevAnalyzedMoveObj,
      liveHint,
      playerColor: selectedMatch.playerColor,
      locale,
    });
  }, [activeFrame, prevFrame, selectedMoveObj, prevAnalyzedMoveObj, liveHint, selectedMatch, locale]);

  // Paired move rows for pre-analysis raw move list (1. e4 e5, 2. Nf3 Nc6 ...)
  const rawMovePairs = useMemo(() => {
    if (replayFrames.length <= 1) return [];
    const pairs: Array<{
      moveNumber: number;
      white?: (typeof replayFrames)[number];
      black?: (typeof replayFrames)[number];
    }> = [];
    for (let i = 1; i < replayFrames.length; i++) {
      const fr = replayFrames[i];
      const last = pairs[pairs.length - 1];
      if (fr.sideMoved === 'w') {
        pairs.push({ moveNumber: fr.moveNumber, white: fr });
      } else if (last && last.moveNumber === fr.moveNumber && !last.black) {
        last.black = fr;
      } else {
        pairs.push({ moveNumber: fr.moveNumber, black: fr });
      }
    }
    return pairs;
  }, [replayFrames]);

  if (!open) return null;

  const phaseMeta = [
    { key: 'opening' as const, label: t.phaseOpening },
    { key: 'middlegame' as const, label: t.phaseMiddlegame },
    { key: 'endgame' as const, label: t.phaseEndgame },
  ];

  // Build SVG Advantage Curve path with click-anywhere scrubbing & active playhead
  const curveSvg = (() => {
    if (!analysis || analysis.moves.length === 0) return null;
    const w = 520;
    const h = 110;
    const midY = h / 2;
    const pts = analysis.moves.map((mv, idx) => {
      const x =
        analysis.moves.length === 1
          ? w / 2
          : (idx / (analysis.moves.length - 1)) * (w - 16) + 8;
      const clamped = Math.max(-800, Math.min(800, mv.evalAfterWhiteCp));
      const y = midY - (clamped / 800) * (h * 0.42);
      return { x, y, mv };
    });
    const lineD = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
    const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${midY} L ${pts[0].x.toFixed(
      1
    )} ${midY} Z`;
    const activePt = pts.find((p) => p.mv.ply === activePly) || null;

    const handleCurveClick = (e: React.MouseEvent<SVGSVGElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;
      const relX = ((e.clientX - rect.left) / rect.width) * w;
      let best = pts[0];
      let bestDist = Math.abs(pts[0].x - relX);
      for (let i = 1; i < pts.length; i++) {
        const d = Math.abs(pts[i].x - relX);
        if (d < bestDist) {
          bestDist = d;
          best = pts[i];
        }
      }
      setActivePly(best.mv.ply);
    };

    return (
      <div className="analysis-chart-wrap">
        <div className="analysis-chart-head">
          <span>{t.chartTitle}</span>
          <span className="analysis-chart-sub">{t.chartSub}</span>
        </div>
        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="analysis-chart-svg"
          role="img"
          aria-label="Evaluation Graph"
          onClick={handleCurveClick}
          style={{ cursor: 'pointer' }}
        >
          <line
            x1={0}
            y1={midY}
            x2={w}
            y2={midY}
            stroke="rgba(212,175,55,0.28)"
            strokeDasharray="4 4"
          />
          <path d={areaD} fill="rgba(212,175,55,0.16)" />
          <path d={lineD} fill="none" stroke="#f5d76e" strokeWidth={2} />
          {activePt && (
            <line
              x1={activePt.x}
              y1={4}
              x2={activePt.x}
              y2={h - 4}
              stroke="rgba(245, 215, 110, 0.55)"
              strokeWidth={1.4}
              strokeDasharray="3 3"
            />
          )}
          {pts.map((p) => {
            const isCrit = p.mv.quality === 'blunder' || p.mv.quality === 'mistake';
            const isSel = activePly === p.mv.ply;
            if (!isCrit && !isSel && pts.length > 36) return null;
            return (
              <circle
                key={p.mv.ply}
                cx={p.x}
                cy={p.y}
                r={isSel ? 5.2 : isCrit ? 3.8 : 2.6}
                fill={
                  p.mv.quality === 'blunder'
                    ? '#e63946'
                    : p.mv.quality === 'mistake'
                    ? '#f59e0b'
                    : '#f5d76e'
                }
                stroke={isSel ? '#ffffff' : '#0c0f16'}
                strokeWidth={isSel ? 1.8 : 1.2}
                style={{ cursor: 'pointer' }}
                onClick={(ev) => {
                  ev.stopPropagation();
                  setActivePly(p.mv.ply);
                }}
              />
            );
          })}
        </svg>
      </div>
    );
  })();

  const winCount = matches.filter((m) => m.result === 'win').length;
  const drawCount = matches.filter((m) => m.result === 'draw').length;
  const lossCount = matches.filter((m) => m.result === 'loss').length;
  const streakStats = computeStreakStats(matches);
  const playerIsWhite = selectedMatch?.playerColor !== 'b';

  /**
   * Counts for one side of the stored analysis.
   *
   * `summary` is nested by colour; a record written before that shape (or a corrupted
   * one) has no entry, and reading `.best` off it blanked the whole review panel with
   * "Cannot read properties of undefined". Defaulting to zero keeps the panel usable
   * and only loses the breakdown.
   */
  const qualityCounts = (side: 'w' | 'b') => {
    const row = analysis?.summary?.[side] as Partial<Record<string, number>> | undefined;
    return {
      best: Number(row?.best ?? 0),
      mistake: Number(row?.mistake ?? 0),
      blunder: Number(row?.blunder ?? 0),
    };
  };

  const getModeLabel = (modeId: string) =>
    isEn ? TRAINING_MODE_EN[modeId]?.name || getTrainingMode(modeId).name : getTrainingMode(modeId).name;

  const getGoalLabel = (goalId?: string) => {
    if (!goalId || goalId === 'adaptive_mix') return null;
    const g = getTrainingGoal(goalId);
    return isEn ? TRAINING_GOAL_EN[g.id]?.name || g.englishName : g.name;
  };

  const getTcLabel = (tcId: string, fallback: string) =>
    isEn ? TIME_CONTROL_EN[tcId]?.label || fallback : fallback;

  const getTermLabel = (term: string) =>
    term === 'saved'
      ? t.termSaved
      : t.termination[term as keyof typeof t.termination] || term;

  const dueMistakeCount = mistakeCards.filter((c) => c.nextReviewAt <= Date.now()).length;

  return (
    <div className="modal-backdrop open" onClick={onClose}>
      <div
        className={`history-modal ${
          tab === 'analysis' || tab === 'mistakes' || tab === 'profile' ? 'is-analysis-wide' : ''
        }`}
        role="dialog"
        aria-label={t.modalTitle}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="history-modal-head">
          <div>
            <h2 className="history-modal-title">{t.modalTitle}</h2>
            <p className="history-modal-sub">
              {t.modalStats(matches.length, winCount, drawCount, lossCount)}
            </p>
            {matches.length > 0 && (
              <div className="streak-strip modal-streak-strip">
                {streakStats.currentType === 'win' && streakStats.currentCount > 0 ? (
                  <span className="streak-pill streak-win">
                    {t.winStreakBadge(streakStats.currentCount)}
                  </span>
                ) : streakStats.currentType === 'loss' && streakStats.currentCount > 0 ? (
                  <span className="streak-pill streak-loss">
                    {t.lossStreakBadge(streakStats.currentCount)}
                  </span>
                ) : (
                  <span className="streak-pill streak-neutral">{t.currentStreakNeutral}</span>
                )}
                {streakStats.bestWinStreak > 0 && (
                  <span className="streak-pill streak-best">
                    {t.bestStreakLabel(streakStats.bestWinStreak)}
                  </span>
                )}
                {streakStats.recentForm.length > 0 && (
                  <span className="streak-form-group" aria-label="Recent Form">
                    {streakStats.recentForm.map((res, idx) => (
                      <span
                        key={idx}
                        className={`streak-form-chip form-${res}`}
                        title={
                          res === 'win' ? t.resWin : res === 'draw' ? t.resDraw : t.resLoss
                        }
                      >
                        {isEn
                          ? res === 'win'
                            ? 'W'
                            : res === 'draw'
                            ? 'D'
                            : 'L'
                          : res === 'win'
                          ? '胜'
                          : res === 'draw'
                          ? '和'
                          : '负'}
                      </span>
                    ))}
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="history-tab-bar">
            <button
              type="button"
              className={`history-tab-btn ${tab === 'history' ? 'active' : ''}`}
              onClick={() => setTab('history')}
            >
              {t.tabHistory}
            </button>
            <button
              type="button"
              className={`history-tab-btn ${tab === 'analysis' ? 'active' : ''}`}
              onClick={() => setTab('analysis')}
              disabled={!selectedMatch}
            >
              {t.tabAnalysis}
            </button>
            <button
              type="button"
              className={`history-tab-btn ${tab === 'mistakes' ? 'active' : ''}`}
              onClick={() => setTab('mistakes')}
            >
              {t.tabMistakes}
              {dueMistakeCount > 0 ? ` (${dueMistakeCount})` : ''}
            </button>
            <button
              type="button"
              className={`history-tab-btn ${tab === 'profile' ? 'active' : ''}`}
              onClick={() => setTab('profile')}
            >
              {t.tabProfile}
            </button>
            <button
              type="button"
              className={`history-tab-btn ${tab === 'chesscom' ? 'active' : ''}`}
              onClick={() => setTab('chesscom')}
            >
              {t.tabChessCom}
            </button>
            <button
              type="button"
              className="sanctum-close-btn"
              onClick={onClose}
              aria-label={t.close}
            >
              ✕
            </button>
          </div>
        </div>

        <div className="history-modal-body">
          {tab === 'mistakes' ? (
            <MistakeVaultPanel
              key={account.authenticated && account.user ? `mv_${account.user.id}` : 'mv_guest'}
              cards={mistakeCards}
              records={matches}
              authenticated={account.authenticated}
              hasExternalAccount={Boolean(
                account.user?.chessComUsername || account.user?.lichessUsername
              )}
              locale={locale}
              onCardsUpdated={onMistakeCardsChanged}
              onPlayOutIn3D={onPracticeFenIn3D || (() => {})}
              onOpenAccount={onOpenAccount}
            />
          ) : tab === 'profile' ? (
            <SkillProfilePanel
              matches={matches}
              mistakeCards={mistakeCards}
              locale={locale}
              onOpenHistory={() => setTab('history')}
              onOpenMistakes={() => setTab('mistakes')}
              onLaunchPrescription={(prescription, dimId) => {
                if (prescription.kind === 'mistakes') {
                  setTab('mistakes');
                  return;
                }
                onLaunchSkillPrescription?.(prescription, dimId);
              }}
            />
          ) : tab === 'chesscom' ? (
            <ChessComCoachPanel
              key={account.authenticated && account.user ? `u_${account.user.id}` : 'guest'}
              locale={locale}
              account={account}
              syncVersion={coachSyncVersion}
              onCoachReportChanged={onCoachReportChanged}
              onLaunchScheduleDay={(day) => {
                onLaunchScheduleDay?.(day);
              }}
            />
          ) : tab === 'history' ? (
            <>
              <input
                ref={importFileInputRef}
                id="input-import-replay-file"
                type="file"
                accept=".pgn,.json,text/plain,application/json"
                style={{ display: 'none' }}
                onChange={handleImportReplayFile}
              />
              {replayNotice && (
                <div className={`replay-inline-notice ${replayNotice.kind}`} role="status">
                  {replayNotice.text}
                </div>
              )}
              {matches.length === 0 ? (
                <div className="history-empty">
                  <p>{t.emptyHistory}</p>
                  <p className="history-empty-sub">{t.emptyHistorySub}</p>
                  <div className="history-empty-actions">
                    <button
                      type="button"
                      id="btn-history-import-replay"
                      className="hud-btn"
                      onClick={() => importFileInputRef.current?.click()}
                    >
                      {t.importReplayBtn}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="history-list">
                    {matches.map((m) => {
                      const isSaved = m.termination === 'saved';
                      const resText = isSaved
                        ? t.resSaved
                        : m.result === 'win'
                        ? t.resWin
                        : m.result === 'draw'
                        ? t.resDraw
                        : t.resLoss;
                      const resCls = isSaved
                        ? 'res-saved'
                        : m.result === 'win'
                        ? 'res-win'
                        : m.result === 'draw'
                        ? 'res-draw'
                        : 'res-loss';
                      const modeName = getModeLabel(m.trainingMode);
                      const goalName = getGoalLabel(m.trainingGoal);
                      const openingLoc = localizeOpeningName(m.openingName, locale);
                      return (
                        <div
                          key={m.id}
                          className={`history-row ${selectedMatch?.id === m.id ? 'selected' : ''}`}
                          onClick={() => setSelectedId(m.id)}
                        >
                          <div className={`history-res-tag ${resCls}`}>{resText}</div>
                          <div className="history-row-main">
                            <div className="history-row-top">
                              <strong>
                                {m.savedLabel
                                  ? `${m.savedLabel} · `
                                  : ''}
                                {m.playerColor === 'w' ? t.asWhite : t.asBlack} vs ELO{' '}
                                {formatEloLabel(m.aiElo)} ({modeName}
                                {goalName ? ` · ${goalName}` : ''})
                              </strong>
                              <span className="history-row-date">{formatDate(m.timestamp)}</span>
                            </div>
                            <div className="history-row-meta">
                              <span>{getTermLabel(m.termination)}</span>
                              <span>·</span>
                              <span>{getTcLabel(m.timeControlId, m.timeControlLabel)}</span>
                              <span>·</span>
                              <span>
                                {Math.ceil(m.movesCount / 2)} {t.movesUnit}
                              </span>
                              {openingLoc && (
                                <>
                                  <span>·</span>
                                  <span className="history-opening">{openingLoc}</span>
                                </>
                              )}
                              {m.analysis && (
                                <>
                                  <span>·</span>
                                  <span className="history-acc-inline">
                                    {t.yourAccShort}{' '}
                                    {m.playerColor === 'w'
                                      ? m.analysis.whiteAccuracy
                                      : m.analysis.blackAccuracy}
                                    %
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                          <div className="history-row-actions">
                            <button
                              type="button"
                              className="history-export-btn"
                              title={t.exportReplayPgn}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDownloadPgn(m);
                              }}
                            >
                              PGN
                            </button>
                            <button
                              type="button"
                              className="history-analyze-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedId(m.id);
                                setTab('analysis');
                                if (!m.analysis) {
                                  runAnalysis(m);
                                }
                              }}
                            >
                              {m.analysis ? t.btnViewReview : t.btnStartReview}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="history-footer-bar">
                    <div className="history-footer-links">
                      <button
                        type="button"
                        id="btn-history-import-replay"
                        className="hud-btn"
                        onClick={() => importFileInputRef.current?.click()}
                      >
                        {t.importReplayBtn}
                      </button>
                      <a href="/report" className="hud-btn">
                        {t.weeklyReportBtn}
                      </a>
                      {account.authenticated && (
                        <a href="/api/user/matches/pgn" download className="hud-btn">
                          {t.exportPgnBtn}
                        </a>
                      )}
                    </div>
                    {confirmClear ? (
                      <div className="history-confirm-clear">
                        <span>{t.confirmClearText}</span>
                        <button
                          type="button"
                          className="hud-btn danger"
                          onClick={() => {
                            onClearHistory();
                            setConfirmClear(false);
                          }}
                        >
                          {t.confirmClearYes}
                        </button>
                        <button type="button" className="hud-btn" onClick={() => setConfirmClear(false)}>
                          {t.cancel}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="sanctum-link-btn"
                        onClick={() => setConfirmClear(true)}
                      >
                        {t.clearHistory}
                      </button>
                    )}
                  </div>
                </>
              )}
            </>
          ) : !selectedMatch ? (
            <div className="history-empty">{t.selectMatchFirst}</div>
          ) : (
            <div className="analysis-view">
              {replayNotice && (
                <div className={`replay-inline-notice ${replayNotice.kind}`} role="status">
                  {replayNotice.text}
                </div>
              )}
              <div className="analysis-match-banner">
                <div>
                  <strong>
                    {selectedMatch.savedLabel ? `${selectedMatch.savedLabel} · ` : ''}
                    {selectedMatch.playerColor === 'w' ? t.asWhite : t.asBlack} vs Stockfish ELO{' '}
                    {formatEloLabel(selectedMatch.aiElo)}
                  </strong>
                  <span className="analysis-banner-meta">
                    {getTermLabel(selectedMatch.termination)} ·{' '}
                    {getTcLabel(selectedMatch.timeControlId, selectedMatch.timeControlLabel)} ·{' '}
                    {localizeOpeningName(selectedMatch.openingName, locale) ||
                      getModeLabel(selectedMatch.trainingMode)}
                    {getGoalLabel(selectedMatch.trainingGoal)
                      ? ` · ${t.goalTagPrefix}${getGoalLabel(selectedMatch.trainingGoal)}`
                      : ''}
                  </span>
                </div>
                <div className="analysis-banner-actions">
                  <button
                    type="button"
                    id="btn-replay-copy-pgn"
                    className="hud-btn"
                    onClick={() => void handleCopyPgn(selectedMatch)}
                  >
                    {t.copyPgnBtn}
                  </button>
                  <button
                    type="button"
                    id="btn-replay-export-pgn"
                    className="hud-btn"
                    onClick={() => handleDownloadPgn(selectedMatch)}
                  >
                    {t.exportReplayPgn}
                  </button>
                  <button
                    type="button"
                    id="btn-replay-export-json"
                    className="hud-btn"
                    onClick={() => handleDownloadReplayJson(selectedMatch)}
                  >
                    {t.exportReplayJson}
                  </button>
                  <button
                    type="button"
                    className="history-analyze-btn"
                    disabled={analyzing || selectedMatch.uciMoves.length === 0}
                    onClick={() => runAnalysis(selectedMatch)}
                  >
                    {analyzing
                      ? t.analyzingBtn(progress.cur, progress.total)
                      : analysis
                      ? t.reanalyzeBtn
                      : t.startAnalyzeBtn}
                  </button>
                </div>
              </div>

              {analyzing && (
                <div className="analysis-progress-wrap">
                  <div className="analysis-progress-track">
                    <div
                      className="analysis-progress-fill"
                      style={{
                        width: `${
                          progress.total > 0 ? Math.round((progress.cur / progress.total) * 100) : 10
                        }%`,
                      }}
                    />
                  </div>
                  <div className="analysis-progress-text">
                    {t.analyzingProgress(progress.cur, progress.total)}
                  </div>
                </div>
              )}

              {/* Two-Column Review Workspace: Left Sticky 2D Board + Right Synced Record & Curves */}
              <div className="analysis-workspace">
                <div className="analysis-board-col">
                  <GameReviewBoard
                    match={selectedMatch}
                    frames={replayFrames}
                    activePly={activePly}
                    analyzedMove={selectedMoveObj}
                    liveHint={liveHint}
                    liveHintLoading={liveHintLoading}
                    rationale={moveRationale}
                    hasAnalysis={Boolean(analysis)}
                    locale={locale}
                    onChangePly={setActivePly}
                    onPracticeFenIn3D={onPracticeFenIn3D}
                  />
                </div>

                <div className="analysis-detail-col">
                  {/* Dynamic Selected Move Rationale & Threat Card (Works for Raw Moves & Analyzed Matches) */}
                  {moveRationale && (
                    <div className={`rb-rationale-card tone-${moveRationale.quality}`}>
                      <div className="rb-rationale-head">
                        <span className="rb-rationale-kicker">{t.reviewRationaleTitle}</span>
                        <span className={`rb-rationale-badge tone-${moveRationale.quality}`}>
                          {moveRationale.badgeLabel}
                        </span>
                        {moveRationale.evalDeltaText && (
                          <span className="rb-rationale-eval">{moveRationale.evalDeltaText}</span>
                        )}
                      </div>
                      <div className="rb-rationale-move">{moveRationale.headline}</div>
                      <p className="rb-rationale-body">{moveRationale.explanation}</p>
                      {moveRationale.threatSummary && (
                        <div className="rb-rationale-threat">
                          <span className="rb-legend-swatch swatch-threat" aria-hidden="true" />
                          <span>{moveRationale.threatSummary}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {!analysis && (
                    <>
                      <div className="review-inline-tip">
                        {selectedMatch.uciMoves.length === 0
                          ? t.noMovesToAnalyze
                          : t.reviewAnalyzeTipInline}
                      </div>

                      {rawMovePairs.length > 0 && (
                        <div className="raw-moves-card">
                          <div className="raw-moves-head">
                            <span className="raw-moves-title">
                              {t.reviewRawMovesTitle(selectedMatch.uciMoves.length)}
                            </span>
                            <span className="raw-moves-sub">{t.reviewRawMovesSub}</span>
                          </div>
                          <div className="raw-moves-list">
                            {rawMovePairs.map((pair) => (
                              <div key={pair.moveNumber} className="raw-move-pair">
                                <span className="raw-move-num">{pair.moveNumber}.</span>
                                {pair.white ? (
                                  <button
                                    type="button"
                                    className={`raw-move-btn ${
                                      activePly === pair.white.ply ? 'active' : ''
                                    }`}
                                    onClick={() => setActivePly(pair.white!.ply)}
                                  >
                                    {pair.white.displayMove}
                                  </button>
                                ) : (
                                  <span className="raw-move-empty">…</span>
                                )}
                                {pair.black ? (
                                  <button
                                    type="button"
                                    className={`raw-move-btn ${
                                      activePly === pair.black.ply ? 'active' : ''
                                    }`}
                                    onClick={() => setActivePly(pair.black!.ply)}
                                  >
                                    {pair.black.displayMove}
                                  </button>
                                ) : (
                                  <span className="raw-move-empty" />
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {analysis && coaching && (
                    <>
                      {/* Player vs AI Accuracy KPI Row */}
                      <div className="analysis-kpi-row">
                        <div className="analysis-kpi highlight-player">
                          <span className="analysis-kpi-label">
                            {t.yourAccuracy} ({playerIsWhite ? t.whiteSide : t.blackSide})
                          </span>
                          <span className="analysis-kpi-num">{coaching.playerAccuracy}%</span>
                          <span className="analysis-kpi-breakdown">
                            {t.kpiBreakdown(
                              qualityCounts(coaching.playerSide).best,
                              qualityCounts(coaching.playerSide).mistake,
                              qualityCounts(coaching.playerSide).blunder
                            )}
                          </span>
                        </div>
                        <div className="analysis-kpi">
                          <span className="analysis-kpi-label">
                            {t.aiAccuracy} ({playerIsWhite ? t.blackSide : t.whiteSide})
                          </span>
                          <span className="analysis-kpi-num">{coaching.opponentAccuracy}%</span>
                          <span className="analysis-kpi-breakdown">
                            {t.kpiBreakdown(
                              qualityCounts(playerIsWhite ? 'b' : 'w').best,
                              qualityCounts(playerIsWhite ? 'b' : 'w').mistake,
                              qualityCounts(playerIsWhite ? 'b' : 'w').blunder
                            )}
                          </span>
                        </div>
                      </div>

                      {curveSvg}

                      {/* Move-by-Move Review Table with My Moves / All Moves Filter */}
                      <div className="analysis-moves-table">
                        <div className="analysis-table-toolbar">
                          <span className="analysis-toolbar-label">
                            {t.tableTitle(displayedMoves.length)}
                          </span>
                          <div className="analysis-filter-group">
                            <button
                              type="button"
                              className={`analysis-filter-btn ${moveFilter === 'all' ? 'active' : ''}`}
                              onClick={() => setMoveFilter('all')}
                            >
                              {t.filterAll}
                            </button>
                            <button
                              type="button"
                              className={`analysis-filter-btn ${moveFilter === 'mine' ? 'active' : ''}`}
                              onClick={() => setMoveFilter('mine')}
                            >
                              {t.filterMine}
                            </button>
                          </div>
                        </div>

                        <div className="analysis-moves-head">
                          <span>{t.colMoveNum}</span>
                          <span>{t.colMove}</span>
                          <span>{t.colEval}</span>
                          <span>{t.colQuality}</span>
                          <span>{t.colBest}</span>
                        </div>
                        <div className="analysis-moves-scroll">
                          {displayedMoves.map((mv) => {
                            const qCls = QUALITY_CLS[mv.quality];
                            const isSel = activePly === mv.ply;
                            const isPlayer = mv.side === selectedMatch.playerColor;
                            return (
                              <div
                                key={mv.ply}
                                ref={isSel ? activeMoveRowRef : undefined}
                                className={`analysis-move-row ${isSel ? 'active' : ''}`}
                                onClick={() => setActivePly(mv.ply)}
                              >
                                <span className="am-num">
                                  {mv.moveNumber}. {isPlayer ? t.youTag : t.aiTag}
                                </span>
                                <span className="am-move">{mv.displayMove}</span>
                                <span className="am-eval">
                                  {formatEvalWhite(mv.evalAfterWhiteCp, mv.mateAfterWhite)}
                                </span>
                                <span className={`am-qual ${qCls}`}>{t.quality[mv.quality]}</span>
                                <span className="am-best">
                                  {mv.bestUci &&
                                  (mv.quality === 'inaccuracy' ||
                                    mv.quality === 'mistake' ||
                                    mv.quality === 'blunder')
                                    ? formatUciReadable(mv.bestUci)
                                    : '—'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Full-Width Coaching Insights Below Board Split */}
              {analysis && coaching && (
                <div className="analysis-coach-below">
                  {/* Key Player Turning Points */}
                  {coaching.keyMoments.length > 0 && (
                    <div className="coach-block">
                      <div className="coach-block-head">
                        <span className="coach-block-title">{t.keyMomentsTitle}</span>
                        <span className="coach-block-sub">{t.keyMomentsSub}</span>
                      </div>
                      <div className="coach-moments-grid">
                        {coaching.keyMoments.map((km) => {
                          const qCls = QUALITY_CLS[km.quality];
                          const isSel = activePly === km.ply;
                          return (
                            <button
                              key={km.ply}
                              type="button"
                              className={`coach-moment-card ${isSel ? 'active' : ''}`}
                              onClick={() => setActivePly(km.ply)}
                            >
                              <div className="coach-moment-top">
                                <span className={`coach-moment-head ${qCls}`}>{km.headline}</span>
                                <span className="coach-moment-moves">
                                  {t.youPlayed} <strong>{km.playedMove}</strong>
                                  {km.bestMove ? (
                                    <>
                                      {' '}
                                      · {t.recommended}{' '}
                                      <strong className="cm-best">{km.bestMove}</strong>
                                    </>
                                  ) : null}
                                </span>
                              </div>
                              <p className="coach-moment-desc">{km.explanation}</p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Coaching Headline Verdict + 3-Phase Accuracy Strip */}
                  <div className="coach-summary-card">
                    <div className="coach-verdict-row">
                      <span className="coach-verdict-kicker">{t.verdictKicker}</span>
                      <p className="coach-verdict-text">{coaching.headlineVerdict}</p>
                    </div>
                    <div className="coach-phase-grid">
                      {phaseMeta.map((pm) => {
                        const st = coaching.phases[pm.key];
                        const lowAcc = st.accuracy !== null && st.accuracy < 75;
                        return (
                          <div
                            key={pm.key}
                            className={`coach-phase-box ${lowAcc ? 'phase-warn' : ''}`}
                          >
                            <div className="coach-phase-head">
                              <span className="coach-phase-name">{pm.label}</span>
                            </div>
                            <div className="coach-phase-acc">
                              {st.accuracy !== null ? `${st.accuracy}%` : '—'}
                            </div>
                            <div className="coach-phase-meta">
                              {st.moves > 0
                                ? t.phaseStats(st.moves, st.mistakes, st.blunders)
                                : t.phaseNotReached}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Personalized Improvement Suggestions */}
                  {coaching.suggestions.length > 0 && (
                    <div className="coach-block">
                      <div className="coach-block-head">
                        <span className="coach-block-title">{t.suggestionsTitle}</span>
                        <span className="coach-block-sub">{t.suggestionsSub}</span>
                      </div>
                      <div className="coach-suggestions-list">
                        {coaching.suggestions.map((sug) => (
                          <div key={sug.id} className="coach-suggestion-card">
                            <div className="coach-sug-body">
                              <div className="coach-sug-title">{sug.title}</div>
                              <p className="coach-sug-detail">{sug.detail}</p>
                            </div>
                            {sug.actionLabel &&
                              sug.actionType &&
                              sug.actionPayload &&
                              onApplyCoachAction && (
                                <button
                                  type="button"
                                  className="coach-sug-cta"
                                  onClick={() => {
                                    onApplyCoachAction(sug.actionType!, sug.actionPayload!);
                                    onClose();
                                  }}
                                >
                                  {sug.actionLabel} →
                                </button>
                              )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
