// Integration test for POST /api/user/chesscom/sync.
//
// chess.com is stubbed by swapping globalThis.fetch for the duration of this file
// (tests run in their own process). Every other request — including this file's own
// calls to the app — passes through to the real fetch.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dataDir = await mkdtemp(path.join(tmpdir(), 'wizard-chess-sync-'));
process.env.WIZARD_CHESS_DATA_DIR = dataDir;
process.env.NODE_ENV = 'production';
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;

const { createServerApp } = await import('../server.ts');
const { CHESSCOM_USER_AGENT } = await import('../shared/chesscom.ts');

const now = new Date();
const currentMonthPath = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
const endTimeSeconds = Math.floor(now.getTime() / 1000) - 3600;

const games = [
  {
    uuid: 'g-white-win',
    rules: 'chess',
    time_class: 'blitz',
    end_time: endTimeSeconds,
    pgn: '[Event "Live Chess"]\n\n1. e4 e5 2. Nf3',
    white: { username: 'Syncer', result: 'win', rating: 1520 },
    black: { username: 'Rival', result: 'resigned', rating: 1490 },
  },
  {
    uuid: 'g-black-loss',
    rules: 'chess',
    time_class: 'rapid',
    end_time: endTimeSeconds - 60,
    pgn: '[Event "Live Chess"]\n\n1. d4 d5',
    white: { username: 'Rival', result: 'win', rating: 1480 },
    black: { username: 'Syncer', result: 'checkmated', rating: 1510 },
  },
];

const realFetch = globalThis.fetch;
let chessComMode = 'ok'; // ok | missing | rate-limited | server-error
const chessComRequests = [];

function stubResponse(status, payload) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input?.url;
  if (typeof url === 'string' && url.startsWith('https://api.chess.com/')) {
    chessComRequests.push({ url, userAgent: init?.headers?.['User-Agent'] });

    if (chessComMode === 'missing') return stubResponse(404, {});
    if (chessComMode === 'rate-limited') return stubResponse(429, {});
    if (chessComMode === 'server-error') return stubResponse(503, {});

    if (url.endsWith(`/games/${currentMonthPath}`)) {
      return stubResponse(200, { games });
    }
    return stubResponse(200, { games: [] });
  }
  return realFetch(input, init);
};

let server;
let baseUrl;
let d1;
let token;

const CSRF = { 'x-requested-with': 'WizardChess' };

async function api(pathname, { method = 'GET', body, auth = true } = {}) {
  const headers = { ...CSRF };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth && token) headers.authorization = `Bearer ${token}`;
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

before(async () => {
  const created = await createServerApp({ rateLimit: { disabled: true } });
  d1 = created.d1;
  server = created.app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const registered = await api('/api/auth/register', {
    method: 'POST',
    auth: false,
    body: {
      username: `syncer_${Date.now().toString(36)}`,
      email: `syncer_${Date.now().toString(36)}@example.com`,
      password: 'correct-horse-9',
    },
  });
  assert.equal(registered.status, 201, 'test user should register');
  token = registered.json.sessionToken;
});

after(async () => {
  globalThis.fetch = realFetch;
  if (server) await new Promise((resolve) => server.close(resolve));
  d1?.close();
  await rm(dataDir, { recursive: true, force: true });
});

test('sync requires a chess.com username on the profile', async () => {
  const res = await api('/api/user/chesscom/sync', { method: 'POST', body: {} });
  assert.equal(res.status, 400);
  assert.equal(res.json.error, 'CHESSCOM_USERNAME_MISSING');
});

test('first sync imports games and records them with the right shape', async () => {
  const profile = await api('/api/user/profile', {
    method: 'PATCH',
    body: { chessComUsername: 'Syncer' },
  });
  assert.equal(profile.status, 200);

  const res = await api('/api/user/chesscom/sync', { method: 'POST', body: {} });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.username, 'syncer');
  assert.equal(res.json.fetched, 2);
  assert.equal(res.json.inserted, 2);
  assert.equal(res.json.skipped, 0);
  assert.equal(res.json.requests, 2, 'two months planned on a first sync');

  // The requests carried the identifying User-Agent chess.com requires.
  assert.deepEqual([...new Set(chessComRequests.map((r) => r.userAgent))], [CHESSCOM_USER_AGENT]);

  const rows = await d1.query(
    'SELECT external_id, end_time, time_class, player_color, result, player_rating, opponent_rating, pgn FROM external_games ORDER BY end_time ASC',
  );
  assert.equal(rows.results.length, 2);

  const [loss, win] = rows.results;
  assert.equal(win.external_id, 'g-white-win');
  assert.equal(win.player_color, 'white');
  assert.equal(win.result, 'win');
  assert.equal(win.time_class, 'blitz');
  assert.equal(win.end_time, endTimeSeconds * 1000, 'end_time is stored in milliseconds');
  assert.ok(win.pgn.includes('1. e4 e5'));

  assert.equal(loss.external_id, 'g-black-loss');
  assert.equal(loss.player_color, 'black');
  assert.equal(loss.result, 'loss');
});

test('a second sync is idempotent', async () => {
  const res = await api('/api/user/chesscom/sync', { method: 'POST', body: {} });
  assert.equal(res.status, 200);
  assert.equal(res.json.fetched, 2);
  assert.equal(res.json.inserted, 0);
  assert.equal(res.json.skipped, 2);

  const count = await d1.query('SELECT COUNT(*) AS n FROM external_games');
  assert.equal(count.results[0].n, 2);
});

test('an unknown chess.com player surfaces as 404', async () => {
  await api('/api/user/profile', { method: 'PATCH', body: { chessComUsername: 'ghost_user' } });
  chessComMode = 'missing';

  const res = await api('/api/user/chesscom/sync', { method: 'POST', body: {} });
  assert.equal(res.status, 404);
  assert.equal(res.json.error, 'CHESSCOM_USER_NOT_FOUND');

  chessComMode = 'ok';
});

test('a chess.com rate limit surfaces as 429 and does not corrupt state', async () => {
  await api('/api/user/profile', { method: 'PATCH', body: { chessComUsername: 'syncer' } });
  chessComMode = 'rate-limited';

  const res = await api('/api/user/chesscom/sync', { method: 'POST', body: {} });
  assert.equal(res.status, 429);
  assert.equal(res.json.error, 'CHESSCOM_RATE_LIMITED');

  chessComMode = 'ok';
  const count = await d1.query('SELECT COUNT(*) AS n FROM external_games');
  assert.equal(count.results[0].n, 2, 'failed sync must not have inserted or deleted anything');
});

test('an upstream failure surfaces as 502', async () => {
  chessComMode = 'server-error';
  const res = await api('/api/user/chesscom/sync', { method: 'POST', body: {} });
  assert.equal(res.status, 502);
  assert.equal(res.json.error, 'CHESSCOM_UPSTREAM_ERROR');
  chessComMode = 'ok';
});
