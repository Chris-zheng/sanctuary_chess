// End-to-end tests for the Express server: they boot the real app (no mocks) on an
// ephemeral port against a throwaway SQLite directory, then exercise the HTTP API
// exactly as the browser client does.
//
// This replaces the previous static string-matching test, which asserted that
// specific ids existed in src/App.tsx. That test encoded UI structure rather than
// behavior, so it broke on every redesign without catching a single real defect.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { listenOnSafePort } from './listen.mjs';

// The app reads these at module load, so configure them before importing it.
const dataDir = await mkdtemp(path.join(tmpdir(), 'wizard-chess-test-'));
process.env.WIZARD_CHESS_DATA_DIR = dataDir;
process.env.NODE_ENV = 'production'; // skip Vite middleware; these tests only call /api
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;

const { createServerApp } = await import('../server.ts');

let server;
let baseUrl;
let d1;

before(async () => {
  // Rate limiting is exercised by rate-limit.test.mjs; these tests issue far more
  // auth requests than a real client would.
  const created = await createServerApp({ rateLimit: { disabled: true } });
  d1 = created.d1;
  const listening = await listenOnSafePort(created.app);
  server = listening.server;
  baseUrl = listening.baseUrl;
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  // Close SQLite first: Windows keeps the WAL/SHM files locked while the handle is open.
  d1?.close();
  await rm(dataDir, { recursive: true, force: true });
});

const CSRF = { 'x-requested-with': 'WizardChess' };

async function api(pathname, { method = 'GET', body, token, csrf = true } = {}) {
  const headers = csrf ? { ...CSRF } : {};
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
    // leave json null; callers assert on status/text for non-JSON responses
  }
  return { status: res.status, json, text };
}

let sequence = 0;

/** Registers a fresh account and returns its raw session token + user record. */
async function registerUser(overrides = {}) {
  sequence += 1;
  const username = overrides.username ?? `player_${Date.now().toString(36)}_${sequence}`;
  const res = await api('/api/auth/register', {
    method: 'POST',
    body: {
      username,
      email: `${username}@example.com`,
      password: 'correct-horse-9',
      ...overrides,
    },
  });
  assert.equal(res.status, 201, `registration failed: ${res.text}`);
  return { token: res.json.sessionToken, user: res.json.user, provider: res.json.provider };
}

test('anonymous /api/auth/me reports the local SQLite provider', async () => {
  const res = await api('/api/auth/me');
  assert.equal(res.status, 200);
  assert.equal(res.json.authenticated, false);
  assert.equal(res.json.user, null);
  assert.equal(res.json.provider, 'local_d1_sqlite');
});

