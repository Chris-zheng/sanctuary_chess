// Schema-level tests: `cloudflare/schema.sql` is the single source of truth for both
// runtimes, so this file (a) proves the script splits and executes correctly on
// node:sqlite, and (b) pins the integrity rules the weekly pipeline depends on
// (status enum, one report per user/week, cascade deletes).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { listenOnSafePort } from './listen.mjs';

const dataDir = await mkdtemp(path.join(tmpdir(), 'wizard-chess-schema-'));
process.env.WIZARD_CHESS_DATA_DIR = dataDir;
process.env.NODE_ENV = 'production'; // skip Vite middleware; these tests only touch the DB
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;

const { createServerApp } = await import('../server.ts');
const { splitSqlStatements } = await import('../server/d1Client.ts');

const EXPECTED_TABLES = [
  'users',
  'sessions',
  'user_preferences',
  'match_records',
  'external_games',
  'weekly_runs',
  'weekly_reports',
  'weekly_plan_items',
  'unlocked_badges',
  'coach_reports',
  'mistake_cards',
];

let server;
let d1;

before(async () => {
  const created = await createServerApp();
  d1 = created.d1;
  const listening = await listenOnSafePort(created.app);
  server = listening.server;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  d1?.close();
  await rm(dataDir, { recursive: true, force: true });
});

async function insertUser(suffix) {
  const id = `user-${suffix}`;
  await d1.query(
    'INSERT INTO users (id, username, email, password_hash, chesscom_username, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, `name_${suffix}`, `${suffix}@example.com`, 'scrypt$salt$hash', '', 1, 1],
  );
  return id;
}

test('splitSqlStatements ignores comments and keeps semicolons inside literals', () => {
  const script = [
    '-- leading comment; with a semicolon',
    'CREATE TABLE a (x TEXT);',
    '-- another; comment',
    "INSERT INTO a VALUES ('semi;colon');",
    '',
  ].join('\n');

  assert.deepEqual(splitSqlStatements(script), [
    'CREATE TABLE a (x TEXT)',
    "INSERT INTO a VALUES ('semi;colon')",
  ]);
});

test('applying schema.sql creates every expected table', async () => {
  const res = await d1.query(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  const tables = res.results.map((row) => row.name);

  for (const name of EXPECTED_TABLES) {
    assert.ok(tables.includes(name), `missing table ${name} (found: ${tables.join(', ')})`);
  }
});

test('schema.sql is idempotent (a second run must not fail)', async () => {
  // Re-run every statement; CREATE ... IF NOT EXISTS means a repeat is a no-op.
  const { readFileSync } = await import('node:fs');
  const sql = readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8');
  for (const statement of splitSqlStatements(sql)) {
    await d1.query(statement, []);
  }
});

test('weekly_runs rejects an unknown status', async () => {
  const userId = await insertUser('status');
  await assert.rejects(
    () =>
      d1.query(
        'INSERT INTO weekly_runs (user_id, week_start, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        [userId, 0, 'bogus', 1, 1],
      ),
    /CHECK|constraint/i,
  );

  // A valid insert still works.
  await d1.query(
    "INSERT INTO weekly_runs (user_id, week_start, status, created_at, updated_at) VALUES (?, ?, 'queued', ?, ?)",
    [userId, 0, 1, 1],
  );
  const res = await d1.query('SELECT COUNT(*) AS n FROM weekly_runs WHERE user_id = ?', [userId]);
  assert.equal(res.results[0].n, 1);
});

test('weekly_reports allows only one report per user per week', async () => {
  const userId = await insertUser('reports');
  const insert = (id) =>
    d1.query(
      'INSERT INTO weekly_reports (id, user_id, week_start, source, facts_json, report_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, userId, 1_760_000_000_000, 'chesscom', '{}', '{}', 1],
    );

  await insert('report-1');
  await assert.rejects(() => insert('report-2'), /UNIQUE|constraint/i);
});

test('deleting a user cascades to imported games, runs, reports and plan items', async () => {
  const userId = await insertUser('cascade');
  const weekStart = 1_760_000_000_000;

  await d1.query(
    'INSERT INTO external_games (source, external_id, user_id, end_time, time_class, player_color, result, pgn, ingested_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['chesscom', 'game-1', userId, weekStart, 'blitz', 'white', 'win', '1. e4 e5', 1],
  );
  await d1.query(
    "INSERT INTO weekly_runs (user_id, week_start, status, created_at, updated_at) VALUES (?, ?, 'delivered', 1, 1)",
    [userId, weekStart],
  );
  await d1.query(
    'INSERT INTO weekly_reports (id, user_id, week_start, source, facts_json, report_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['report-cascade', userId, weekStart, 'chesscom', '{}', '{}', 1],
  );
  await d1.query(
    'INSERT INTO weekly_plan_items (id, report_id, user_id, week_start, position, kind, title) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['item-1', 'report-cascade', userId, weekStart, 0, 'drill', 'K+P endgames'],
  );
  await d1.query(
    `INSERT INTO mistake_cards (
      id, user_id, source, source_game_id, ply, fen, player_color, played_uci, best_uci,
      win_loss_pct, phase, next_review_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      'mc-cascade-1',
      userId,
      'site',
      'match-1',
      12,
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      'w',
      'e2e4',
      'd2d4',
      22.5,
      'middlegame',
      weekStart,
      1,
    ],
  );

  await d1.query('DELETE FROM users WHERE id = ?', [userId]);

  for (const table of [
    'external_games',
    'weekly_runs',
    'weekly_reports',
    'weekly_plan_items',
    'mistake_cards',
  ]) {
    const res = await d1.query(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, [userId]);
    assert.equal(res.results[0].n, 0, `${table} rows survived the user delete`);
  }
});

test('re-importing the same chess.com game is a no-op on (source, external_id)', async () => {
  const userId = await insertUser('dedupe');
  const insert = () =>
    d1.query(
      `INSERT INTO external_games (source, external_id, user_id, end_time, time_class, player_color, result, pgn, ingested_at)
       VALUES ('chesscom', 'same-game', ?, 1, 'rapid', 'black', 'loss', '1. d4 d5', 1)
       ON CONFLICT(source, external_id) DO NOTHING`,
      [userId],
    );

  await insert();
  await insert();
  const res = await d1.query("SELECT COUNT(*) AS n FROM external_games WHERE external_id = 'same-game'");
  assert.equal(res.results[0].n, 1);
});

test('mistake_cards enforces uniqueness on (user_id, source, source_game_id, ply)', async () => {
  const userId = await insertUser('mc-unique');
  const insertCard = (id) =>
    d1.query(
      `INSERT INTO mistake_cards (
        id, user_id, source, source_game_id, ply, fen, player_color, played_uci, best_uci,
        win_loss_pct, phase, next_review_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        userId,
        'lichess',
        'lich-game-1',
        18,
        'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
        'b',
        'e7e5',
        'c7c5',
        19.4,
        'opening',
        1000,
        1000,
      ],
    );

  await insertCard('mc-u-1');
  await assert.rejects(() => insertCard('mc-u-2'), /UNIQUE|constraint/i);
});

