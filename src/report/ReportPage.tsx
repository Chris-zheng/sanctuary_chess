// Weekly report page. Deliberately a separate entry from the 3D game: `main.tsx`
// loads this module lazily for /report, so reading a report never downloads
// three.js or the cathedral assets.
//
// Auth uses the same HttpOnly session cookie as the game (credentials: 'include'),
// with the CSRF header the API expects on mutations.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { buildPlanItemLaunchUrl } from '../../shared/launchIntent';
import LongitudinalPanel, { type LongitudinalDataDto } from './LongitudinalPanel';
import './report.css';

interface ReportListItem {
  weekStart: number;
  createdAt: number;
  headline: string;
  model: string | null;
  source: string;
}

interface PlanItemDto {
  id: string;
  position: number;
  kind: string;
  title: string;
  detail: string | null;
  targetRef: string | null;
  targetValue: number | null;
  status: 'pending' | 'done' | 'skipped';
  completedAt: number | null;
}

interface RecordBucket {
  games: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number | null;
}

interface FactsDto {
  totals: RecordBucket;
  byTimeClass: Array<RecordBucket & { timeClass: string }>;
  byColor: { white: RecordBucket; black: RecordBucket };
  rating: { first: number | null; last: number | null; delta: number | null; avgOpponent: number | null };
  openings: Array<RecordBucket & { key: string; label: string }>;
  recentForm: string[];
  bySource?: { chesscom: RecordBucket; lichess: RecordBucket };
  clockStats?: {
    gamesWithClock: number;
    avgSecondsPerMove: number | null;
    impulsiveMoves: number;
    impulsiveRate: number | null;
    timeTroubleGames: number;
    timeTroubleLossRate: number | null;
  };
  mistakes?: {
    harvestedCount: number;
    byPhase: { opening: number; middlegame: number; endgame: number };
    avgWinLossPct: number | null;
    dueCount: number;
    reviewedThisWeek: number;
  };
  /** Games played here against the engine — a separate population from chess.com / Lichess. */
  site: {
    games: number;
    wins: number;
    losses: number;
    draws: number;
    winRate: number | null;
    byColor: { white: RecordBucket; black: RecordBucket };
    byTimeControl: Array<RecordBucket & { timeControl: string }>;
    averageMoves: number | null;
    averageAiElo: number | null;
    recentForm: string[];
  };
}

interface ReportDto {
  headline: string;
  summary: string;
  strengths: Array<{ title: string; evidence: string }>;
  weaknesses: Array<{ title: string; evidence: string }>;
  trainingPlan: Array<{ kind: string; title: string; detail: string }>;
  encouragement: string;
}

interface ReportDetailDto {
  weekStart: number;
  createdAt: number;
  source: string;
  model: string | null;
  facts: FactsDto;
  report: ReportDto;
  planItems: PlanItemDto[];
}

