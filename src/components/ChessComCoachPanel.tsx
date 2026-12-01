import React, { useEffect, useRef, useState } from 'react';
import {
  type ChessComCoachReport,
  type ChessComTimeClass,
  type TrainingScheduleDay,
  buildCoachPlan,
  fetchChessComLast30Days,
  formatChessComError,
  loadSavedCoachReport,
  runStockfishBatchAudit,
  saveCoachReport,
} from '../ai/chessComCoach';
import {
  type CloudAccountState,
  type WeeklyReportSummaryItem,
  fetchWeeklyReportSummary,
  getActiveUserId,
  syncChessComFromServer,
} from '../data/cloudAccount';
import { type Locale, UI_TEXT } from '../i18n/locale';

interface ChessComCoachPanelProps {
  locale: Locale;
  account: CloudAccountState;
  syncVersion: number;
  onCoachReportChanged?: () => void;
  onLaunchScheduleDay: (day: TrainingScheduleDay) => void;
}

function resolveScopedReport(account: CloudAccountState): {
  report: ChessComCoachReport | null;
  usernameInput: string;
  timeClass: ChessComTimeClass;
} {
  const saved = loadSavedCoachReport();
  const boundId = account.authenticated
    ? (account.user?.chessComUsername || '').trim().toLowerCase()
    : '';
  if (
    saved &&
    (!boundId || saved.username.trim().toLowerCase() === boundId)
  ) {
    return {
      report: saved,
      usernameInput: boundId || saved.username || '',
      timeClass: saved.timeClassFilter || 'all',
    };
  }
  return {
    report: null,
    usernameInput: boundId || '',
    timeClass: 'all',
  };
}

