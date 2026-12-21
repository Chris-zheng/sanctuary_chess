// Phase 3: Weekly coaching report email delivery & smart notability gate.
//
// Design rule from the roadmap: never spam a player with an empty "nothing happened"
// email. Automated cron delivery passes through `shouldSendWeeklyEmail()` so quiet
// weeks are skipped silently, while manual "Email me this report" requests from /report
// always deliver the selected week.
import type { EmailMessage } from './email.ts';
import { buildPlanItemLaunchUrl } from './launchIntent.ts';
import type { WeeklyPlanItemLike } from './launchIntent.ts';
import type { WeeklyFacts } from './week.ts';
import type { Locale, WeeklyReport } from './weeklyReport.ts';

const WEEK_MS = 7 * 86_400_000;

export type NotabilityDecision =
  | { send: true; reason: 'notable' }
  | { send: false; reason: 'disabled' | 'missing-email' | 'quiet-week' };

export interface NotabilityInput {
  to?: string | null;
  emailDigestEnabled: boolean;
  facts: WeeklyFacts;
}

/**
 * Decides whether an automated weekly digest email is worth sending.
 *
 * Sends only when the user opted in, has a destination email, and at least one
 * concrete training/play signal occurred (external games, site matches, blunder
 * vault activity, or >= 3 overdue mistake cards waiting for SRS review).
 */
export function shouldSendWeeklyEmail(input: NotabilityInput): NotabilityDecision {
  if (!input.emailDigestEnabled) {
    return { send: false, reason: 'disabled' };
  }
  const to = String(input.to ?? '').trim();
  if (!to || !to.includes('@')) {
    return { send: false, reason: 'missing-email' };
  }

  const externalGames = input.facts.totals?.games ?? 0;
  const siteGames = input.facts.site?.games ?? 0;
  const mistakes = input.facts.mistakes;
  const hasMistakeActivity =
    Boolean(mistakes) &&
    (mistakes.harvestedCount > 0 || mistakes.reviewedThisWeek > 0 || mistakes.dueCount >= 3);

  if (externalGames > 0 || siteGames > 0 || hasMistakeActivity) {
    return { send: true, reason: 'notable' };
  }

  return { send: false, reason: 'quiet-week' };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatWeekRange(weekStart: number, locale: Locale): string {
  const fmt = new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'zh-CN', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return `${fmt.format(new Date(weekStart))} – ${fmt.format(new Date(weekStart + WEEK_MS - 86_400_000))}`;
}

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, '');
}

export interface BuildWeeklyDigestInput {
  to: string;
  username?: string;
  weekStart: number;
  locale: Locale;
  facts: WeeklyFacts;
  report: WeeklyReport;
  planItems?: WeeklyPlanItemLike[];
  origin: string;
}

/**
 * Builds a bilingual (zh/en) plain-text + clean HTML coaching digest email
 * with direct 3D board deep-links for each training plan item.
 */
