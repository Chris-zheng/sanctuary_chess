// End-to-end API tests for Phase 2B: Lichess profile binding, Mistake Vault
// CRUD + SM-2 review transitions, and strict cross-account isolation.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { listenOnSafePort } from './listen.mjs';

const dataDir = await mkdtemp(path.join(tmpdir(), 'wizard-chess-mistakes-'));
process.env.WIZARD_CHESS_DATA_DIR = dataDir;
process.env.NODE_ENV = 'production';
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;

const { createServerApp } = await import('../server.ts');

let server;
let baseUrl;
let d1;

before(async () => {
  const created = await createServerApp({ rateLimit: { disabled: true } });
  d1 = created.d1;
  const listening = await listenOnSafePort(created.app);
  server = listening.server;
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  d1?.close();
  await rm(dataDir, { recursive: true, force: true });
});

const CSRF = { 'x-requested-with': 'WizardChess' };
const SAMPLE_FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';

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
    // ignore non-JSON
  }
  return { status: res.status, json, text };
}

let seq = 0;
async function registerUser(overrides = {}) {
  seq += 1;
  const username = overrides.username ?? `p2b_user_${Date.now().toString(36)}_${seq}`;
  const res = await api('/api/auth/register', {
    method: 'POST',
    body: {
      username,
      email: `${username}@example.com`,
      password: 'correct-horse-9',
      ...overrides,
    },
  });
  assert.equal(res.status, 201, `register failed: ${res.text}`);
  return { token: res.json.sessionToken, user: res.json.user };
}

