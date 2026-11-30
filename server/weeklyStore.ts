// SQLite/D1 implementation of the weekly-report store used by shared/weeklyReport.ts.
// Kept thin on purpose: the orchestration, prompting and validation live in shared/.
import type { D1Client } from './d1Client.ts';
import { toSiteMatch } from '../shared/week.ts';
import type { SiteMatchRow, StoredGame } from '../shared/week.ts';
import type { PlanItem, RunStatus, SaveReportInput, WeeklyStore } from '../shared/weeklyReport.ts';

interface GameRow {
  external_id: string;
  end_time: number;
  time_class: string;
  player_color: string;
  result: string;
  player_rating: number | null;
  opponent_rating: number | null;
  pgn: string;
}

function toStoredGame(row: GameRow): StoredGame {
  return {
    externalId: String(row.external_id),
    endTime: Number(row.end_time),
    timeClass: String(row.time_class),
    playerColor: row.player_color === 'black' ? 'black' : 'white',
    result: row.result === 'win' ? 'win' : row.result === 'loss' ? 'loss' : 'draw',
    playerRating: row.player_rating === null ? null : Number(row.player_rating),
    opponentRating: row.opponent_rating === null ? null : Number(row.opponent_rating),
    pgn: String(row.pgn),
  };
}

export function createWeeklyStore(d1: D1Client): WeeklyStore {
  return {
    async loadGames(userId, fromMs, toMs) {
      const res = await d1.query<GameRow>(
        `SELECT external_id, end_time, time_class, player_color, result,
                player_rating, opponent_rating, pgn
           FROM external_games
          WHERE user_id = ? AND source = 'chesscom'
            AND end_time >= ? AND end_time < ?
          ORDER BY end_time ASC`,
        [userId, fromMs, toMs]
      );
      return res.results.map(toStoredGame);
    },

    async loadSiteMatches(userId, fromMs, toMs) {
      const res = await d1.query<SiteMatchRow>(
        `SELECT id, timestamp, player_color, result, ai_elo, payload_json
           FROM match_records
          WHERE user_id = ? AND timestamp >= ? AND timestamp < ?
          ORDER BY timestamp ASC`,
        [userId, fromMs, toMs]
      );
      return res.results.map(toSiteMatch);
    },

    async saveReport(input: SaveReportInput) {
      const now = Date.now();
      // UNIQUE (user_id, week_start): regenerating replaces the previous attempt but
      // keeps its id, so plan items and links stay valid.
      await d1.query(
        `INSERT INTO weekly_reports
           (id, user_id, week_start, source, facts_json, report_json, model, prompt_version,
            tokens_in, tokens_out, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, week_start) DO UPDATE SET
           source = excluded.source,
           facts_json = excluded.facts_json,
           report_json = excluded.report_json,
           model = excluded.model,
           prompt_version = excluded.prompt_version,
           tokens_in = excluded.tokens_in,
           tokens_out = excluded.tokens_out`,
        [
          crypto.randomUUID(),
          input.userId,
          input.weekStart,
          input.source,
          JSON.stringify(input.facts),
          JSON.stringify(input.report),
          input.model,
          input.promptVersion,
          input.tokensIn,
          input.tokensOut,
          now,
        ]
      );

      const row = await d1.first<{ id: string }>(
        'SELECT id FROM weekly_reports WHERE user_id = ? AND week_start = ?',
        [input.userId, input.weekStart]
      );
      return { reportId: String(row?.id ?? '') };
    },

    async savePlanItems(reportId, userId, weekStart, items: PlanItem[]) {
      // Regeneration replaces the plan wholesale; completion state is intentionally
      // not carried over, because the items themselves are new.
      await d1.query('DELETE FROM weekly_plan_items WHERE user_id = ? AND week_start = ?', [
        userId,
        weekStart,
      ]);

      for (const [position, item] of items.entries()) {
        await d1.query(
          `INSERT INTO weekly_plan_items
             (id, report_id, user_id, week_start, position, kind, title, detail, target_ref, target_value)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            crypto.randomUUID(),
            reportId,
            userId,
            weekStart,
            position,
            item.kind,
            item.title,
            item.detail,
            item.targetRef,
            item.targetValue,
          ]
        );
      }
    },

    async markRun(userId, weekStart, status: RunStatus, error) {
      const now = Date.now();
      const bump = status === 'failed' ? 1 : 0;
      await d1.query(
        `INSERT INTO weekly_runs (user_id, week_start, status, attempts, last_error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, week_start) DO UPDATE SET
           status = excluded.status,
           attempts = weekly_runs.attempts + ?,
           last_error = excluded.last_error,
           updated_at = excluded.updated_at`,
        [userId, weekStart, status, bump, error ?? null, now, now, bump]
      );
    },
  };
}