export function buildWeeklyDigestEmail(input: BuildWeeklyDigestInput): EmailMessage {
  const { to, username, weekStart, locale, facts, report } = input;
  const isEn = locale === 'en';
  const origin = normalizeOrigin(input.origin || 'https://chess.survivalos.app');
  const reportUrl = `${origin}/report`;
  const range = formatWeekRange(weekStart, locale);

  const planList: WeeklyPlanItemLike[] =
    input.planItems && input.planItems.length > 0
      ? input.planItems
      : report.trainingPlan.map((item, idx) => ({
          id: `plan-${idx}`,
          kind: item.kind,
          title: item.title,
          detail: item.detail,
          targetRef: item.targetRef,
          targetValue: item.targetValue,
        }));

  const winRateStr =
    facts.totals.winRate === null ? '—' : `${Math.round(facts.totals.winRate * 100)}%`;
  const deltaStr =
    facts.rating.delta === null
      ? '—'
      : `${facts.rating.delta > 0 ? '+' : ''}${facts.rating.delta}`;

  const subject = isEn
    ? `[Wizard Chess] Weekly Coach Report (${range}): ${report.headline}`
    : `【巫师棋周报】${range}：${report.headline}`;

  const greeting = isEn
    ? `Hi${username ? ` ${username}` : ''},`
    : `${username ? `${username}，` : ''}你好：`;

  const statsLine = isEn
    ? `External games: ${facts.totals.games} (${facts.totals.wins}W-${facts.totals.losses}L-${facts.totals.draws}D, win rate ${winRateStr}, rating ${deltaStr}) | Site games: ${facts.site.games}`
    : `外部实战：${facts.totals.games} 盘（${facts.totals.wins}胜 ${facts.totals.losses}负 ${facts.totals.draws}平，胜率 ${winRateStr}，等级分 ${deltaStr}）｜站内引擎局：${facts.site.games} 盘`;

  const clockLine =
    facts.clockStats && facts.clockStats.gamesWithClock > 0
      ? isEn
        ? `Clock discipline: impulsive moves (<3s) ${
            facts.clockStats.impulsiveRate === null
              ? '—'
              : `${Math.round(facts.clockStats.impulsiveRate * 100)}%`
          }, time-trouble games ${facts.clockStats.timeTroubleGames}`
        : `用时纪律：冲动走子(<3s) ${
            facts.clockStats.impulsiveRate === null
              ? '—'
              : `${Math.round(facts.clockStats.impulsiveRate * 100)}%`
          }，读秒危局 ${facts.clockStats.timeTroubleGames} 盘`
      : '';

  const mistakeLine =
    facts.mistakes &&
    (facts.mistakes.harvestedCount > 0 ||
      facts.mistakes.dueCount > 0 ||
      facts.mistakes.reviewedThisWeek > 0)
      ? isEn
        ? `Blunder vault: +${facts.mistakes.harvestedCount} harvested, ${facts.mistakes.dueCount} due for SRS review, ${facts.mistakes.reviewedThisWeek} reviewed`
        : `错题本：本周入库 ${facts.mistakes.harvestedCount} 题，待复习 ${facts.mistakes.dueCount} 题，本周已练 ${facts.mistakes.reviewedThisWeek} 题`
      : '';

  const textLines = [
    greeting,
    '',
    `${report.headline} (${range})`,
    report.summary,
    '',
    statsLine,
    clockLine,
    mistakeLine,
    '',
    isEn ? 'Next Week Training Plan:' : '下周训练计划：',
    ...planList.map((item, idx) => {
      const launch = buildPlanItemLaunchUrl(item);
      const detail = item.detail ? ` — ${item.detail}` : '';
      return `${idx + 1}. ${item.title}${detail}\n   ${origin}${launch.url}`;
    }),
    '',
    report.encouragement ? `${report.encouragement}\n` : '',
    isEn ? `Open full 5-axis radar & report: ${reportUrl}` : `查看完整五维能力雷达与周报：${reportUrl}`,
  ].filter((line) => line !== '');

  const htmlPlanRows = planList
    .map((item, idx) => {
      const launch = buildPlanItemLaunchUrl(item);
      const actionLabel = isEn ? launch.labelEn : launch.labelZh;
      return `
        <tr>
          <td style="padding:12px 0;border-bottom:1px solid #262b36;">
            <div style="font-size:14px;font-weight:600;color:#f2ede2;">${idx + 1}. ${escapeHtml(item.title)}</div>
            ${item.detail ? `<div style="font-size:13px;color:#b2b8c2;margin-top:3px;">${escapeHtml(item.detail)}</div>` : ''}
            <div style="margin-top:6px;">
              <a href="${escapeHtml(origin + launch.url)}" style="font-size:12px;font-weight:600;color:#e6cd7d;text-decoration:none;">${escapeHtml(actionLabel)} →</a>
            </div>
          </td>
        </tr>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="${isEn ? 'en' : 'zh-CN'}">
<body style="margin:0;padding:24px 12px;background:#0d0f14;color:#e9e6df;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Noto Sans SC',sans-serif;line-height:1.6;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#161922;border:1px solid #2a2f3c;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="padding:24px 24px 16px;border-bottom:1px solid #2a2f3c;">
        <div style="font-size:12px;color:#b9a25a;letter-spacing:0.08em;">${isEn ? 'SurvivalOS Wizard Chess · Weekly Coach' : 'SurvivalOS 巫师棋 · 每周教练报告'} · ${escapeHtml(range)}</div>
        <h1 style="margin:8px 0 0;font-size:20px;line-height:1.35;color:#f5f0e4;">${escapeHtml(report.headline)}</h1>
      </td>
    </tr>
    <tr>
      <td style="padding:20px 24px;">
        <p style="margin:0 0 14px;font-size:14px;color:#d6dae1;">${escapeHtml(report.summary)}</p>
        <div style="padding:12px 14px;background:#10131b;border:1px solid #252a36;border-radius:8px;font-size:13px;color:#d6dae1;">
          <div>${escapeHtml(statsLine)}</div>
          ${clockLine ? `<div style="margin-top:4px;color:#b9c0cc;">${escapeHtml(clockLine)}</div>` : ''}
          ${mistakeLine ? `<div style="margin-top:4px;color:#b9c0cc;">${escapeHtml(mistakeLine)}</div>` : ''}
        </div>

        <h2 style="margin:22px 0 6px;font-size:15px;color:#e6cd7d;">${isEn ? 'Next Week Training Plan' : '下周训练计划'}</h2>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          ${htmlPlanRows}
        </table>

        ${
          report.encouragement
            ? `<p style="margin:18px 0 0;font-size:13px;font-style:italic;color:#d9c98a;">${escapeHtml(report.encouragement)}</p>`
            : ''
        }

        <div style="margin-top:22px;">
          <a href="${escapeHtml(reportUrl)}" style="display:inline-block;padding:10px 18px;background:#d8b755;color:#161207;font-size:13px;font-weight:700;text-decoration:none;border-radius:8px;">
            ${isEn ? 'Open 5-Axis Radar & Full Report' : '查看五维能力雷达与完整周报'}
          </a>
        </div>
      </td>
    </tr>
    <tr>
      <td style="padding:14px 24px;border-top:1px solid #262b36;font-size:12px;color:#8c9199;">
        ${
          isEn
            ? 'You can turn off weekly email digests anytime in Account Settings → Weekly Report Preferences.'
            : '如需退订周报邮件，可随时在「账号与同步 → 周报偏好设置」中关闭邮件推送。'
        }
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    to,
    subject,
    text: textLines.join('\n'),
    html,
  };
}
