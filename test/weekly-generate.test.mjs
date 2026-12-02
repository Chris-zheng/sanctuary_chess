// End-to-end test for POST /api/user/weekly/generate.
//
// The model provider is stubbed by swapping globalThis.fetch (own process per test
// file); everything else — HTTP, SQLite, prompt building, validation, persistence —
// is the real code path.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { listenOnSafePort } from './listen.mjs';

const dataDir = await mkdtemp(path.join(tmpdir(), 'wizard-chess-weekly-'));
process.env.WIZARD_CHESS_DATA_DIR = dataDir;
process.env.NODE_ENV = 'production';
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;
process.env.LLM_API_KEY = 'test-key';
process.env.LLM_BASE_URL = 'https://llm.test/v1';
process.env.LLM_MODEL = 'test-model';

const { createServerApp } = await import('../server.ts');
const { previousWeekStartMs } = await import('../shared/week.ts');

const { default: serverModule } = await import('../server.ts');

const TIMEZONE = 'Asia/Shanghai';
const weekStart = previousWeekStartMs(new Date(), TIMEZONE);

const goodReport = {
  headline: 'Blitz is sharp, long games are leaking',
  summary: 'Two of three blitz games won; the rapid loss came after a quiet middlegame.',
  strengths: [{ title: 'Blitz conversion', evidence: '2/3 in blitz as White' }],
  weaknesses: [{ title: 'Rapid conversion', evidence: '0/1 in rapid, lost after move 40' }],
  trainingPlan: [
    { kind: 'puzzle', title: 'Tactics set', detail: '20 puzzles daily for 4 days on pins and forks' },
    { kind: 'drill', title: 'Rook endgames', detail: '3 Lucena drills, 15 minutes each', targetRef: 'lucena', targetValue: 3 },
  ],
  encouragement: 'Keep the blitz form, it is working.',
};

const realFetch = globalThis.fetch;
let llmMode = 'ok'; // ok | error | bad-json
const llmRequests = [];

function llmResponse(content) {
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        model: 'test-model',
        choices: [{ message: { content } }],
        usage: { prompt_tokens: 321, completion_tokens: 123 },
      }),
  };
}

globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input?.url;
  if (typeof url === 'string' && url.startsWith('https://llm.test/')) {
    llmRequests.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
    if (llmMode === 'error') return { ok: false, status: 500, text: async () => 'upstream boom' };
    if (llmMode === 'bad-json') return llmResponse('I think you played well!');
    if (llmMode === 'shape') return llmResponse(JSON.stringify({ headline: 'missing everything else' }));
    return llmResponse(JSON.stringify(goodReport));
  }
  // chess.com, so the "import before generating" path can be exercised end to end.
  if (typeof url === 'string' && url.startsWith('https://api.chess.com/')) {
    chessComCalls.push(url);
    const month = 'https://api.chess.com/pub/player/bindingsmoke/games/2026/11';
    if (url.endsWith('/games/archives')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ archives: [month] }),
        text: async () => JSON.stringify({ archives: [month] }),
      };
    }
    const payload = {
      games: [
        {
          url: 'https://www.chess.com/game/live/1',
          uuid: 'bind-1',
          time_class: 'rapid',
          end_time: Math.floor((weekStart + 3_600_000) / 1000),
          pgn: '[Event "Live Chess"]\n\n1. d4 d5',
          white: { username: 'Rival', result: 'win', rating: 1480 },
          black: { username: 'BindingSmoke', result: 'checkmated', rating: 1510 },
        },
      ],
    };
    return {
      ok: true,
      status: 200,
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    };
  }
  return realFetch(input, init);
};

const chessComCalls = [];

let server;
let baseUrl;
let d1;

const CSRF = { 'x-requested-with': 'WizardChess' };

async function api(pathname, { method = 'GET', body, token } = {}) {
  const headers = { ...CSRF };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json };
}

let counter = 0;
async function registerUser() {
  counter += 1;
  const username = `weekly_${Date.now().toString(36)}_${counter}`;
  const res = await api('/api/auth/register', {
    method: 'POST',
    body: { username, email: `${username}@example.com`, password: 'correct-horse-9' },
  });
  assert.equal(res.status, 201, 'user should register');
  return { token: res.json.sessionToken, id: res.json.user.id };
}