test('registration and PATCH /api/user/profile validate and independently update Chess.com and Lichess handles', async () => {
  const bad = await api('/api/auth/register', {
    method: 'POST',
    body: {
      username: 'bad_lich_user',
      email: 'bad_lich@example.com',
      password: 'correct-horse-9',
      lichessUsername: 'x',
    },
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error, 'INVALID_LICHESS_USERNAME');

  const { token, user } = await registerUser({
    chessComUsername: 'Hikaru',
    lichessUsername: 'DrNykterstein',
  });
  assert.equal(user.chessComUsername, 'hikaru');
  assert.equal(user.lichessUsername, 'drnykterstein');

  // Updating ONLY lichessUsername must NOT wipe chessComUsername
  const patchLichess = await api('/api/user/profile', {
    method: 'PATCH',
    token,
    body: { lichessUsername: 'Alireza2003' },
  });
  assert.equal(patchLichess.status, 200);
  assert.equal(patchLichess.json.chessComUsername, 'hikaru');
  assert.equal(patchLichess.json.lichessUsername, 'alireza2003');
  assert.equal(patchLichess.json.coachReportCleared, false);

  // Updating ONLY chessComUsername must NOT wipe lichessUsername
  const patchChessCom = await api('/api/user/profile', {
    method: 'PATCH',
    token,
    body: { chessComUsername: 'MagnusCarlsen' },
  });
  assert.equal(patchChessCom.status, 200);
  assert.equal(patchChessCom.json.chessComUsername, 'magnuscarlsen');
  assert.equal(patchChessCom.json.lichessUsername, 'alireza2003');

  // Verify via /api/auth/me and /api/user/sync
  const me = await api('/api/auth/me', { token });
  assert.equal(me.status, 200);
  assert.equal(me.json.user.chessComUsername, 'magnuscarlsen');
  assert.equal(me.json.user.lichessUsername, 'alireza2003');
});

test('Mistake Vault CRUD, deduplication, SM-2 review progression, and strict account isolation', async () => {
  const alice = await registerUser();
  const bob = await registerUser();

  // Unauthenticated access rejected
  const anon = await api('/api/user/mistakes');
  assert.equal(anon.status, 401);

  // Batch insert with 1 duplicate + 1 invalid card
  const postRes = await api('/api/user/mistakes', {
    method: 'POST',
    token: alice.token,
    body: {
      cards: [
        {
          source: 'lichess',
          sourceGameId: 'lich-99',
          ply: 12,
          fen: SAMPLE_FEN,
          playerColor: 'w',
          playedUci: 'f1b5',
          bestUci: 'd2d4',
          playedSan: 'Bb5',
          bestSan: 'd4',
          evalBeforeCp: 40,
          evalAfterCp: -210,
          winLossPct: 24.5,
          phase: 'opening',
          openingName: 'Ruy Lopez',
          aiElo: 1500,
          note: 'Missed central break',
        },
        // Exact duplicate of the above
        {
          source: 'lichess',
          sourceGameId: 'lich-99',
          ply: 12,
          fen: SAMPLE_FEN,
          playerColor: 'w',
          playedUci: 'f1b5',
          bestUci: 'd2d4',
          winLossPct: 24.5,
          phase: 'opening',
        },
        // Malformed card (should be skipped cleanly, not 500)
        {
          source: 'lichess',
          sourceGameId: 'bad',
          ply: 1,
          fen: 'invalid',
          playerColor: 'w',
          playedUci: 'e2e4',
          bestUci: 'e2e4',
          winLossPct: 10,
          phase: 'opening',
        },
      ],
    },
  });
  assert.equal(postRes.status, 201);
  assert.equal(postRes.json.saved, 1);
  assert.equal(postRes.json.cards.length, 1);
  assert.equal(postRes.json.stats.dueNow, 1);

  const cardId = postRes.json.cards[0].id;
  assert.ok(cardId);

  // Bob sees ZERO of Alice's cards
  const bobGet = await api('/api/user/mistakes', { token: bob.token });
  assert.equal(bobGet.status, 200);
  assert.equal(bobGet.json.cards.length, 0);
  assert.equal(bobGet.json.stats.total, 0);

  // Bob CANNOT review or delete Alice's card (must receive 404)
  const bobReview = await api('/api/user/mistakes/review', {
    method: 'POST',
    token: bob.token,
    body: { cardId, grade: 'good' },
  });
  assert.equal(bobReview.status, 404);

  const bobDelete = await api(`/api/user/mistakes/${encodeURIComponent(cardId)}`, {
    method: 'DELETE',
    token: bob.token,
  });
  assert.equal(bobDelete.status, 404);

  // Invalid review grade rejected with 400
  const badGrade = await api('/api/user/mistakes/review', {
    method: 'POST',
    token: alice.token,
    body: { cardId, grade: 'perfect' },
  });
  assert.equal(badGrade.status, 400);
  assert.equal(badGrade.json.error, 'INVALID_REVIEW');

  // Alice reviews card as 'good' -> interval 1d, repetitions 1, dueNow becomes 0
  const rev1 = await api('/api/user/mistakes/review', {
    method: 'POST',
    token: alice.token,
    body: { cardId, grade: 'good' },
  });
  assert.equal(rev1.status, 200);
  assert.equal(rev1.json.card.repetitions, 1);
  assert.equal(rev1.json.card.intervalDays, 1);

  const aliceStatsAfterGood = await api('/api/user/mistakes', { token: alice.token });
  assert.equal(aliceStatsAfterGood.status, 200);
  assert.equal(aliceStatsAfterGood.json.stats.dueNow, 0);

  // Alice reviews card as 'again' -> resets repetitions to 0, increments lapses to 1
  const rev2 = await api('/api/user/mistakes/review', {
    method: 'POST',
    token: alice.token,
    body: { cardId, grade: 'again' },
  });
  assert.equal(rev2.status, 200);
  assert.equal(rev2.json.card.repetitions, 0);
  assert.equal(rev2.json.card.lapses, 1);

  // Alice deletes her own card
  const del = await api(`/api/user/mistakes/${encodeURIComponent(cardId)}`, {
    method: 'DELETE',
    token: alice.token,
  });
  assert.equal(del.status, 200);

  const aliceAfter = await api('/api/user/mistakes', { token: alice.token });
  assert.equal(aliceAfter.status, 200);
  assert.equal(aliceAfter.json.cards.length, 0);
});