export const ChessComCoachPanel: React.FC<ChessComCoachPanelProps> = ({
  locale,
  account,
  syncVersion,
  onCoachReportChanged,
  onLaunchScheduleDay,
}) => {
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];

  const initial = resolveScopedReport(account);
  const [report, setReport] = useState<ChessComCoachReport | null>(initial.report);
  const [usernameInput, setUsernameInput] = useState<string>(initial.usernameInput);
  const [timeClass, setTimeClass] = useState<ChessComTimeClass>(initial.timeClass);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [serverSyncNote, setServerSyncNote] = useState<string | null>(null);
  const [weeklyReports, setWeeklyReports] = useState<WeeklyReportSummaryItem[]>([]);

  const [auditing, setAuditing] = useState(false);
  const [auditProgress, setAuditProgress] = useState({ g: 0, tg: 0, p: 0, tp: 0 });
  const cancelSignalRef = useRef<{ cancelled: boolean }>({ cancelled: false });

  // Immediately switch Chess.com report, input, and cancel in-flight audit whenever
  // the user logs in, logs out, switches accounts, or changes their bound Chess.com ID.
  useEffect(() => {
    cancelSignalRef.current.cancelled = true;
    setAuditing(false);
    setSyncing(false);
    setErrorMsg(null);
    setServerSyncNote(null);
    const next = resolveScopedReport(account);
    setReport(next.report);
    setUsernameInput(next.usernameInput);
    setTimeClass(next.timeClass);
  }, [account.authenticated, account.user?.id, account.user?.chessComUsername, syncVersion]);

  useEffect(() => {
    if (!account.authenticated || !account.user) {
      setWeeklyReports([]);
      return;
    }
    let cancelled = false;
    fetchWeeklyReportSummary()
      .then((res) => {
        if (!cancelled) setWeeklyReports(res.reports || []);
      })
      .catch(() => {
        if (!cancelled) setWeeklyReports([]);
      });
    return () => {
      cancelled = true;
    };
  }, [account.authenticated, account.user?.id, syncVersion]);

  const handleSync = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (syncing || auditing) return;
    const expectedUserId = getActiveUserId();
    setErrorMsg(null);
    setServerSyncNote(null);
    setSyncing(true);
    try {
      const { games, stats } = await fetchChessComLast30Days(usernameInput, timeClass);
      // Guard against account switch or logout while request was in flight
      if (getActiveUserId() !== expectedUserId) return;
      const { recommendations, schedule } = buildCoachPlan(stats, null);
      const nextReport: ChessComCoachReport = {
        ownerUserId: expectedUserId ?? undefined,
        username: stats.username.trim().toLowerCase(),
        generatedAt: Date.now(),
        timeClassFilter: timeClass,
        stats,
        audit: null,
        recommendations,
        schedule,
        recentGames: games,
      };
      setReport(nextReport);
      setUsernameInput(nextReport.username);
      saveCoachReport(nextReport);
      onCoachReportChanged?.();

      // Unify browser coach with server weekly report archive: trigger server-side
      // ingest in the background so /report always has fresh Chess.com games.
      if (expectedUserId) {
        window.setTimeout(() => {
          if (getActiveUserId() !== expectedUserId) return;
          syncChessComFromServer()
            .then((summary) => {
              if (getActiveUserId() === expectedUserId) {
                setServerSyncNote(t.weeklySyncServerDone(summary.inserted));
              }
            })
            .catch(() => {
              // Non-blocking: local 30-day report is already ready.
            });
        }, 350);
      }
    } catch (err: any) {
      if (getActiveUserId() !== expectedUserId) return;
      const code = typeof err?.message === 'string' ? err.message : 'NETWORK_ERROR';
      setErrorMsg(formatChessComError(code, locale));
    } finally {
      if (getActiveUserId() === expectedUserId) {
        setSyncing(false);
      }
    }
  };

  const handleRunAudit = async () => {
    if (!report || auditing || syncing) return;
    const expectedUserId = getActiveUserId();
    const expectedReportUsername = report.username;
    setAuditing(true);
    setErrorMsg(null);
    cancelSignalRef.current = { cancelled: false };
    setAuditProgress({ g: 1, tg: Math.min(6, report.recentGames.length), p: 0, tp: 40 });
    try {
      const audit = await runStockfishBatchAudit(
        report.recentGames,
        6,
        (g, tg, p, tp) => setAuditProgress({ g, tg, p, tp }),
        cancelSignalRef.current
      );
      if (cancelSignalRef.current.cancelled || getActiveUserId() !== expectedUserId) return;
      if (audit.totalPlayerPlies > 0 && report.username === expectedReportUsername) {
        const { recommendations, schedule } = buildCoachPlan(report.stats, audit);
        // Preserve already-completed checkboxes by day number
        const completedSet = new Set(
          report.schedule.filter((d) => d.completed).map((d) => d.day)
        );
        const mergedSchedule = schedule.map((d) => ({
          ...d,
          completed: completedSet.has(d.day),
        }));
        const updated: ChessComCoachReport = {
          ...report,
          ownerUserId: expectedUserId ?? undefined,
          audit,
          recommendations,
          schedule: mergedSchedule,
        };
        setReport(updated);
        saveCoachReport(updated);
        onCoachReportChanged?.();
      }
    } finally {
      if (getActiveUserId() === expectedUserId) {
        setAuditing(false);
      }
    }
  };

  const handleToggleDayDone = (dayNum: number) => {
    if (!report) return;
    const nextSchedule = report.schedule.map((d) =>
      d.day === dayNum ? { ...d, completed: !d.completed } : d
    );
    const updated: ChessComCoachReport = {
      ...report,
      ownerUserId: getActiveUserId() ?? undefined,
      schedule: nextSchedule,
    };
    setReport(updated);
    saveCoachReport(updated);
    onCoachReportChanged?.();
  };

  const completedDays = report ? report.schedule.filter((d) => d.completed).length : 0;

  const filterOptions: Array<{ id: ChessComTimeClass; label: string }> = [
    { id: 'all', label: t.chessComFilterAll },
    { id: 'rapid', label: t.chessComFilterRapid },
    { id: 'blitz', label: t.chessComFilterBlitz },
    { id: 'bullet', label: t.chessComFilterBullet },
  ];

  const boundChessComId = account.authenticated ? account.user?.chessComUsername || '' : '';

  return (
    <div className="chesscom-wrap">
      <div className="chesscom-account-strip">
        {account.authenticated && account.user ? (
          <>
            <span className="chesscom-account-badge">
              {isEn ? `Account: ${account.user.username}` : `当前账号：${account.user.username}`}
            </span>
            <span className="chesscom-account-meta">
              {boundChessComId
                ? isEn
                  ? `Linked Chess.com: ${boundChessComId} · Private to your account`
                  : `已绑定 Chess.com：${boundChessComId} · 仅本账号可见`
                : isEn
                ? 'Syncing below will link your Chess.com ID to this account'
                : '下方拉取后将自动绑定至当前账号并私有同步'}
            </span>
          </>
        ) : (
          <>
            <span className="chesscom-account-badge is-guest">
              {isEn ? 'Guest Mode (Local Only)' : '访客模式（仅本地）'}
            </span>
            <span className="chesscom-account-meta">
              {isEn
                ? 'Sign in to isolate and sync your personal Chess.com training plan.'
                : '登录账号后可专属绑定并云端隔离保存个人 Chess.com 训练建议。'}
            </span>
          </>
        )}
      </div>

      {/* Weekly AI Report & PGN Pipeline Bridge */}
      <div className="weekly-bridge-strip">
        <div className="weekly-bridge-copy">
          <strong className="weekly-bridge-title">{t.weeklyBridgeTitle}</strong>
          <span className="weekly-bridge-desc">
            {!account.authenticated
              ? t.weeklyBridgeSignedOut
              : weeklyReports.length > 0
              ? t.weeklyBridgeLatest(weeklyReports.length, weeklyReports[0].headline)
              : t.weeklyBridgeEmpty}
          </span>
          {serverSyncNote && <span className="weekly-bridge-sync-note">{serverSyncNote}</span>}
        </div>
        <a href="/report" className="hud-btn primary weekly-bridge-btn">
          {t.weeklyBridgeOpenBtn}
        </a>
      </div>

      <form className="chesscom-search-card" onSubmit={handleSync}>
        <div className="chesscom-search-head">{t.chessComTitle}</div>
        <div className="chesscom-search-row">
          <input
            type="text"
            className="chesscom-input"
            value={usernameInput}
            onChange={(e) => setUsernameInput(e.target.value)}
            placeholder={t.chessComPlaceholder}
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="submit"
            className="hud-btn primary chesscom-sync-btn"
            disabled={syncing || auditing || usernameInput.trim().length < 3}
          >
            {syncing ? t.chessComSyncing : t.chessComSyncBtn}
          </button>
        </div>

        <div className="chesscom-filter-row" role="group" aria-label="Time Control Filter">
          {filterOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`chesscom-filter-btn ${timeClass === opt.id ? 'active' : ''}`}
              onClick={() => setTimeClass(opt.id)}
              disabled={syncing || auditing}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {errorMsg && <div className="chesscom-error">{errorMsg}</div>}
      </form>

      {!report ? (
        <div className="chesscom-empty">{t.chessComEmptyHint}</div>
      ) : (
        <>
          {/* 30-Day Profile KPI Row */}
          <div className="chesscom-kpi-grid">
            <div className="chesscom-kpi-card">
              <span className="chesscom-kpi-label">{t.chessComStatsGames}</span>
              <strong className="chesscom-kpi-val">{report.stats.totalGames}</strong>
              <span className="chesscom-kpi-sub">
                {report.stats.wins}W / {report.stats.draws}D / {report.stats.losses}L
              </span>
            </div>
            <div className="chesscom-kpi-card">
              <span className="chesscom-kpi-label">{t.chessComStatsWinRate}</span>
              <strong className="chesscom-kpi-val">{report.stats.winRate}%</strong>
              <span className="chesscom-kpi-sub">
                ♔ {report.stats.whiteWinRate}% · ♚ {report.stats.blackWinRate}%
              </span>
            </div>
            <div className="chesscom-kpi-card">
              <span className="chesscom-kpi-label">{t.chessComStatsRating}</span>
              <strong className="chesscom-kpi-val">{report.stats.latestRating}</strong>
              <span
                className={`chesscom-kpi-sub ${
                  report.stats.ratingDelta > 0
                    ? 'delta-up'
                    : report.stats.ratingDelta < 0
                    ? 'delta-down'
                    : ''
                }`}
              >
                30d {report.stats.ratingDelta >= 0 ? `+${report.stats.ratingDelta}` : report.stats.ratingDelta}
              </span>
            </div>
            <div className="chesscom-kpi-card">
              <span className="chesscom-kpi-label">{t.chessComStatsTimeout}</span>
              <strong className="chesscom-kpi-val">{report.stats.timeoutLossRate}%</strong>
              <span className="chesscom-kpi-sub">
                {report.stats.timeoutLosses} / {report.stats.losses}
              </span>
            </div>
          </div>

          {/* Deep Stockfish Sampled Audit Strip */}
          <div className="chesscom-audit-bar">
            {auditing ? (
              <div className="chesscom-audit-running">
                <div className="chesscom-audit-text">
                  {t.chessComAuditing(
                    auditProgress.g,
                    auditProgress.tg,
                    auditProgress.p,
                    auditProgress.tp
                  )}
                </div>
                <button
                  type="button"
                  className="hud-btn danger"
                  onClick={() => {
                    cancelSignalRef.current.cancelled = true;
                  }}
                >
                  {t.chessComCancelAudit}
                </button>
              </div>
            ) : report.audit ? (
              <div className="chesscom-audit-result">
                <div className="chesscom-audit-head">
                  <strong>
                    {t.chessComAuditSummary} ({report.audit.auditedGamesCount}{' '}
                    {isEn ? 'games' : '盘'})
                  </strong>
                  <button
                    type="button"
                    className="hud-btn"
                    onClick={handleRunAudit}
                    disabled={syncing}
                  >
                    {t.reanalyzeBtn}
                  </button>
                </div>
                <div className="chesscom-phase-row">
                  <div className="chesscom-phase-box">
                    <span>{isEn ? 'Overall' : '综合准确度'}</span>
                    <strong>{report.audit.overallAccuracy}%</strong>
                  </div>
                  <div className="chesscom-phase-box">
                    <span>{t.phaseOpening}</span>
                    <strong>
                      {report.audit.phaseAccuracy.opening.moves > 0
                        ? `${report.audit.phaseAccuracy.opening.accuracy}%`
                        : '—'}
                    </strong>
                  </div>
                  <div className="chesscom-phase-box">
                    <span>{t.phaseMiddlegame}</span>
                    <strong>
                      {report.audit.phaseAccuracy.middlegame.moves > 0
                        ? `${report.audit.phaseAccuracy.middlegame.accuracy}%`
                        : '—'}
                    </strong>
                  </div>
                  <div className="chesscom-phase-box">
                    <span>{t.phaseEndgame}</span>
                    <strong>
                      {report.audit.phaseAccuracy.endgame.moves > 0
                        ? `${report.audit.phaseAccuracy.endgame.accuracy}%`
                        : '—'}
                    </strong>
                  </div>
                  <div className="chesscom-phase-box">
                    <span>{isEn ? 'Blunders/G' : '场均大漏着'}</span>
                    <strong>{report.audit.blundersPerGame}</strong>
                  </div>
                </div>
              </div>
            ) : (
              <div className="chesscom-audit-cta">
                <span className="chesscom-audit-desc">
                  {isEn
                    ? 'Want Opening / Middlegame / Endgame engine precision? Run an offline Stockfish audit on 6 key games from this month.'
                    : '想精准定位开局 / 中局 / 残局失分阶段？可调用本地 Stockfish 引擎对近 30 天最具代表性的 6 盘对局进行深度扫描。'}
                </span>
                <button
                  type="button"
                  className="hud-btn primary"
                  onClick={handleRunAudit}
                  disabled={syncing}
                >
                  {t.chessComRunAuditBtn}
                </button>
              </div>
            )}
          </div>

          {/* Weakest Openings */}
          {report.stats.weakestOpenings.length > 0 && (
            <div className="chesscom-section">
              <div className="chesscom-section-head">
                <h4>{t.chessComWeakOpenings}</h4>
              </div>
              <div className="chesscom-openings-list">
                {report.stats.weakestOpenings.map((op, i) => (
                  <div key={`${op.color}-${op.name}-${i}`} className="chesscom-opening-row">
                    <span className={`chesscom-color-tag side-${op.color}`}>
                      {op.color === 'w' ? (isEn ? 'W' : '白') : isEn ? 'B' : '黑'}
                    </span>
                    <div className="chesscom-opening-main">
                      <span className="chesscom-opening-name">{op.name}</span>
                      <span className="chesscom-opening-meta">
                        {op.eco} · {op.games} {isEn ? 'games' : '盘'} ({op.wins}W/{op.draws}D/{op.losses}L)
                      </span>
                    </div>
                    <span
                      className={`chesscom-opening-wr ${
                        op.winRate < 45 ? 'wr-low' : op.winRate >= 55 ? 'wr-high' : ''
                      }`}
                    >
                      {op.winRate}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Personalized Diagnosis & Advice */}
          <div className="chesscom-section">
            <div className="chesscom-section-head">
              <h4>{t.chessComRecsTitle}</h4>
            </div>
            <div className="chesscom-recs-list">
              {report.recommendations.map((rec) => (
                <div key={rec.id} className={`chesscom-rec-card sev-${rec.severity}`}>
                  <div className="chesscom-rec-title">{isEn ? rec.titleEn : rec.titleZh}</div>
                  <div className="chesscom-rec-detail">{isEn ? rec.detailEn : rec.detailZh}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Customized 7-Day Actionable Training Schedule */}
          <div className="chesscom-section">
            <div className="chesscom-section-head">
              <div>
                <h4>{t.chessComScheduleTitle}</h4>
                <span className="chesscom-section-sub">{t.chessComScheduleSub}</span>
              </div>
              <span className="chesscom-progress-pill">
                {completedDays} / {report.schedule.length}
              </span>
            </div>

            <div className="chesscom-schedule-grid">
              {report.schedule.map((day) => (
                <div
                  key={day.day}
                  className={`chesscom-day-card ${day.completed ? 'is-done' : ''}`}
                >
                  <div className="chesscom-day-top">
                    <span className="chesscom-day-badge">{t.chessComDayPrefix(day.day)}</span>
                    <span className="chesscom-day-dur">
                      {day.durationMin} {t.chessComMinUnit}
                    </span>
                  </div>
                  <div className="chesscom-day-title">{isEn ? day.titleEn : day.titleZh}</div>
                  <div className="chesscom-day-focus">{isEn ? day.focusEn : day.focusZh}</div>
                  <p className="chesscom-day-detail">
                    {isEn ? day.goalDetailEn : day.goalDetailZh}
                  </p>
                  <div className="chesscom-day-actions">
                    <button
                      type="button"
                      className="hud-btn primary chesscom-launch-btn"
                      onClick={() => onLaunchScheduleDay(day)}
                    >
                      {t.chessComStartDay}
                    </button>
                    <button
                      type="button"
                      className={`hud-btn chesscom-check-btn ${day.completed ? 'active' : ''}`}
                      onClick={() => handleToggleDayDone(day.day)}
                    >
                      {day.completed ? `✓ ${t.chessComDayDone}` : t.chessComDayMark}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