class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'x-requested-with': 'WizardChess',
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  if (init.body) headers['content-type'] = 'application/json';

  const res = await fetch(path, { credentials: 'include', ...init, headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(res.status, body?.error ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

const WEEK_MS = 7 * 86_400_000;

function formatDate(ms: number): string {
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }).format(new Date(ms));
}

function formatWeek(start: number): string {
  return `${formatDate(start)} – ${formatDate(start + WEEK_MS - 86_400_000)}`;
}

function percent(rate: number | null): string {
  return rate === null ? '—' : `${Math.round(rate * 100)}%`;
}

function record(bucket: RecordBucket): string {
  return `${bucket.wins}胜 ${bucket.losses}负 ${bucket.draws}平`;
}

const ERROR_LABELS: Record<string, string> = {
  LLM_NOT_CONFIGURED: '服务端尚未配置模型 API Key，暂时无法生成周报。',
  INVALID_WEEK_START: '只能生成已结束的周。',
  REPORT_INVALID: '模型返回的内容不符合结构要求，已记录失败，请稍后重试。',
  LLM_REQUEST_FAILED: '模型服务调用失败，请稍后重试。',
  WEEKLY_GENERATE_FAILED: '生成失败，请查看服务端日志。',
};

export default function ReportPage() {
  const [list, setList] = useState<ReportListItem[] | null>(null);
  const [generationEnabled, setGenerationEnabled] = useState(false);
  const [selectedWeek, setSelectedWeek] = useState<number | null>(null);
  const [detail, setDetail] = useState<ReportDetailDto | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [syncingChessCom, setSyncingChessCom] = useState(false);
  const [syncingLichess, setSyncingLichess] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  const [longitudinal, setLongitudinal] = useState<LongitudinalDataDto | null>(null);

  const loadLongitudinal = useCallback(async () => {
    try {
      const data = await api<LongitudinalDataDto>('/api/user/weekly/longitudinal');
      setLongitudinal(data);
    } catch {
      // Non-fatal: individual report still renders even if longitudinal fails
    }
  }, []);

  const loadList = useCallback(async (preferWeek?: number) => {
    try {
      const data = await api<{ reports: ReportListItem[]; generationEnabled: boolean }>(
        '/api/user/weekly/reports'
      );
      setList(data.reports);
      setGenerationEnabled(data.generationEnabled);
      setUnauthorized(false);

      const target =
        preferWeek ?? (data.reports.length > 0 ? data.reports[0].weekStart : null);
      setSelectedWeek(target);
      void loadLongitudinal();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUnauthorized(true);
        setList([]);
        setLongitudinal(null);
        return;
      }
      setError('无法加载周报列表。');
      setList([]);
    }
  }, [loadLongitudinal]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedWeek === null) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    api<ReportDetailDto>(`/api/user/weekly/report?weekStart=${selectedWeek}`)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) setUnauthorized(true);
        else setError('无法加载该周报告。');
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedWeek]);

  const generate = useCallback(async () => {
    setGenerating(true);
    setError(null);
    setSyncNotice(null);
    try {
      const result = await api<{ weekStart: number }>('/api/user/weekly/generate', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await loadList(result.weekStart);
    } catch (err) {
      const code = err instanceof ApiError ? err.message : 'WEEKLY_GENERATE_FAILED';
      setError(ERROR_LABELS[code] ?? ERROR_LABELS.WEEKLY_GENERATE_FAILED);
    } finally {
      setGenerating(false);
    }
  }, [loadList]);

  const syncChessCom = useCallback(async () => {
    setSyncingChessCom(true);
    setError(null);
    setSyncNotice(null);
    try {
      const res = await api<{ fetched: number; inserted: number }>('/api/user/chesscom/sync', {
        method: 'POST',
      });
      setSyncNotice(
        res.inserted > 0
          ? `已从 Chess.com 同步 ${res.inserted} 盘新对局（共检索 ${res.fetched} 盘）。`
          : `Chess.com 对局已是最新（共检索 ${res.fetched} 盘）。`
      );
      void loadLongitudinal();
    } catch (err) {
      const code = err instanceof ApiError ? err.message : 'CHESSCOM_SYNC_FAILED';
      if (code === 'CHESSCOM_USERNAME_MISSING') {
        setError('请先在对局页的「账号与同步」中绑定你的 Chess.com 用户名。');
      } else if (code === 'CHESSCOM_USER_NOT_FOUND') {
        setError('未在 Chess.com 找到绑定的用户名，请检查账号设置。');
      } else if (code === 'CHESSCOM_RATE_LIMITED') {
        setError('Chess.com 请求过于频繁，请稍后再试。');
      } else {
        setError('同步 Chess.com 对局失败，请稍后重试。');
      }
    } finally {
      setSyncingChessCom(false);
    }
  }, [loadLongitudinal]);

  const syncLichess = useCallback(async () => {
    setSyncingLichess(true);
    setError(null);
    setSyncNotice(null);
    try {
      const res = await api<{ fetched: number; inserted: number }>('/api/user/lichess/sync', {
        method: 'POST',
      });
      setSyncNotice(
        res.inserted > 0
          ? `已从 Lichess 同步 ${res.inserted} 盘新对局（共检索 ${res.fetched} 盘）。`
          : `Lichess 对局已是最新（共检索 ${res.fetched} 盘）。`
      );
      void loadLongitudinal();
    } catch (err) {
      const code = err instanceof ApiError ? err.message : 'LICHESS_SYNC_FAILED';
      if (code === 'LICHESS_USERNAME_MISSING') {
        setError('请先在对局页的「账号与同步」中绑定你的 Lichess 用户名。');
      } else if (code === 'LICHESS_USER_NOT_FOUND') {
        setError('未在 Lichess 找到绑定的用户名，请检查账号设置。');
      } else if (code === 'LICHESS_RATE_LIMITED') {
        setError('Lichess 请求过于频繁，请稍后再试。');
      } else {
        setError('同步 Lichess 对局失败，请稍后重试。');
      }
    } finally {
      setSyncingLichess(false);
    }
  }, [loadLongitudinal]);

  const togglePlanItem = useCallback(
    async (item: PlanItemDto) => {
      const status = item.status === 'done' ? 'pending' : 'done';
      // Optimistic: the checkbox should respond immediately.
      setDetail((current) =>
        current
          ? {
              ...current,
              planItems: current.planItems.map((entry) =>
                entry.id === item.id ? { ...entry, status } : entry
              ),
            }
          : current
      );
      try {
        await api('/api/user/weekly/plan', {
          method: 'PATCH',
          body: JSON.stringify({ itemId: item.id, status }),
        });
      } catch {
        setError('保存计划状态失败。');
        // Revert on failure.
        setDetail((current) =>
          current
            ? {
                ...current,
                planItems: current.planItems.map((entry) =>
                  entry.id === item.id ? { ...entry, status: item.status } : entry
                ),
              }
            : current
        );
      }
    },
    []
  );

  const completed = useMemo(
    () => (detail ? detail.planItems.filter((item) => item.status === 'done').length : 0),
    [detail]
  );

  return (
    <div className="report-page">
      <header className="report-header">
        <div>
          <p className="report-eyebrow">SurvivalOS 巫师棋</p>
          <h1>每周教练报告</h1>
        </div>
        <div className="report-header-actions">
          {!unauthorized && (
            <>
              <button
                type="button"
                className="report-button"
                onClick={syncChessCom}
                disabled={syncingChessCom || syncingLichess || generating}
              >
                {syncingChessCom ? '同步中…' : '同步 Chess.com'}
              </button>
              <button
                type="button"
                className="report-button"
                onClick={syncLichess}
                disabled={syncingLichess || syncingChessCom || generating}
              >
                {syncingLichess ? '同步中…' : '同步 Lichess'}
              </button>
              <a className="report-button" href="/api/user/matches/pgn" download>
                导出站内棋谱 (PGN)
              </a>
            </>
          )}
          {generationEnabled && !unauthorized && (
            <button
              type="button"
              className="report-button primary"
              onClick={generate}
              disabled={generating || syncingChessCom || syncingLichess}
            >
              {generating ? '生成中…' : '生成上一周报告'}
            </button>
          )}
          <a className="report-button" href="/">
            返回对局
          </a>
        </div>
      </header>

      {unauthorized && (
        <section className="report-card report-state">
          <h2>需要先登录</h2>
          <p>周报绑定在你的账号上。请先在对局页登录，再回到这里。</p>
          <a className="report-button primary" href="/">
            去对局页登录
          </a>
        </section>
      )}

      {!unauthorized && syncNotice && (
        <p className="report-state" role="status">
          {syncNotice}
        </p>
      )}

      {!unauthorized && error && (
        <p className="report-alert" role="alert">
          {error}
        </p>
      )}

      {!unauthorized && list === null && (
        <p className="report-state" role="status">
          正在加载…
        </p>
      )}

      {!unauthorized && longitudinal && (
        <LongitudinalPanel data={longitudinal} selectedWeekStart={selectedWeek} />
      )}

      {!unauthorized && list !== null && list.length === 0 && (
        <section className="report-card report-state">
          <h2>还没有周报</h2>
          <p>
            {generationEnabled
              ? '生成上一周的周报，会结合你在 Chess.com / Lichess 的实战对局、用时纪律与错题复盘数据，给出优势、短板和下周计划。'
              : '服务端还没有配置模型 API Key，因此暂时无法生成周报。'}
          </p>
          {generationEnabled && (
            <button
              type="button"
              className="report-button primary"
              onClick={generate}
              disabled={generating}
            >
              {generating ? '生成中…' : '生成上一周报告'}
            </button>
          )}
        </section>
      )}

      {!unauthorized && list !== null && list.length > 0 && (
        <div className="report-layout">
          <aside className="report-sidebar">
            <h2>历史</h2>
            <ul className="report-week-list">
              {list.map((entry) => (
                <li key={entry.weekStart}>
                  <button
                    type="button"
                    className={
                      entry.weekStart === selectedWeek ? 'report-week active' : 'report-week'
                    }
                    onClick={() => setSelectedWeek(entry.weekStart)}
                    aria-current={entry.weekStart === selectedWeek ? 'true' : undefined}
                  >
                    <span className="report-week-range">{formatWeek(entry.weekStart)}</span>
                    <span className="report-week-headline">{entry.headline || '（无标题）'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          <main className="report-main">
            {loadingDetail && <p className="report-state">正在加载报告…</p>}

            {!loadingDetail && detail && (
              <>
                <section className="report-card report-summary">
                  <div className="report-summary-head">
                    <h2>{detail.report.headline}</h2>
                    <span className="report-badge">{formatWeek(detail.weekStart)}</span>
                  </div>
                  <p>{detail.report.summary}</p>
                  {detail.report.encouragement && (
                    <p className="report-encouragement">{detail.report.encouragement}</p>
                  )}
                </section>

                <section className="report-facts">
                  <div className="report-fact">
                    <span className="report-fact-label">
                      {detail.facts.bySource && detail.facts.bySource.lichess.games > 0
                        ? `实战对局 (C:${detail.facts.bySource.chesscom.games} · L:${detail.facts.bySource.lichess.games})`
                        : 'chess.com 对局'}
                    </span>
                    <strong>{detail.facts.totals.games}</strong>
                  </div>
                  <div className="report-fact">
                    <span className="report-fact-label">胜率</span>
                    <strong>{percent(detail.facts.totals.winRate)}</strong>
                  </div>
                  <div className="report-fact">
                    <span className="report-fact-label">战绩</span>
                    <strong>{record(detail.facts.totals)}</strong>
                  </div>
                  <div className="report-fact">
                    <span className="report-fact-label">等级分</span>
                    <strong>
                      {detail.facts.rating.delta === null
                        ? '—'
                        : `${detail.facts.rating.delta > 0 ? '+' : ''}${detail.facts.rating.delta}`}
                    </strong>
                  </div>
                  <div className="report-fact">
                    <span className="report-fact-label">对手均分</span>
                    <strong>{detail.facts.rating.avgOpponent ?? '—'}</strong>
                  </div>
                  <div className="report-fact">
                    <span className="report-fact-label">近期</span>
                    <strong className="report-form">{detail.facts.recentForm.join(' ') || '—'}</strong>
                  </div>
                </section>

                {detail.facts.site.games > 0 && (
                  <section className="report-card">
                    <div className="report-plan-head">
                      <h3>站内对局</h3>
                      <a
                        className="report-button"
                        href={`/api/user/matches/pgn?from=${detail.weekStart}&to=${detail.weekStart + WEEK_MS}`}
                        download
                      >
                        下载棋谱 (PGN)
                      </a>
                    </div>
                    <p className="report-muted">
                      在本站与引擎下的对局，与 chess.com 数据分开统计，不合并计算。
                    </p>
                    <div className="report-facts" style={{ marginTop: 12 }}>
                      <div className="report-fact">
                        <span className="report-fact-label">对局</span>
                        <strong>{detail.facts.site.games}</strong>
                      </div>
                      <div className="report-fact">
                        <span className="report-fact-label">胜率</span>
                        <strong>{percent(detail.facts.site.winRate)}</strong>
                      </div>
                      <div className="report-fact">
                        <span className="report-fact-label">平均手数</span>
                        <strong>{detail.facts.site.averageMoves ?? '—'}</strong>
                      </div>
                      <div className="report-fact">
                        <span className="report-fact-label">平均引擎等级</span>
                        <strong>{detail.facts.site.averageAiElo ?? '—'}</strong>
                      </div>
                    </div>
                  </section>
                )}

                {((detail.facts.clockStats && detail.facts.clockStats.gamesWithClock > 0) ||
                  (detail.facts.mistakes &&
                    (detail.facts.mistakes.harvestedCount > 0 ||
                      detail.facts.mistakes.dueCount > 0 ||
                      detail.facts.mistakes.reviewedThisWeek > 0))) && (
                  <section className="report-card">
                    <h3>用时纪律与错题复盘指标</h3>
                    <p className="report-muted">
                      基于 Chess.com / Lichess PGN 时钟标签与个人错题本（SM-2 间隔重复）统计。
                    </p>
                    <div className="report-facts" style={{ marginTop: 12 }}>
                      {detail.facts.clockStats && detail.facts.clockStats.gamesWithClock > 0 && (
                        <>
                          <div className="report-fact">
                            <span className="report-fact-label">平均每步耗时</span>
                            <strong>
                              {detail.facts.clockStats.avgSecondsPerMove !== null
                                ? `${detail.facts.clockStats.avgSecondsPerMove.toFixed(1)} 秒`
                                : '—'}
                            </strong>
                          </div>
                          <div className="report-fact">
                            <span className="report-fact-label">冲动走子占比 (&lt;3秒)</span>
                            <strong>{percent(detail.facts.clockStats.impulsiveRate)}</strong>
                          </div>
                          <div className="report-fact">
                            <span className="report-fact-label">读秒危局 (&lt;30秒)</span>
                            <strong>
                              {detail.facts.clockStats.timeTroubleGames} 盘
                              {detail.facts.clockStats.timeTroubleGames > 0 &&
                              detail.facts.clockStats.timeTroubleLossRate !== null
                                ? ` · 败率 ${percent(detail.facts.clockStats.timeTroubleLossRate)}`
                                : ''}
                            </strong>
                          </div>
                        </>
                      )}
                      {detail.facts.mistakes &&
                        (detail.facts.mistakes.harvestedCount > 0 ||
                          detail.facts.mistakes.dueCount > 0 ||
                          detail.facts.mistakes.reviewedThisWeek > 0) && (
                          <>
                            <div className="report-fact">
                              <span className="report-fact-label">本周入库错题</span>
                              <strong>{detail.facts.mistakes.harvestedCount}</strong>
                            </div>
                            <div className="report-fact">
                              <span className="report-fact-label">阶段分布 (开/中/残)</span>
                              <strong>
                                {detail.facts.mistakes.byPhase.opening} /{' '}
                                {detail.facts.mistakes.byPhase.middlegame} /{' '}
                                {detail.facts.mistakes.byPhase.endgame}
                              </strong>
                            </div>
                            <div className="report-fact">
                              <span className="report-fact-label">错题本待复习 / 本周已练</span>
                              <strong>
                                {detail.facts.mistakes.dueCount} /{' '}
                                {detail.facts.mistakes.reviewedThisWeek}
                              </strong>
                            </div>
                          </>
                        )}
                    </div>
                  </section>
                )}

                <div className="report-columns">
                  <section className="report-card">
                    <h3>优势</h3>
                    {detail.report.strengths.length === 0 ? (
                      <p className="report-muted">本周没有足够数据。</p>
                    ) : (
                      <ul className="report-list">
                        {detail.report.strengths.map((item) => (
                          <li key={item.title}>
                            <strong>{item.title}</strong>
                            <span>{item.evidence}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="report-card">
                    <h3>短板</h3>
                    {detail.report.weaknesses.length === 0 ? (
                      <p className="report-muted">本周没有足够数据。</p>
                    ) : (
                      <ul className="report-list">
                        {detail.report.weaknesses.map((item) => (
                          <li key={item.title}>
                            <strong>{item.title}</strong>
                            <span>{item.evidence}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>

                <section className="report-card">
                  <div className="report-plan-head">
                    <h3>下周训练计划</h3>
                    <span className="report-badge">
                      {completed}/{detail.planItems.length} 已完成
                    </span>
                  </div>
                  <ul className="report-plan">
                    {detail.planItems.map((item) => {
                      const launch = buildPlanItemLaunchUrl(item);
                      return (
                        <li key={item.id} className={item.status === 'done' ? 'done' : ''}>
                          <label>
                            <input
                              type="checkbox"
                              checked={item.status === 'done'}
                              onChange={() => void togglePlanItem(item)}
                              aria-label={`标记完成：${item.title}`}
                            />
                            <span className="report-plan-body">
                              <strong>{item.title}</strong>
                              {item.detail && <span>{item.detail}</span>}
                              <span className="report-plan-kind">{item.kind}</span>
                            </span>
                          </label>
                          <a className="report-plan-launch" href={launch.url}>
                            {launch.labelZh} →
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </section>

                <section className="report-card">
                  <h3>数据明细</h3>
                  <div className="report-tables">
                    <table>
                      <caption>按时间档</caption>
                      <thead>
                        <tr>
                          <th scope="col">时限</th>
                          <th scope="col">对局</th>
                          <th scope="col">胜率</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.facts.byTimeClass.map((bucket) => (
                          <tr key={bucket.timeClass}>
                            <td>{bucket.timeClass}</td>
                            <td>{bucket.games}</td>
                            <td>{percent(bucket.winRate)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    <table>
                      <caption>按开局</caption>
                      <thead>
                        <tr>
                          <th scope="col">开局</th>
                          <th scope="col">对局</th>
                          <th scope="col">胜率</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.facts.openings.length === 0 ? (
                          <tr>
                            <td colSpan={3}>本周无对局</td>
                          </tr>
                        ) : (
                          detail.facts.openings.map((bucket) => (
                            <tr key={bucket.key}>
                              <td>{bucket.label}</td>
                              <td>{bucket.games}</td>
                              <td>{percent(bucket.winRate)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </>
            )}
          </main>
        </div>
      )}
    </div>
  );
}
