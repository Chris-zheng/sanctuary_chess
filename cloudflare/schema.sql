-- Sanctuary Chess — Cloudflare D1 schema.
--
-- This file is the single source of truth for both runtimes:
--   * production/Worker: applied to D1 with
--       npx wrangler d1 execute wizard-chess-db --remote --file=cloudflare/schema.sql
--   * local/dev/test: parsed and executed by server/d1Client.ts onto node:sqlite.
--
-- Conventions
--   * Every timestamp is epoch milliseconds in UTC.
--   * `week_start` is the Monday 00:00 of the user's local week (per
--     user_preferences.timezone) expressed as epoch ms, so a report window is
--     [week_start, week_start + 7 days).
--   * Foreign keys use ON DELETE CASCADE so deleting a user removes their games,
--     runs, reports and plan items in one statement.
--
-- There is no migration runner yet: `CREATE TABLE IF NOT EXISTS` will not add
-- columns to an existing table. Changing an existing table requires an explicit
-- `ALTER TABLE` here (idempotency is the author's responsibility) — see README.

-- ---------------------------------------------------------------------------
-- Accounts
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  chesscom_username TEXT DEFAULT '',
  lichess_username TEXT DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

-- Per-user settings the weekly pipeline needs. Kept separate from `users` so the
-- ingest code can read it without touching the credential row.
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY,
  -- IANA zone; decides which local Monday starts a reporting week.
  timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  -- Language of generated reports: 'zh' | 'en'. Follows the user's app setting.
  locale TEXT NOT NULL DEFAULT 'zh',
  -- 1 = include this user in the weekly cron fan-out.
  weekly_report_enabled INTEGER NOT NULL DEFAULT 1,
  -- 1 = email the weekly digest when the week has notable activity.
  weekly_email_enabled INTEGER NOT NULL DEFAULT 1,
  -- How many training days next week's plan should fill.
  training_days_per_week INTEGER NOT NULL DEFAULT 3,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------------------
-- Games played on this site
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS match_records (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  result TEXT NOT NULL,
  player_color TEXT NOT NULL,
  ai_elo INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_match_records_user_ts ON match_records(user_id, timestamp DESC);

-- ---------------------------------------------------------------------------
-- Games imported from external platforms (chess.com & lichess)
-- ---------------------------------------------------------------------------
-- One row per imported game. Primary key is (source, external_id) rather than a
-- synthetic id so re-running an ingest is idempotent: INSERT ... ON CONFLICT DO
-- NOTHING dedupes on the platform's stable game id.
CREATE TABLE IF NOT EXISTS external_games (
  source TEXT NOT NULL,             -- 'chesscom' | 'lichess'
  external_id TEXT NOT NULL,        -- platform game uuid / id
  user_id TEXT NOT NULL,
  end_time INTEGER NOT NULL,
  time_class TEXT NOT NULL,         -- bullet | blitz | rapid | classical | daily
  player_color TEXT NOT NULL,       -- white | black
  result TEXT NOT NULL,             -- win | loss | draw
  player_rating INTEGER,
  opponent_rating INTEGER,
  -- Raw PGN. Needed later for openings/clock reconstruction, so it is stored
  -- rather than only a derived summary.
  pgn TEXT NOT NULL,
  ingested_at INTEGER NOT NULL,
  PRIMARY KEY (source, external_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_external_games_user_end
  ON external_games(user_id, end_time DESC);

-- ---------------------------------------------------------------------------
-- Personal Blunder Vault & SM-2 Spaced Repetition cards
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS mistake_cards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source TEXT NOT NULL
    CHECK (source IN ('site', 'chesscom', 'lichess')),
  source_game_id TEXT NOT NULL,
  ply INTEGER NOT NULL,
  fen TEXT NOT NULL,
  player_color TEXT NOT NULL
    CHECK (player_color IN ('w', 'b')),
  played_uci TEXT NOT NULL,
  best_uci TEXT NOT NULL,
  played_san TEXT DEFAULT '',
  best_san TEXT DEFAULT '',
  eval_before_cp INTEGER,
  eval_after_cp INTEGER,
  win_loss_pct REAL NOT NULL,
  phase TEXT NOT NULL
    CHECK (phase IN ('opening', 'middlegame', 'endgame')),
  opening_name TEXT DEFAULT '',
  ai_elo INTEGER NOT NULL DEFAULT 1400,
  note TEXT DEFAULT '',
  ease_factor REAL NOT NULL DEFAULT 2.5,
  interval_days INTEGER NOT NULL DEFAULT 0,
  repetitions INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  next_review_at INTEGER NOT NULL,
  last_reviewed_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, source, source_game_id, ply),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_mistake_cards_user_due
  ON mistake_cards(user_id, next_review_at ASC);

-- ---------------------------------------------------------------------------
-- Weekly pipeline
-- ---------------------------------------------------------------------------
-- One row per (user, week) is the idempotency key for the cron/queue fan-out and
-- the report generator. status transitions:
--   queued -> fetching -> analyzing -> delivered
--   any    -> failed (attempts incremented; an operator or a retry can requeue)
CREATE TABLE IF NOT EXISTS weekly_runs (
  user_id TEXT NOT NULL,
  week_start INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'fetching', 'analyzing', 'delivered', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, week_start),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_weekly_runs_status ON weekly_runs(status, updated_at);

-- Generated report. `facts_json` is the deterministic evidence bundle (numbers the
-- model was given), `report_json` is the model's structured output. Keeping both
-- lets you re-render or re-grade a report without re-running analysis, and lets a
-- prompt/model change be measured against the same inputs.
CREATE TABLE IF NOT EXISTS weekly_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  week_start INTEGER NOT NULL,
  source TEXT NOT NULL,             -- chesscom | platform | both
  facts_json TEXT NOT NULL,
  report_json TEXT NOT NULL,
  model TEXT,
  prompt_version TEXT,
  tokens_in INTEGER,
  tokens_out INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, week_start),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_weekly_reports_user_week
  ON weekly_reports(user_id, week_start DESC);

-- Actionable items extracted from a report. Separate from report_json so next
-- week's run can measure completion instead of re-parsing prose.
CREATE TABLE IF NOT EXISTS weekly_plan_items (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  week_start INTEGER NOT NULL,
  position INTEGER NOT NULL,        -- display order within the plan
  kind TEXT NOT NULL,               -- drill | opening | puzzle | game | study
  title TEXT NOT NULL,
  detail TEXT,
  -- Pointer into existing app data: ENDGAME_DRILLS id, opening name, Elo target.
  target_ref TEXT,
  target_value INTEGER,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'done', 'skipped')),
  completed_at INTEGER,
  FOREIGN KEY (report_id) REFERENCES weekly_reports(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_plan_items_user_week
  ON weekly_plan_items(user_id, week_start);

-- ---------------------------------------------------------------------------
-- Strict rate limiting for auth mutations
-- ---------------------------------------------------------------------------
-- Cloudflare's rate-limiting binding is approximate and eventually consistent
-- (counts sync in the background per colo), so a burst can pass even when far
-- above the configured limit. This table backs a deterministic counter used for
-- credential endpoints, where "approximate" is not good enough.
CREATE TABLE IF NOT EXISTS rate_limit_counters (
  bucket TEXT NOT NULL,          -- e.g. 'auth:ip:1.2.3.4' or 'login:id:alice'
  window_start INTEGER NOT NULL, -- epoch ms, aligned to the window size
  count INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_window ON rate_limit_counters(window_start);

-- ---------------------------------------------------------------------------
-- Badges + legacy one-shot coach cache
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS unlocked_badges (
  user_id TEXT NOT NULL,
  badge_id TEXT NOT NULL,
  unlocked_at INTEGER NOT NULL,
  elo INTEGER NOT NULL,
  PRIMARY KEY (user_id, badge_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Legacy: single row per user, overwritten by the in-browser coach. Superseded by
-- weekly_reports; keep until the client stops calling /api/user/coach-report.
CREATE TABLE IF NOT EXISTS coach_reports (
  user_id TEXT PRIMARY KEY,
  chesscom_username TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  report_json TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------------------
-- Password reset tokens
-- ---------------------------------------------------------------------------
-- Only the hash is stored, so a database leak does not hand out working reset
-- links. Tokens are single-use and short-lived; consuming one also drops every
-- session for that user.
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_hash TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_reset_tokens_user ON password_reset_tokens(user_id);

-- ---------------------------------------------------------------------------
-- Phase 4B: Top-GM Master Broadcast AI Commentary Cache
-- ---------------------------------------------------------------------------
-- Keyed by SHA-256 / normalized (game_key, ply, move_uci, locale) so the same
-- grandmaster move is only sent to the LLM once across all spectators.
CREATE TABLE IF NOT EXISTS master_commentary_cache (
  cache_key TEXT PRIMARY KEY,
  game_key TEXT NOT NULL,
  ply INTEGER NOT NULL,
  locale TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  model TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_master_commentary_created
  ON master_commentary_cache(created_at DESC);

-- ---------------------------------------------------------------------------
-- Applied incremental migrations
-- ---------------------------------------------------------------------------
-- schema.sql is the baseline (idempotent CREATE ... IF NOT EXISTS). ALTER TABLE
-- cannot be written idempotently, so every incremental change goes into
-- cloudflare/migrations/NNNN_name.sql and is recorded here by scripts/migrate.mjs.
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT NOT NULL PRIMARY KEY,
  applied_at INTEGER NOT NULL
);

-- ---------------------------------------------------------------------------
-- Web Push subscriptions (one row per browser/device)
--
-- `endpoint` is unique across the table: the same browser subscribing twice must
-- update the row rather than create a second copy, otherwise every report is sent
-- twice to that device.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_success_at INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);