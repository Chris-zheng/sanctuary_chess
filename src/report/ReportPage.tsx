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

type ReportLocale = 'zh' | 'en';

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
const LOCALE_STORAGE_KEY = 'wizard_chess_locale';

function readInitialLocale(): ReportLocale {
  try {
    const stored = globalThis.localStorage?.getItem(LOCALE_STORAGE_KEY);
    if (stored === 'en' || stored === 'zh') return stored;
  } catch {
    // ignore storage access errors
  }
  return 'zh';
}

function formatDate(ms: number, locale: ReportLocale): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'zh-CN', {
    month: locale === 'en' ? 'short' : 'numeric',
    day: 'numeric',
  }).format(new Date(ms));
}

function formatWeek(start: number, locale: ReportLocale): string {
  return `${formatDate(start, locale)} – ${formatDate(start + WEEK_MS - 86_400_000, locale)}`;
}

function percent(rate: number | null): string {
  return rate === null ? '—' : `${Math.round(rate * 100)}%`;
}

function formatRecord(bucket: RecordBucket, locale: ReportLocale): string {
  return locale === 'en'
    ? `${bucket.wins}W ${bucket.losses}L ${bucket.draws}D`
    : `${bucket.wins}胜 ${bucket.losses}负 ${bucket.draws}平`;
}

function getErrorLabel(code: string, locale: ReportLocale): string {
  const isEn = locale === 'en';
  switch (code) {
    case 'LLM_NOT_CONFIGURED':
      return isEn
        ? 'No model API key is configured on the server yet.'
        : '服务端尚未配置模型 API Key，暂时无法生成周报。';
    case 'INVALID_WEEK_START':
      return isEn ? 'Only completed weeks can be generated.' : '只能生成已结束的周。';
    case 'REPORT_INVALID':
      return isEn
        ? 'The model output did not match the expected structure. Please retry shortly.'
        : '模型返回的内容不符合结构要求，已记录失败，请稍后重试。';
    case 'LLM_REQUEST_FAILED':
      return isEn ? 'Model request failed. Please try again shortly.' : '模型服务调用失败，请稍后重试。';
    case 'EMAIL_NOT_CONFIGURED':
      return isEn
        ? 'Email delivery is not configured on the server yet.'
        : '服务端尚未配置邮件推送服务（EMAIL_API_KEY），暂时无法发送邮件周报。';
    case 'EMAIL_SEND_FAILED':
      return isEn ? 'Failed to send digest email. Please try again later.' : '邮件发送失败，请稍后重试。';
    default:
      return isEn ? 'Request failed. Please check server logs.' : '操作失败，请稍后重试。';
  }
}