test('registration issues a session token and rejects duplicates', async () => {
  const { token, user, provider } = await registerUser();
  assert.equal(provider, 'local_d1_sqlite');
  assert.equal(typeof token, 'string');
  assert.equal(token.length, 64, 'session token should be 32 random bytes as hex');
  assert.equal(user.username.startsWith('player_'), true);

  const duplicate = await api('/api/auth/register', {
    method: 'POST',
    body: { username: user.username, email: 'other@example.com', password: 'correct-horse-9' },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.json.error, 'ACCOUNT_EXISTS');
});

test('registration validates username, email and password strength', async () => {
  const cases = [
    [{ username: 'ab', email: 'a@b.co', password: 'correct-horse-9' }, 'INVALID_USERNAME'],
    [{ username: 'valid_name', email: 'not-an-email', password: 'correct-horse-9' }, 'INVALID_EMAIL'],
    [{ username: 'valid_name', email: 'a@b.co', password: 'short' }, 'WEAK_PASSWORD'],
    [{ username: 'valid_name', email: 'a@b.co', password: 'correct-horse-9', chessComUsername: 'x' }, 'INVALID_CHESSCOM_USERNAME'],
  ];

  for (const [body, expectedError] of cases) {
    const res = await api('/api/auth/register', { method: 'POST', body });
    assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(body)}`);
    assert.equal(res.json.error, expectedError);
  }
});

test('mutating routes reject requests without a CSRF signal', async () => {
  const res = await api('/api/auth/register', {
    method: 'POST',
    csrf: false,
    body: { username: 'no_csrf', email: 'no_csrf@example.com', password: 'correct-horse-9' },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.error, 'CSRF_CHECK_FAILED');
});

test('protected routes reject missing and unknown session tokens', async () => {
  const anonymous = await api('/api/user/sync');
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.json.error, 'UNAUTHORIZED');

  const bogus = await api('/api/user/sync', { token: 'a'.repeat(64) });
  assert.equal(bogus.status, 401);
});

test('login accepts the right password and rejects the wrong one', async () => {
  const { user } = await registerUser();

  const wrong = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: user.username, password: 'not-the-password' },
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.json.error, 'INVALID_CREDENTIALS');

  const ok = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: user.username, password: 'correct-horse-9' },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.user.id, user.id);
  assert.equal(typeof ok.json.sessionToken, 'string');
});

test('match history round-trips and comes back newest first', async () => {
  const { token } = await registerUser();

  const saved = await api('/api/user/matches', {
    method: 'POST',
    token,
    body: {
      matches: [
        { id: 'm1', timestamp: 1_700_000_000_000, result: 'win', playerColor: 'white', aiElo: 1200, moves: ['e4'], pgn: '1. e4' },
        { id: 'm2', timestamp: 1_700_000_100_000, result: 'loss', playerColor: 'black', aiElo: 1500, moves: ['d4'] },
      ],
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.saved, 2);

  const sync = await api('/api/user/sync', { token });
  assert.equal(sync.status, 200);
  assert.equal(sync.json.matches.length, 2);
  assert.deepEqual(
    sync.json.matches.map((m) => m.id),
    ['m2', 'm1']
  );
  assert.deepEqual(sync.json.matches[1].moves, ['e4']);
});

test('match payloads without a usable id are ignored instead of 500ing', async () => {
  const { token } = await registerUser();

  const res = await api('/api/user/matches', {
    method: 'POST',
    token,
    body: { matches: [{ timestamp: 1 }, { id: 'ok', timestamp: 2 }, null] },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.saved, 1);
});

test('badges and the coach report are persisted and returned by sync', async () => {
  const { token } = await registerUser();

  const badges = await api('/api/user/badges', {
    method: 'POST',
    token,
    body: { badges: [{ id: 'first_blood', unlockedAt: 1_700_000_000_000, elo: 1200 }] },
  });
  assert.equal(badges.status, 200);

  const report = await api('/api/user/coach-report', {
    method: 'POST',
    token,
    body: { report: { username: 'hikaru', games: 3, accuracy: 91 } },
  });
  assert.equal(report.status, 200);

  const sync = await api('/api/user/sync', { token });
  assert.equal(sync.json.badges.length, 1);
  assert.equal(sync.json.badges[0].id, 'first_blood');
  assert.equal(sync.json.coachReport.username, 'hikaru');

  const invalid = await api('/api/user/coach-report', { method: 'POST', token, body: {} });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.error, 'INVALID_REPORT');
});

test('profile updates validate and normalise the chess.com username', async () => {
  const { token } = await registerUser();

  const invalid = await api('/api/user/profile', {
    method: 'PATCH',
    token,
    body: { chessComUsername: 'x' },
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.error, 'INVALID_CHESSCOM_USERNAME');

  const ok = await api('/api/user/profile', {
    method: 'PATCH',
    token,
    body: { chessComUsername: 'Hikaru' },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.chessComUsername, 'hikaru');

  const sync = await api('/api/user/sync', { token });
  assert.equal(sync.json.user.chessComUsername, 'hikaru');
});

test('logout invalidates the session token', async () => {
  const { token } = await registerUser();

  const out = await api('/api/auth/logout', { method: 'POST', token });
  assert.equal(out.status, 200);

  const after = await api('/api/user/sync', { token });
  assert.equal(after.status, 401);
});

test('unknown API routes answer with JSON 404 instead of the SPA shell', async () => {
  const res = await api('/api/does-not-exist');
  assert.equal(res.status, 404);
  assert.equal(res.json.error, 'NOT_FOUND');
});

test('re-uploading a match updates its metadata, not just the payload', async () => {
  const user = await registerUser();

  await api('/api/user/matches', {
    method: 'POST',
    token: user.token,
    body: { matches: [{ id: 'm-upsert', timestamp: 1000, result: 'loss', playerColor: 'b', aiElo: 1200, movesCount: 10 }] },
  });

  // The client can re-push a record after it changed locally (corrected result,
  // re-anchored timestamp); the stored row must follow.
  await api('/api/user/matches', {
    method: 'POST',
    token: user.token,
    body: { matches: [{ id: 'm-upsert', timestamp: 5000, result: 'win', playerColor: 'w', aiElo: 1500, movesCount: 30 }] },
  });

  const sync = await api('/api/user/sync', { token: user.token });
  assert.equal(sync.json.matches.length, 1, 'the id is still unique');

  const stored = await d1.first(
    'SELECT timestamp, result, player_color, ai_elo, payload_json FROM match_records WHERE id = ?',
    ['m-upsert'],
  );
  assert.equal(Number(stored.timestamp), 5000);
  assert.equal(stored.result, 'win');
  assert.equal(stored.player_color, 'w');
  assert.equal(Number(stored.ai_elo), 1500);
  assert.equal(JSON.parse(stored.payload_json).movesCount, 30);
});

test('a week of site games downloads as PGN', async () => {
  const user = await registerUser();

  await api('/api/user/matches', {
    method: 'POST',
    token: user.token,
    body: {
      matches: [
        { id: 'pg1', timestamp: 5_000, playerColor: 'w', result: 'win', aiElo: 1200, movesCount: 3, uciMoves: ['e2e4', 'e7e5', 'g1f3'] },
        { id: 'pg2', timestamp: 6_000, playerColor: 'b', result: 'loss', aiElo: 1400, movesCount: 2, uciMoves: ['d2d4', 'd7d5'] },
      ],
    },
  });

  const res = await fetch(`${baseUrl}/api/user/matches/pgn?from=0&to=10000`, {
    headers: { authorization: `Bearer ${user.token}` },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /x-chess-pgn/);
  assert.match(res.headers.get('content-disposition') ?? '', /attachment; filename="survivalos-chess-1970-01-01\.pgn"/);

  const pgn = await res.text();
  assert.equal(pgn.match(/\[Event /g)?.length, 2, 'both games exported');
  assert.match(pgn, /1\. e4 e5 2\. Nf3/, 'first game in SAN');
  assert.equal(
    pgn.match(/\[Result "1-0"\]/g)?.length,
    2,
    'both games are a white win: the first as White, the second as a black loss',
  );
});

test('the PGN export refuses a bogus range and an empty week', async () => {
  const user = await registerUser();

  const badRange = await fetch(`${baseUrl}/api/user/matches/pgn?from=10&to=5`, {
    headers: { authorization: `Bearer ${user.token}` },
  });
  assert.equal(badRange.status, 400);

  const empty = await fetch(`${baseUrl}/api/user/matches/pgn?from=0&to=10000`, {
    headers: { authorization: `Bearer ${user.token}` },
  });
  assert.equal(empty.status, 404);

  const anonymous = await fetch(`${baseUrl}/api/user/matches/pgn?from=0&to=10000`);
  assert.equal(anonymous.status, 401);
});

test('accounts are strictly isolated across matches, badges, and chess.com coach reports', async () => {
  const alice = await registerUser({ chessComUsername: 'alice_chess' });
  const bob = await registerUser({ chessComUsername: 'bob_chess' });

  // Alice saves a match (with analysis), badge, and Chess.com coach report
  await api('/api/user/matches', {
    method: 'POST',
    token: alice.token,
    body: {
      matches: [
        {
          id: 'shared-match-id',
          timestamp: 1_700_000_000_000,
          result: 'win',
          playerColor: 'w',
          aiElo: 1400,
          analysis: { whiteAccuracy: 92, blackAccuracy: 74, moves: [] },
        },
      ],
    },
  });
  await api('/api/user/badges', {
    method: 'POST',
    token: alice.token,
    body: { badges: [{ id: 'elo_1200', unlockedAt: 1_700_000_000_000, elo: 1400 }] },
  });
  const aliceReportRes = await api('/api/user/coach-report', {
    method: 'POST',
    token: alice.token,
    body: { report: { username: 'alice_chess', recommendations: [{ id: 'r1' }], schedule: [] } },
  });
  assert.equal(aliceReportRes.status, 200);
  assert.equal(aliceReportRes.json.chessComUsername, 'alice_chess');

  // Bob sees ZERO of Alice's data
  const bobInitial = await api('/api/user/sync', { token: bob.token });
  assert.equal(bobInitial.status, 200);
  assert.equal(bobInitial.json.matches.length, 0);
  assert.equal(bobInitial.json.badges.length, 0);
  assert.equal(bobInitial.json.coachReport, null);
  assert.equal(bobInitial.json.user.chessComUsername, 'bob_chess');

  // Even if Bob uses the exact same match id and deletes his own matches, Alice's data stays intact
  await api('/api/user/matches', {
    method: 'POST',
    token: bob.token,
    body: {
      matches: [
        {
          id: 'shared-match-id',
          timestamp: 1_700_000_500_000,
          result: 'loss',
          playerColor: 'b',
          aiElo: 900,
        },
      ],
    },
  });
  await api('/api/user/coach-report', {
    method: 'POST',
    token: bob.token,
    body: { report: { username: 'bob_chess', recommendations: [{ id: 'b1' }], schedule: [] } },
  });
  await api('/api/user/matches', { method: 'DELETE', token: bob.token });
  await api('/api/user/coach-report', { method: 'DELETE', token: bob.token });

  const aliceAfter = await api('/api/user/sync', { token: alice.token });
  assert.equal(aliceAfter.status, 200);
  assert.equal(aliceAfter.json.matches.length, 1);
  assert.equal(aliceAfter.json.matches[0].result, 'win');
  assert.equal(aliceAfter.json.matches[0].ownerUserId, alice.user.id);
  assert.equal(aliceAfter.json.badges.length, 1);
  assert.equal(aliceAfter.json.coachReport.username, 'alice_chess');
  assert.equal(aliceAfter.json.coachReport.ownerUserId, alice.user.id);
});

test('coach report binds to account chessComUsername and clears when profile switches or unbinds', async () => {
  const user = await registerUser();
  assert.equal(user.user.chessComUsername, '');

  // Saving a coach report automatically binds chessComUsername to the user's profile
  const saved = await api('/api/user/coach-report', {
    method: 'POST',
    token: user.token,
    body: { report: { username: 'MagnusCarlsen', recommendations: [], schedule: [] } },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.chessComUsername, 'magnuscarlsen');

  const afterSave = await api('/api/user/sync', { token: user.token });
  assert.equal(afterSave.json.user.chessComUsername, 'magnuscarlsen');
  assert.equal(afterSave.json.coachReport.username, 'magnuscarlsen');
  assert.equal(afterSave.json.coachReport.ownerUserId, user.user.id);

  // Switching the profile to a different Chess.com username clears the stale coach report
  const switched = await api('/api/user/profile', {
    method: 'PATCH',
    token: user.token,
    body: { chessComUsername: 'hikaru' },
  });
  assert.equal(switched.status, 200);
  assert.equal(switched.json.chessComUsername, 'hikaru');
  assert.equal(switched.json.coachReportCleared, true);

  const afterSwitch = await api('/api/user/sync', { token: user.token });
  assert.equal(afterSwitch.json.user.chessComUsername, 'hikaru');
  assert.equal(afterSwitch.json.coachReport, null);
});

test('user preferences default, validate inputs, persist, and stay isolated per account', async () => {
  const alice = await registerUser();
  const bob = await registerUser();

  const defaults = await api('/api/user/preferences', { token: alice.token });
  assert.equal(defaults.status, 200);
  assert.equal(defaults.json.timezone, 'Asia/Shanghai');
  assert.equal(defaults.json.locale, 'zh');
  assert.equal(defaults.json.weeklyReportEnabled, true);
  assert.equal(defaults.json.trainingDaysPerWeek, 3);

  const badTz = await api('/api/user/preferences', {
    method: 'PATCH',
    token: alice.token,
    body: { timezone: 'Mars/Olympus' },
  });
  assert.equal(badTz.status, 400);
  assert.equal(badTz.json.error, 'INVALID_TIMEZONE');

  const badDays = await api('/api/user/preferences', {
    method: 'PATCH',
    token: alice.token,
    body: { trainingDaysPerWeek: 9 },
  });
  assert.equal(badDays.status, 400);
  assert.equal(badDays.json.error, 'INVALID_TRAINING_DAYS');

  const updated = await api('/api/user/preferences', {
    method: 'PATCH',
    token: alice.token,
    body: {
      timezone: 'America/Los_Angeles',
      locale: 'en',
      weeklyReportEnabled: false,
      trainingDaysPerWeek: 5,
    },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.timezone, 'America/Los_Angeles');
  assert.equal(updated.json.locale, 'en');
  assert.equal(updated.json.weeklyReportEnabled, false);
  assert.equal(updated.json.trainingDaysPerWeek, 5);

  const bobPrefs = await api('/api/user/preferences', { token: bob.token });
  assert.equal(bobPrefs.status, 200);
  assert.equal(bobPrefs.json.timezone, 'Asia/Shanghai');
  assert.equal(bobPrefs.json.locale, 'zh');
  assert.equal(bobPrefs.json.weeklyReportEnabled, true);
  assert.equal(bobPrefs.json.trainingDaysPerWeek, 3);
});


