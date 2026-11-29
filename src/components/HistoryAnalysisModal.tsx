import React, { useEffect, useMemo, useState } from 'react';
import {
  MatchAnalysisResult,
  MatchRecord,
  MoveQuality,
  computeStreakStats,
  updateMatchAnalysis,
} from '../data/matchRecords';
import {
  analyzeMatchWithStockfish,
  ensureCoachingReport,
  formatEvalWhite,
  formatUciReadable,
} from '../ai/postGameAnalyzer';
import { getTrainingGoal, getTrainingMode } from '../ai/trainingData';
import {
  Locale,
  TIME_CONTROL_EN,
  TRAINING_GOAL_EN,
  TRAINING_MODE_EN,
  UI_TEXT,
  localizeOpeningName,
} from '../i18n/locale';
import { ChessComCoachPanel } from './ChessComCoachPanel';
import type { TrainingScheduleDay } from '../ai/chessComCoach';

export type HistoryModalTab = 'history' | 'analysis' | 'chesscom';

interface HistoryAnalysisModalProps {
  open: boolean;
  locale: Locale;
  matches: MatchRecord[];
  initialSelectedMatchId: string | null;
  initialTab?: HistoryModalTab;
  autoAnalyze: boolean;
  onClose: () => void;
  onMatchesChanged: () => void;
  onClearHistory: () => void;
  onApplyCoachAction?: (
    actionType: 'set_goal' | 'set_mode' | 'step_elo',
    payload: string
  ) => void;
  onLaunchScheduleDay?: (day: TrainingScheduleDay) => void;
}