export default function ReportPage() {
  const [locale, setLocale] = useState<ReportLocale>(readInitialLocale);
  const [list, setList] = useState<ReportListItem[] | null>(null);
  const [generationEnabled, setGenerationEnabled] = useState(false);
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [selectedWeek, setSelectedWeek] = useState<number | null>(null);
  const [detail, setDetail] = useState<ReportDetailDto | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [syncingChessCom, setSyncingChessCom] = useState(false);
  const [syncingLichess, setSyncingLichess] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  const [longitudinal, setLongitudinal] = useState<LongitudinalDataDto | null>(null);

  const isEn = locale === 'en';

  const switchLocale = useCallback((next: ReportLocale) => {
    setLocale(next);
    try {
      globalThis.localStorage?.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const loadLongitudinal = useCallback(async () => {
    try {
      const data = await api<LongitudinalDataDto>('/api/user/weekly/longitudinal');
      setLongitudinal(data);
    } catch {
      // Non-fatal: individual report still renders even if longitudinal fails
    }
  }, []);

  const loadList = useCallback(
    async (preferWeek?: number) => {
      try {
        const data = await api<{
          reports: ReportListItem[];
          generationEnabled: boolean;
          emailEnabled?: boolean;
        }>('/api/user/weekly/reports');
        setList(data.reports);
        setGenerationEnabled(Boolean(data.generationEnabled));
        setEmailEnabled(Boolean(data.emailEnabled));
        setUnauthorized(false);

        const target =
          preferWeek ?? (data.reports.length > 0 ? data.reports[0].weekStart : null);
        setSelectedWeek(target);
        void loadLongitudinal();

        // Sync UI chrome language with saved account preference if no explicit local override
        api<{ locale?: string }>('/api/user/preferences')
          .then((prefs) => {
            if (prefs?.locale === 'en' || prefs?.locale === 'zh') {
              try {
                if (!globalThis.localStorage?.getItem(LOCALE_STORAGE_KEY)) {
                  setLocale(prefs.locale);
                }
              } catch {
                setLocale(prefs.locale);
              }
            }
          })
          .catch(() => {});
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setUnauthorized(true);
          setList([]);
          setLongitudinal(null);
          return;
        }
        setError(locale === 'en' ? 'Unable to load weekly reports.' : '无法加载周报列表。');
        setList([]);
      }
    },
    [loadLongitudinal, locale]
  );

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
        else setError(isEn ? 'Unable to load this week’s report.' : '无法加载该周报告。');
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedWeek, isEn]);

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
      setError(getErrorLabel(code, locale));
    } finally {
      setGenerating(false);
    }
  }, [loadList, locale]);

  const sendDigestEmail = useCallback(async () => {
    if (!detail || sendingEmail) return;
    setSendingEmail(true);
    setError(null);
    setSyncNotice(null);
    try {
      const res = await api<{ ok: boolean; sentTo: string }>('/api/user/weekly/email', {
        method: 'POST',
        body: JSON.stringify({ weekStart: detail.weekStart }),
      });
      setSyncNotice(
        isEn
          ? `Weekly digest emailed to ${res.sentTo}.`
          : `已将本周教练周报发送至邮箱 ${res.sentTo}。`
      );
    } catch (err) {
      const code = err instanceof ApiError ? err.message : 'EMAIL_SEND_FAILED';
      setError(getErrorLabel(code, locale));
    } finally {
      setSendingEmail(false);
    }
  }, [detail, sendingEmail, isEn, locale]);

  const copyMarkdownSummary = useCallback(async () => {
    if (!detail) return;
    const weekLabel = formatWeek(detail.weekStart, locale);
    const lines = [
      `# ${detail.report.headline} (${weekLabel})`,
      '',
      detail.report.summary,
      '',
      isEn
        ? `- External Games: ${detail.facts.totals.games} (${formatRecord(detail.facts.totals, locale)}, Win Rate ${percent(detail.facts.totals.winRate)})`
        : `- 实战对局：${detail.facts.totals.games} 盘（${formatRecord(detail.facts.totals, locale)}，胜率 ${percent(detail.facts.totals.winRate)}）`,
      isEn ? '## Next Week Training Plan' : '## 下周训练计划',
      ...detail.planItems.map(
        (item, idx) =>
          `${idx + 1}. [${item.status === 'done' ? 'x' : ' '}] ${item.title}${item.detail ? ` — ${item.detail}` : ''}`
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 2400);
    } catch {
      setError(isEn ? 'Clipboard copy failed.' : '复制到剪贴板失败。');
    }
  }, [detail, isEn, locale]);

  const syncChessCom = useCallback(async () => {
    setSyncingChessCom(true);
    setError(null);
    setSyncNotice(null);
    try {
      const res = await api<{ fetched: number; inserted: number }>('/api/user/chesscom/sync', {
        method: 'POST',
      });
      setSyncNotice(
        isEn
          ? res.inserted > 0
            ? `Synced ${res.inserted} new Chess.com game(s) (${res.fetched} fetched).`
            : `Chess.com archive is up to date (${res.fetched} fetched).`
          : res.inserted > 0
          ? `已从 Chess.com 同步 ${res.inserted} 盘新对局（共检索 ${res.fetched} 盘）。`
          : `Chess.com 对局已是最新（共检索 ${res.fetched} 盘）。`
      );
      void loadLongitudinal();
    } catch (err) {
      const code = err instanceof ApiError ? err.message : 'CHESSCOM_SYNC_FAILED';
      if (code === 'CHESSCOM_USERNAME_MISSING') {
        setError(
          isEn
            ? 'Bind your Chess.com username under Account & Sync on the board page first.'
            : '请先在对局页的「账号与同步」中绑定你的 Chess.com 用户名。'
        );
      } else if (code === 'CHESSCOM_USER_NOT_FOUND') {
        setError(
          isEn
            ? 'Bound Chess.com username was not found. Check your account settings.'
            : '未在 Chess.com 找到绑定的用户名，请检查账号设置。'
        );
      } else if (code === 'CHESSCOM_RATE_LIMITED') {
        setError(isEn ? 'Chess.com rate-limited the request. Try again shortly.' : 'Chess.com 请求过于频繁，请稍后再试。');
      } else {
        setError(isEn ? 'Failed to sync Chess.com games.' : '同步 Chess.com 对局失败，请稍后重试。');
      }
    } finally {
      setSyncingChessCom(false);
    }
  }, [loadLongitudinal, isEn]);

  const syncLichess = useCallback(async () => {
    setSyncingLichess(true);
    setError(null);
    setSyncNotice(null);
    try {
      const res = await api<{ fetched: number; inserted: number }>('/api/user/lichess/sync', {
        method: 'POST',
      });
      setSyncNotice(
        isEn
          ? res.inserted > 0
            ? `Synced ${res.inserted} new Lichess game(s) (${res.fetched} fetched).`
            : `Lichess archive is up to date (${res.fetched} fetched).`
          : res.inserted > 0
          ? `已从 Lichess 同步 ${res.inserted} 盘新对局（共检索 ${res.fetched} 盘）。`
          : `Lichess 对局已是最新（共检索 ${res.fetched} 盘）。`
      );
      void loadLongitudinal();
    } catch (err) {
      const code = err instanceof ApiError ? err.message : 'LICHESS_SYNC_FAILED';
      if (code === 'LICHESS_USERNAME_MISSING') {
        setError(
          isEn
            ? 'Bind your Lichess username under Account & Sync on the board page first.'
            : '请先在对局页的「账号与同步」中绑定你的 Lichess 用户名。'
        );
      } else if (code === 'LICHESS_USER_NOT_FOUND') {
        setError(
          isEn
            ? 'Bound Lichess username was not found. Check your account settings.'
            : '未在 Lichess 找到绑定的用户名，请检查账号设置。'
        );
      } else if (code === 'LICHESS_RATE_LIMITED') {
        setError(isEn ? 'Lichess rate-limited the request. Try again shortly.' : 'Lichess 请求过于频繁，请稍后再试。');
      } else {
        setError(isEn ? 'Failed to sync Lichess games.' : '同步 Lichess 对局失败，请稍后重试。');
      }
    } finally {
      setSyncingLichess(false);
    }
  }, [loadLongitudinal, isEn]);

  const togglePlanItem = useCallback(
    async (item: PlanItemDto) => {
      const status = item.status === 'done' ? 'pending' : 'done';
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
        setError(isEn ? 'Failed to save plan item status.' : '保存计划状态失败。');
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
    [isEn]
  );

  const completed = useMemo(
    () => (detail ? detail.planItems.filter((item) => item.status === 'done').length : 0),
    [detail]
  );

  return (
    <div className="report-page">
      <header className="report-header">
        <div>
          <p className="report-eyebrow">
            {isEn ? 'SurvivalOS Wizard Chess' : 'SurvivalOS 巫师棋'}
          </p>
          <h1>{isEn ? 'Weekly Coach Report' : '每周教练报告'}</h1>
        </div>
        <div className="report-header-actions no-print">
          <div className="report-locale-toggle" role="group" aria-label={isEn ? 'Language' : '界面语言'}>
            <button
              type="button"
              className={locale === 'zh' ? 'active' : ''}
              onClick={() => switchLocale('zh')}
            >
              中文
            </button>
            <button
              type="button"
              className={locale === 'en' ? 'active' : ''}
              onClick={() => switchLocale('en')}
            >
              EN
            </button>
          </div>
          {!unauthorized && (
            <>
              <button
                type="button"
                className="report-button"
                onClick={syncChessCom}
                disabled={syncingChessCom || syncingLichess || generating}
              >
                {syncingChessCom
                  ? isEn
                    ? 'Syncing…'
                    : '同步中…'
                  : isEn
                  ? 'Sync Chess.com'
                  : '同步 Chess.com'}
              </button>
              <button
                type="button"
                className="report-button"
                onClick={syncLichess}
                disabled={syncingLichess || syncingChessCom || generating}
              >
                {syncingLichess
                  ? isEn
                    ? 'Syncing…'
                    : '同步中…'
                  : isEn
                  ? 'Sync Lichess'
                  : '同步 Lichess'}
              </button>
              <a className="report-button" href="/api/user/matches/pgn" download>
                {isEn ? 'Export PGN' : '导出站内棋谱 (PGN)'}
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
              {generating
                ? isEn
                  ? 'Generating…'
                  : '生成中…'
                : isEn
                ? 'Generate Last Week'
                : '生成上一周报告'}
            </button>
          )}
          <a className="report-button" href="/">
            {isEn ? 'Back to Board' : '返回对局'}
          </a>
        </div>
      </header>

      {unauthorized && (
        <section className="report-card report-state">
          <h2>{isEn ? 'Sign in required' : '需要先登录'}</h2>
          <p>
            {isEn
              ? 'Weekly coach reports are linked to your cloud account. Sign in on the board page first.'
              : '周报绑定在你的账号上。请先在对局页登录，再回到这里。'}
          </p>
          <a className="report-button primary" href="/">
            {isEn ? 'Go to Board to Sign In' : '去对局页登录'}
          </a>
        </section>
      )}

      {!unauthorized && syncNotice && (
        <p className="report-notice" role="status">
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
          {isEn ? 'Loading…' : '正在加载…'}
        </p>
      )}

      {!unauthorized && longitudinal && (
        <LongitudinalPanel
          data={longitudinal}
          selectedWeekStart={selectedWeek}
          locale={locale}
          onSelectWeek={(wk) => setSelectedWeek(wk)}
        />
      )}

      {!unauthorized && list !== null && list.length === 0 && (
        <section className="report-card report-state">
          <h2>{isEn ? 'No weekly reports yet' : '还没有周报'}</h2>
          <p>
            {generationEnabled
              ? isEn
                ? 'Generate last week’s report to synthesize your Chess.com / Lichess games, clock discipline, and Blunder Vault reviews into a concrete training plan.'
                : '生成上一周的周报，会结合你在 Chess.com / Lichess 的实战对局、用时纪律与错题复盘数据，给出优势、短板和下周计划。'
              : isEn
              ? 'No model API key is configured on the server yet.'
              : '服务端还没有配置模型 API Key，因此暂时无法生成周报。'}
          </p>
          {generationEnabled && (
            <button
              type="button"
              className="report-button primary"
              onClick={generate}
              disabled={generating}
            >
              {generating
                ? isEn
                  ? 'Generating…'
                  : '生成中…'
                : isEn
                ? 'Generate Last Week'
                : '生成上一周报告'}
            </button>
          )}
        </section>
      )}

      {!unauthorized && list !== null && list.length > 0 && (
        <div className="report-layout">
          <aside className="report-sidebar no-print">
            <h2>{isEn ? 'History' : '历史周报'}</h2>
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
                    <span className="report-week-range">{formatWeek(entry.weekStart, locale)}</span>
                    <span className="report-week-headline">
                      {entry.headline || (isEn ? '(Untitled)' : '（无标题）')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          <main className="report-main">
            {loadingDetail && (
              <p className="report-state">{isEn ? 'Loading report…' : '正在加载报告…'}</p>
            )}

            {!loadingDetail && detail && (
              <>
                <section className="report-card report-summary">
                  <div className="report-summary-head">
                    <div>
                      <p className="report-meta-line">
                        <span>{formatWeek(detail.weekStart, locale)}</span>
                        {detail.model && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{detail.model}</span>
                          </>
                        )}
                      </p>
                      <h2>{detail.report.headline}</h2>
                    </div>
                    <div className="report-dossier-actions no-print">
                      {emailEnabled && (
                        <button
                          type="button"
                          id="btn-send-weekly-email"
                          className="report-utility-btn"
                          onClick={sendDigestEmail}
                          disabled={sendingEmail}
                        >
                          {sendingEmail
                            ? isEn
                              ? 'Sending…'
                              : '发送中…'
                            : isEn
                            ? 'Email Digest'
                            : '发送到邮箱'}
                        </button>
                      )}
                      <button
                        type="button"
                        id="btn-copy-weekly-summary"
                        className="report-utility-btn"
                        onClick={copyMarkdownSummary}
                      >
                        {copiedSummary
                          ? isEn
                            ? 'Copied'
                            : '已复制'
                          : isEn
                          ? 'Copy Summary'
                          : '复制摘要'}
                      </button>
                      <button
                        type="button"
                        id="btn-print-weekly-report"
                        className="report-utility-btn"
                        onClick={() => window.print()}
                      >
                        {isEn ? 'Print / PDF' : '打印 / PDF'}
                      </button>
                    </div>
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
                        ? isEn
                          ? `Rated Games (C:${detail.facts.bySource.chesscom.games} · L:${detail.facts.bySource.lichess.games})`
                          : `实战对局 (C:${detail.facts.bySource.chesscom.games} · L:${detail.facts.bySource.lichess.games})`
                        : isEn
                        ? 'Chess.com Games'
                        : 'chess.com 对局'}
                    </span>
                    <strong>{detail.facts.totals.games}</strong>
                  </div>
                  <div className="report-fact">
                    <span className="report-fact-label">{isEn ? 'Win Rate' : '胜率'}</span>
                    <strong>{percent(detail.facts.totals.winRate)}</strong>
                  </div>
                  <div className="report-fact">
                    <span className="report-fact-label">{isEn ? 'Record' : '战绩'}</span>
                    <strong>{formatRecord(detail.facts.totals, locale)}</strong>
                  </div>
                  <div className="report-fact">
                    <span className="report-fact-label">{isEn ? 'Rating Delta' : '等级分'}</span>
                    <strong>
                      {detail.facts.rating.delta === null
                        ? '—'
                        : `${detail.facts.rating.delta > 0 ? '+' : ''}${detail.facts.rating.delta}`}
                    </strong>
                  </div>
                  <div className="report-fact">
                    <span className="report-fact-label">{isEn ? 'Avg Opponent' : '对手均分'}</span>
                    <strong>{detail.facts.rating.avgOpponent ?? '—'}</strong>
                  </div>
                  <div className="report-fact">
                    <span className="report-fact-label">{isEn ? 'Recent Form' : '近期'}</span>
                    <strong className="report-form">{detail.facts.recentForm.join(' ') || '—'}</strong>
                  </div>
                </section>

                {detail.facts.site.games > 0 && (
                  <section className="report-card">
                    <div className="report-plan-head">
                      <h3>{isEn ? 'In-App Engine Matches' : '站内对局'}</h3>
                      <a
                        className="report-utility-btn no-print"
                        href={`/api/user/matches/pgn?from=${detail.weekStart}&to=${detail.weekStart + WEEK_MS}`}
                        download
                      >
                        {isEn ? 'Download Week PGN' : '下载本周棋谱 (PGN)'}
                      </a>
                    </div>
                    <p className="report-muted">
                      {isEn
                        ? 'Matches played here against Stockfish are tracked separately from external human games.'
                        : '在本站与引擎下的对局，与 Chess.com / Lichess 实战数据分开统计，不合并计算。'}
                    </p>
                    <div className="report-facts" style={{ marginTop: 12 }}>
                      <div className="report-fact">
                        <span className="report-fact-label">{isEn ? 'Games' : '对局'}</span>
                        <strong>{detail.facts.site.games}</strong>
                      </div>
                      <div className="report-fact">
                        <span className="report-fact-label">{isEn ? 'Win Rate' : '胜率'}</span>
                        <strong>{percent(detail.facts.site.winRate)}</strong>
                      </div>
                      <div className="report-fact">
                        <span className="report-fact-label">{isEn ? 'Avg Moves' : '平均手数'}</span>
                        <strong>{detail.facts.site.averageMoves ?? '—'}</strong>
                      </div>
                      <div className="report-fact">
                        <span className="report-fact-label">{isEn ? 'Avg Engine Elo' : '平均引擎等级'}</span>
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
                    <h3>{isEn ? 'Clock Discipline & Blunder Vault' : '用时纪律与错题复盘指标'}</h3>
                    <p className="report-muted">
                      {isEn
                        ? 'Computed from external PGN clock tags and personal SM-2 spaced-repetition cards.'
                        : '基于 Chess.com / Lichess PGN 时钟标签与个人错题本（SM-2 间隔重复）统计。'}
                    </p>
                    <div className="report-facts" style={{ marginTop: 12 }}>
                      {detail.facts.clockStats && detail.facts.clockStats.gamesWithClock > 0 && (
                        <>
                          <div className="report-fact">
                            <span className="report-fact-label">
                              {isEn ? 'Avg Sec / Move' : '平均每步耗时'}
                            </span>
                            <strong>
                              {detail.facts.clockStats.avgSecondsPerMove !== null
                                ? isEn
                                  ? `${detail.facts.clockStats.avgSecondsPerMove.toFixed(1)}s`
                                  : `${detail.facts.clockStats.avgSecondsPerMove.toFixed(1)} 秒`
                                : '—'}
                            </strong>
                          </div>
                          <div className="report-fact">
                            <span className="report-fact-label">
                              {isEn ? 'Impulsive (<3s)' : '冲动走子占比 (<3秒)'}
                            </span>
                            <strong>{percent(detail.facts.clockStats.impulsiveRate)}</strong>
                          </div>
                          <div className="report-fact">
                            <span className="report-fact-label">
                              {isEn ? 'Time Trouble (<30s)' : '读秒危局 (<30秒)'}
                            </span>
                            <strong>
                              {isEn
                                ? `${detail.facts.clockStats.timeTroubleGames}g`
                                : `${detail.facts.clockStats.timeTroubleGames} 盘`}
                              {detail.facts.clockStats.timeTroubleGames > 0 &&
                              detail.facts.clockStats.timeTroubleLossRate !== null
                                ? isEn
                                  ? ` · ${percent(detail.facts.clockStats.timeTroubleLossRate)} loss`
                                  : ` · 败率 ${percent(detail.facts.clockStats.timeTroubleLossRate)}`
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
                              <span className="report-fact-label">
                                {isEn ? 'Harvested This Week' : '本周入库错题'}
                              </span>
                              <strong>{detail.facts.mistakes.harvestedCount}</strong>
                            </div>
                            <div className="report-fact">
                              <span className="report-fact-label">
                                {isEn ? 'By Phase (O/M/E)' : '阶段分布 (开/中/残)'}
                              </span>
                              <strong>
                                {detail.facts.mistakes.byPhase.opening} /{' '}
                                {detail.facts.mistakes.byPhase.middlegame} /{' '}
                                {detail.facts.mistakes.byPhase.endgame}
                              </strong>
                            </div>
                            <div className="report-fact">
                              <span className="report-fact-label">
                                {isEn ? 'Due / Reviewed' : '错题本待复习 / 本周已练'}
                              </span>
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
                    <h3>{isEn ? 'Strengths' : '优势'}</h3>
                    {detail.report.strengths.length === 0 ? (
                      <p className="report-muted">
                        {isEn ? 'Not enough data this week.' : '本周没有足够数据。'}
                      </p>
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
                    <h3>{isEn ? 'Weaknesses' : '短板'}</h3>
                    {detail.report.weaknesses.length === 0 ? (
                      <p className="report-muted">
                        {isEn ? 'Not enough data this week.' : '本周没有足够数据。'}
                      </p>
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
                    <h3>{isEn ? 'Next Week Training Plan' : '下周训练计划'}</h3>
                    <span className="report-meta-count">
                      {completed}/{detail.planItems.length} {isEn ? 'completed' : '已完成'}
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
                              aria-label={
                                isEn ? `Mark complete: ${item.title}` : `标记完成：${item.title}`
                              }
                            />
                            <span className="report-plan-body">
                              <strong>{item.title}</strong>
                              {item.detail && <span>{item.detail}</span>}
                              <span className="report-plan-kind">{item.kind}</span>
                            </span>
                          </label>
                          <a className="report-plan-launch no-print" href={launch.url}>
                            {isEn ? launch.labelEn : launch.labelZh} →
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </section>

                <section className="report-card">
                  <h3>{isEn ? 'Detailed Breakdown' : '数据明细'}</h3>
                  <div className="report-tables">
                    <table>
                      <caption>{isEn ? 'By Time Control' : '按时间档'}</caption>
                      <thead>
                        <tr>
                          <th scope="col">{isEn ? 'Time Class' : '时限'}</th>
                          <th scope="col">{isEn ? 'Games' : '对局'}</th>
                          <th scope="col">{isEn ? 'Win Rate' : '胜率'}</th>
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
                      <caption>{isEn ? 'By Opening' : '按开局'}</caption>
                      <thead>
                        <tr>
                          <th scope="col">{isEn ? 'Opening' : '开局'}</th>
                          <th scope="col">{isEn ? 'Games' : '对局'}</th>
                          <th scope="col">{isEn ? 'Win Rate' : '胜率'}</th>
                          <th scope="col" className="no-print">
                            {isEn ? 'Practice' : '专项'}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.facts.openings.length === 0 ? (
                          <tr>
                            <td colSpan={4}>{isEn ? 'No games this week' : '本周无对局'}</td>
                          </tr>
                        ) : (
                          detail.facts.openings.map((bucket) => {
                            const openingLaunch = buildPlanItemLaunchUrl({
                              id: '',
                              kind: 'opening',
                              title: bucket.label,
                              targetRef: bucket.label,
                            });
                            return (
                              <tr key={bucket.key}>
                                <td>{bucket.label}</td>
                                <td>{bucket.games}</td>
                                <td>{percent(bucket.winRate)}</td>
                                <td className="no-print">
                                  <a className="report-inline-link" href={openingLaunch.url}>
                                    {isEn ? 'Drill →' : '3D 陪练 →'}
                                  </a>
                                </td>
                              </tr>
                            );
                          })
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
