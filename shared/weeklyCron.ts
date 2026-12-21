// Weekly cron fan-out: import games, then generate one report per eligible player.
//
// Kept out of cloudflare/worker.ts so the skip rules — the part most likely to go
// wrong silently — are unit-testable without a Worker runtime.
//
// Design choices for the sequential (plan A) approach:
// - Ingestion runs before generation so a week's newest games are included.
// - A failure for one player never aborts the rest of the run.
// - Work already done is skipped: delivered runs, successful reports, and failures
//   inside a retry window, so a repeated cron cannot burn the model budget twice.
import { previousWeekStartMs } from './week.ts';
import type { WeeklyFacts } from './week.ts';
import type { Locale, WeeklyReport } from './weeklyReport.ts';

export interface CronUser {
  id: string;
  username: string;
  lichessUsername?: string;
  email?: string;
  timezone: string;
  locale: Locale;
  /** How many training days the generated plan should fill. */
  trainingDaysPerWeek: number;
  /** Whether automated weekly digest emails are enabled (default true). */
  weeklyEmailEnabled?: boolean;
}

export interface CronGeneratedPayload {
  facts: WeeklyFacts;
  report: WeeklyReport;
}

export type SkipReason = 'delivered' | 'recently-failed' | 'report-exists';

export interface CronDeps {
  listUsers(limit: number): Promise<CronUser[]>;
  getRun(userId: string, weekStart: number): Promise<{ status: string; updatedAt: number } | null>;
  hasReport(userId: string, weekStart: number): Promise<boolean>;
  ingest(user: CronUser): Promise<void>;
  generate(user: CronUser, weekStart: number): Promise<CronGeneratedPayload | void>;
  deliverEmail?(
    user: CronUser,
    weekStart: number,
    payload: CronGeneratedPayload,
  ): Promise<'sent' | 'skipped'>;
  log(message: string): void;
  /** How long a failed run is left alone before another attempt. */
  retryAfterMs: number;
}

export interface CronSummary {
  users: number;
  ingested: number;
  generated: number;
  skipped: number;
  failed: number;
  emailed: number;
  emailSkipped: number;
  generationEnabled: boolean;
}

/**
 * Returns why a player's report should not be generated this run, or null to proceed.
 * Pure, so the rules can be tested directly.
 */
export function skipReason(params: {
  run: { status: string; updatedAt: number } | null;
  hasReport: boolean;
  now: number;
  retryAfterMs: number;
}): SkipReason | null {
  const { run, hasReport, now, retryAfterMs } = params;

  if (hasReport) return 'report-exists';
  if (run?.status === 'delivered') return 'delivered';
  if (run?.status === 'failed' && now - run.updatedAt < retryAfterMs) return 'recently-failed';
  return null;
}

export async function runWeeklyCron(
  deps: CronDeps,
  now: Date,
  options: { limit: number; generationEnabled: boolean },
): Promise<CronSummary> {
  const summary: CronSummary = {
    users: 0,
    ingested: 0,
    generated: 0,
    skipped: 0,
    failed: 0,
    emailed: 0,
    emailSkipped: 0,
    generationEnabled: options.generationEnabled,
  };

  const users = await deps.listUsers(options.limit);
  summary.users = users.length;

  // Phase 1: data in. A player whose import fails still gets a report attempt in
  // phase 2 (it would simply be based on the games already stored).
  for (const user of users) {
    try {
      await deps.ingest(user);
      summary.ingested += 1;
    } catch (err) {
      deps.log(
        `[weekly-cron] ingest failed user=${user.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (!options.generationEnabled) {
    deps.log('[weekly-cron] generation skipped: no model key configured');
    return summary;
  }

  // Phase 2: one report per player, sequential. Ten users of shallow waits fit
  // comfortably inside a cron invocation; revisit with Queues when that stops being true.
  for (const user of users) {
    const weekStart = previousWeekStartMs(now, user.timezone);
    try {
      const [run, hasReport] = await Promise.all([
        deps.getRun(user.id, weekStart),
        deps.hasReport(user.id, weekStart),
      ]);

      const skip = skipReason({ run, hasReport, now: now.getTime(), retryAfterMs: deps.retryAfterMs });
      if (skip) {
        summary.skipped += 1;
        deps.log(`[weekly-cron] skip user=${user.id} reason=${skip}`);
        continue;
      }

      const generated = await deps.generate(user, weekStart);
      summary.generated += 1;
      deps.log(`[weekly-cron] generated user=${user.id} week=${weekStart}`);

      // Best-effort email delivery: an email outage never invalidates the saved report.
      if (generated && deps.deliverEmail) {
        try {
          const outcome = await deps.deliverEmail(user, weekStart, generated);
          if (outcome === 'sent') {
            summary.emailed += 1;
            deps.log(`[weekly-cron] emailed user=${user.id} week=${weekStart}`);
          } else {
            summary.emailSkipped += 1;
          }
        } catch (emailErr) {
          deps.log(
            `[weekly-cron] email failed user=${user.id}: ${
              emailErr instanceof Error ? emailErr.message : String(emailErr)
            }`,
          );
        }
      }
    } catch (err) {
      summary.failed += 1;
      deps.log(
        `[weekly-cron] generate failed user=${user.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return summary;
}