const QUALITY_CLS: Record<MoveQuality, string> = {
  best: 'q-best',
  good: 'q-good',
  inaccuracy: 'q-inacc',
  mistake: 'q-mistake',
  blunder: 'q-blunder',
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
  matches,
  initialSelectedMatchId,
  initialTab = 'history',
  autoAnalyze,
  onClose,
  onMatchesChanged,
  onClearHistory,
  onApplyCoachAction,
  onLaunchScheduleDay,
}) => {
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];
  const [tab, setTab] = useState<HistoryModalTab>(initialTab);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedMatchId);
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState<{ cur: number; total: number }>({ cur: 0, total: 0 });
  const [activePly, setActivePly] = useState<number | null>(null);
  const [moveFilter, setMoveFilter] = useState<'mine' | 'all'>('mine');
  const [confirmClear, setConfirmClear] = useState(false);

  const selectedMatch = useMemo(
    () => matches.find((m) => m.id === selectedId) || matches[0] || null,
    [matches, selectedId]
  );

  useEffect(() => {
    if (!open) {
      setConfirmClear(false);
      return;
    }
    if (initialTab === 'chesscom') {
      setTab('chesscom');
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
    setAnalyzing(true);
    setProgress({ cur: 0, total: match.uciMoves.length });
    setActivePly(null);
    try {
      const result: MatchAnalysisResult = await analyzeMatchWithStockfish(match, (cur, total) => {
        setProgress({ cur, total });
      });
      updateMatchAnalysis(match.id, result);
      onMatchesChanged();
    } finally {
      setAnalyzing(false);
    }
  };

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
    if (!analysis || activePly === null) return null;
    return analysis.moves.find((m) => m.ply === activePly) || null;
  }, [analysis, activePly]);

  if (!open) return null;

  const phaseMeta = [
    { key: 'opening' as const, label: t.phaseOpening },
    { key: 'middlegame' as const, label: t.phaseMiddlegame },
    { key: 'endgame' as const, label: t.phaseEndgame },
  ];

  // Build SVG Advantage Curve path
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

    return (
      <div className="analysis-chart-wrap">
        <div className="analysis-chart-head">
          <span>{t.chartTitle}</span>
          <span className="analysis-chart-sub">{t.chartSub}</span>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} className="analysis-chart-svg" role="img" aria-label="Evaluation Graph">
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
          {pts.map((p) => {
            const isCrit = p.mv.quality === 'blunder' || p.mv.quality === 'mistake';
            const isSel = activePly === p.mv.ply;
            if (!isCrit && !isSel && pts.length > 36) return null;
            return (
              <circle
                key={p.mv.ply}
                cx={p.x}
                cy={p.y}
                r={isSel ? 5 : isCrit ? 3.8 : 2.6}
                fill={
                  p.mv.quality === 'blunder'
                    ? '#e63946'
                    : p.mv.quality === 'mistake'
                    ? '#f59e0b'
                    : '#f5d76e'
                }
                stroke="#0c0f16"
                strokeWidth={1.2}
                style={{ cursor: 'pointer' }}
                onClick={() => setActivePly(p.mv.ply)}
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
    t.termination[term as keyof typeof t.termination] || term;

  return (
    <div className="modal-backdrop open" onClick={onClose}>
      <div
        className="history-modal"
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
          {tab === 'chesscom' ? (
            <ChessComCoachPanel
              locale={locale}
              onLaunchScheduleDay={(day) => {
                onLaunchScheduleDay?.(day);
              }}
            />
          ) : tab === 'history' ? (
            matches.length === 0 ? (
              <div className="history-empty">
                <p>{t.emptyHistory}</p>
                <p className="history-empty-sub">{t.emptyHistorySub}</p>
              </div>
            ) : (
              <>
                <div className="history-list">
                  {matches.map((m) => {
                    const resText =
                      m.result === 'win' ? t.resWin : m.result === 'draw' ? t.resDraw : t.resLoss;
                    const resCls =
                      m.result === 'win' ? 'res-win' : m.result === 'draw' ? 'res-draw' : 'res-loss';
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
                              {m.playerColor === 'w' ? t.asWhite : t.asBlack} vs ELO{' '}
                              {m.aiElo >= 2500 ? '2500+' : m.aiElo} ({modeName}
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
                    );
                  })}
                </div>
                <div className="history-footer-bar">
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
            )
          ) : !selectedMatch ? (
            <div className="history-empty">{t.selectMatchFirst}</div>
          ) : (
            <div className="analysis-view">
              <div className="analysis-match-banner">
                <div>
                  <strong>
                    {selectedMatch.playerColor === 'w' ? t.asWhite : t.asBlack} vs Stockfish ELO{' '}
                    {selectedMatch.aiElo >= 2500 ? '2500+' : selectedMatch.aiElo}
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

              {!analyzing && !analysis && (
                <div className="history-empty">
                  <p>
                    {selectedMatch.uciMoves.length === 0
                      ? t.noMovesToAnalyze
                      : t.clickToAnalyzeHint}
                  </p>
                </div>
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
                          analysis.summary[coaching.playerSide].best,
                          analysis.summary[coaching.playerSide].mistake,
                          analysis.summary[coaching.playerSide].blunder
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
                          analysis.summary[playerIsWhite ? 'b' : 'w'].best,
                          analysis.summary[playerIsWhite ? 'b' : 'w'].mistake,
                          analysis.summary[playerIsWhite ? 'b' : 'w'].blunder
                        )}
                      </span>
                    </div>
                  </div>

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
                          className={`analysis-filter-btn ${moveFilter === 'mine' ? 'active' : ''}`}
                          onClick={() => setMoveFilter('mine')}
                        >
                          {t.filterMine}
                        </button>
                        <button
                          type="button"
                          className={`analysis-filter-btn ${moveFilter === 'all' ? 'active' : ''}`}
                          onClick={() => setMoveFilter('all')}
                        >
                          {t.filterAll}
                        </button>
                      </div>
                    </div>

                    {selectedMoveObj && (
                      <div className="analysis-selected-note">
                        <span className="asn-move">
                          {t.movePrefix(selectedMoveObj.moveNumber)} (
                          {selectedMoveObj.side === selectedMatch.playerColor ? t.youTag : t.aiTag}{' '}
                          · {selectedMoveObj.displayMove})
                        </span>
                        <span className="asn-text">
                          {isEn
                            ? selectedMoveObj.bestUci
                              ? t.defaultRecNote(formatUciReadable(selectedMoveObj.bestUci))
                              : t.defaultBestNote
                            : selectedMoveObj.coachNote ||
                              (selectedMoveObj.bestUci
                                ? t.defaultRecNote(formatUciReadable(selectedMoveObj.bestUci))
                                : t.defaultBestNote)}
                        </span>
                      </div>
                    )}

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
          )}
        </div>
      </div>
    </div>
  );
};