async function seedGames(userId, count) {
  for (let i = 0; i < count; i += 1) {
    await d1.query(
      `INSERT INTO external_games
         (source, external_id, user_id, end_time, time_class, player_color, result,
          player_rating, opponent_rating, pgn, ingested_at)
       VALUES ('chesscom', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `seed-${userId}-${i}`,
        userId,
        weekStart + i * 3_600_000,
        i % 2 === 0 ? 'blitz' : 'rapid',
        i % 2 === 0 ? 'white' : 'black',
        i === 1 ? 'loss' : 'win',
        1500,
        1490,
        '[Opening "Italian Game"]\n\n1. e4 e5 2. Nf3',
        1,
      ],
    );
  }
}

before(async () => {
  const created = await createServerApp({ rateLimit: { disabled: true } });
  d1 = created.d1;
  const listening = await listenOnSafePort(created.app);
  server = listening.server;
  baseUrl = listening.baseUrl;
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  globalThis.fetch = realFetch;
  if (server) await new Promise((resolve) => server.close(resolve));
  d1?.close();
  await rm(dataDir, { recursive: true, force: true });
});

test('generates a report from the previous week, persists it and its plan', async () => {
  const user = await registerUser();
  await seedGames(user.id, 3);

  const res = await api('/api/user/weekly/generate', { method: 'POST', body: {}, token: user.token });
  assert.equal(res.status, 200, JSON.stringify(res.json));

  assert.equal(res.json.ok, true);
  assert.equal(res.json.weekStart, weekStart);
  assert.equal(res.json.locale, 'zh', 'defaults to Chinese');
  assert.equal(res.json.report.headline, goodReport.headline);
  assert.equal(res.json.facts.totals.games, 3);
  assert.equal(res.json.tokensIn, 321);
  assert.equal(res.json.tokensOut, 123);

  const stored = await d1.first(
    'SELECT id, source, facts_json, report_json, model, prompt_version FROM weekly_reports WHERE user_id = ? AND week_start = ?',
    [user.id, weekStart],
  );
  assert.ok(stored, 'report row should exist');
  assert.equal(stored.source, 'chesscom');
  assert.equal(stored.model, 'test-model');
  assert.equal(stored.prompt_version, 'weekly-v2');
  assert.equal(JSON.parse(stored.report_json).headline, goodReport.headline);

  const items = await d1.query(
    'SELECT kind, title, target_ref, position FROM weekly_plan_items WHERE user_id = ? ORDER BY position ASC',
    [user.id],
  );
  assert.equal(items.results.length, 2);
  assert.equal(items.results[0].kind, 'puzzle');
  assert.equal(items.results[1].target_ref, 'lucena');

  const run = await d1.first('SELECT status FROM weekly_runs WHERE user_id = ? AND week_start = ?', [
    user.id,
    weekStart,
  ]);
  assert.equal(run.status, 'delivered');
});

test('a week with no games still produces a maintenance report', async () => {
  const user = await registerUser();

  const res = await api('/api/user/weekly/generate', { method: 'POST', body: {}, token: user.token });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.facts.totals.games, 0);

  const stored = await d1.first('SELECT source FROM weekly_reports WHERE user_id = ?', [user.id]);
  assert.equal(stored.source, 'none');

  // The prompt must have told the model there was nothing to analyse.
  const lastPrompt = llmRequests.at(-1).body.messages.map((m) => m.content).join('\n');
  assert.match(lastPrompt, /本周没有对局/);
});

test('the report language follows the user preference', async () => {
  const user = await registerUser();
  await seedGames(user.id, 1);
  await d1.query(
    'INSERT INTO user_preferences (user_id, timezone, locale, updated_at) VALUES (?, ?, ?, ?)',
    [user.id, 'America/New_York', 'en', Date.now()],
  );

  const res = await api('/api/user/weekly/generate', { method: 'POST', body: {}, token: user.token });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.locale, 'en');
  assert.equal(res.json.timezone, 'America/New_York');

  const systemPrompt = llmRequests.at(-1).body.messages.find((m) => m.role === 'system').content;
  assert.match(systemPrompt, /You are a rigorous/);
});

test('refuses to generate for the current or a future week', async () => {
  const user = await registerUser();
  const res = await api('/api/user/weekly/generate', {
    method: 'POST',
    body: { weekStart: Date.now() + 7 * 86_400_000 },
    token: user.token,
  });
  assert.equal(res.status, 400);
  assert.equal(res.json.error, 'INVALID_WEEK_START');
});

test('model output that fails validation is reported and marks the run failed', async () => {
  const user = await registerUser();
  await seedGames(user.id, 1);
  llmMode = 'bad-json';

  const res = await api('/api/user/weekly/generate', { method: 'POST', body: {}, token: user.token });
  assert.equal(res.status, 502);
  assert.equal(res.json.error, 'LLM_REQUEST_FAILED');

  const run = await d1.first('SELECT status, attempts FROM weekly_runs WHERE user_id = ?', [user.id]);
  assert.equal(run.status, 'failed');
  assert.equal(run.attempts, 1);

  llmMode = 'ok';
});

test('a valid JSON payload with the wrong shape is a REPORT_INVALID', async () => {
  const user = await registerUser();
  await seedGames(user.id, 1);
  llmMode = 'shape';

  const res = await api('/api/user/weekly/generate', { method: 'POST', body: {}, token: user.token });
  assert.equal(res.status, 502);
  assert.equal(res.json.error, 'REPORT_INVALID');
  assert.ok(Array.isArray(res.json.issues) && res.json.issues.length > 0);

  const stored = await d1.first('SELECT id FROM weekly_reports WHERE user_id = ?', [user.id]);
  assert.equal(stored, null, 'an invalid report must not be persisted');

  llmMode = 'ok';
});
test('a provider failure surfaces as 502 and does not leave a report behind', async () => {
  const user = await registerUser();
  await seedGames(user.id, 1);
  llmMode = 'error';

  const res = await api('/api/user/weekly/generate', { method: 'POST', body: {}, token: user.token });
  assert.equal(res.status, 502);
  assert.equal(res.json.error, 'LLM_REQUEST_FAILED');

  const stored = await d1.first('SELECT id FROM weekly_reports WHERE user_id = ?', [user.id]);
  assert.equal(stored, null, 'no report row should be written on failure');

  const run = await d1.first('SELECT status FROM weekly_runs WHERE user_id = ?', [user.id]);
  assert.equal(run.status, 'failed');

  llmMode = 'ok';
});

test('without an API key the endpoint reports LLM_NOT_CONFIGURED', async () => {
  const user = await registerUser();
  const savedKey = process.env.LLM_API_KEY;
  delete process.env.LLM_API_KEY;

  try {
    const res = await api('/api/user/weekly/generate', { method: 'POST', body: {}, token: user.token });
    assert.equal(res.status, 503);
    assert.equal(res.json.error, 'LLM_NOT_CONFIGURED');
  } finally {
    process.env.LLM_API_KEY = savedKey;
  }
});


test('games played in the app are analysed alongside chess.com games', async () => {
  const user = await registerUser();
  const playedAt = weekStart + 3_600_000;

  await d1.query(
    `INSERT INTO match_records (id, user_id, timestamp, result, player_color, ai_elo, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      'site-1',
      user.id,
      playedAt,
      'win',
      'w',
      1200,
      JSON.stringify({
        id: 'site-1',
        timestamp: playedAt,
        playerColor: 'w',
        result: 'win',
        aiElo: 1200,
        timeControlLabel: '5+0',
        trainingModeName: '经典',
        movesCount: 32,
      }),
    ],
  );

  const res = await api('/api/user/weekly/generate', { method: 'POST', body: {}, token: user.token });
  assert.equal(res.status, 200, JSON.stringify(res.json));

  assert.equal(res.json.facts.site.games, 1);
  assert.equal(res.json.facts.site.winRate, 1);
  assert.equal(res.json.facts.site.averageMoves, 32);
  assert.equal(res.json.facts.totals.games, 0, 'chess.com totals must not include site games');

  const stored = await d1.first('SELECT source, facts_json FROM weekly_reports WHERE user_id = ?', [user.id]);
  assert.equal(stored.source, 'site');
  assert.match(stored.facts_json, /"site":\{"games":1/);

  // The prompt must have told the model these two populations are separate.
  const prompt = llmRequests.at(-1).body.messages.map((m) => m.content).join('\n');
  assert.match(prompt, /facts\.site/);
});

test('a week with both sources is stored as mixed', async () => {
  const user = await registerUser();
  await seedGames(user.id, 2);
  await d1.query(
    `INSERT INTO match_records (id, user_id, timestamp, result, player_color, ai_elo, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ['site-2', user.id, weekStart + 7_200_000, 'loss', 'b', 1300, JSON.stringify({ movesCount: 20 })],
  );

  const res = await api('/api/user/weekly/generate', { method: 'POST', body: {}, token: user.token });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.facts.totals.games, 2);
  assert.equal(res.json.facts.site.games, 1);

  const stored = await d1.first('SELECT source FROM weekly_reports WHERE user_id = ?', [user.id]);
  assert.equal(stored.source, 'mixed');
});

test('binding a chess.com username imports games before the report is built', async () => {
  const user = await registerUser();

  const linked = await api('/api/user/profile', {
    method: 'PATCH',
    body: { chessComUsername: 'bindingsmoke' },
    token: user.token,
  });
  assert.equal(linked.status, 200, JSON.stringify(linked.json));

  chessComCalls.length = 0;
  const res = await api('/api/user/weekly/generate', { method: 'POST', body: {}, token: user.token });
  assert.equal(res.status, 200, JSON.stringify(res.json));

  assert.ok(chessComCalls.length > 0, 'the generator pulled games from chess.com');
  assert.equal(res.json.facts.totals.games, 1, 'the imported game is analysed');
  assert.equal(res.json.facts.totals.losses, 1, 'player was black and got checkmated');
});
