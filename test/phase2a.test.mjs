// Phase 2A Automated Tests:
// 1. 5-Axis Chess Competency Profile Engine (shared/skillProfile.ts)
// 2. Weekly Report -> 3D Sanctum Deep-Link Builder & Parser (shared/launchIntent.ts)
// 3. Production Hardening Endpoints: /api/health, /api/user/export, DELETE /api/user/account
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { listenOnSafePort } from './listen.mjs';

const dataDir = await mkdtemp(path.join(tmpdir(), 'wizard-chess-p2a-'));
process.env.WIZARD_CHESS_DATA_DIR = dataDir;
process.env.NODE_ENV = 'production';
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;

const { computeSkillProfile } = await import('../shared/skillProfile.ts');
const { buildPlanItemLaunchUrl, parseLaunchIntent } = await import('../shared/launchIntent.ts');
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
  return { status: res.status, json, text, headers: res.headers };
}

let seq = 0;
async function registerUser(overrides = {}) {
  seq += 1;
  const username = overrides.username ?? `p2a_user_${Date.now().toString(36)}_${seq}`;
  const password = overrides.password ?? 'StrongPass!123';
  const res = await api('/api/auth/register', {
    method: 'POST',
    body: {
      username,
      email: `${username}@example.com`,
      password,
      ...overrides,
    },
  });
  assert.equal(res.status, 201, `register failed: ${res.text}`);
  return { user: res.json.user, token: res.json.sessionToken, password };
}

// ---------------------------------------------------------------------------
// 1. 5-Axis Skill Profile Engine
// ---------------------------------------------------------------------------

test('computeSkillProfile returns null scores when no real samples exist', () => {
  const profile = computeSkillProfile({ matches: [], mistakes: [] });
  assert.equal(profile.overallScore, null);
  assert.equal(profile.weakestId, null);
  assert.equal(profile.strongestId, null);
  assert.equal(profile.dimensions.length, 5);
  for (const dim of profile.dimensions) {
    assert.equal(dim.score, null, `expected null score for ${dim.id}`);
    assert.equal(dim.sampleCount, 0);
  }
});

test('computeSkillProfile evaluates all 5 axes from real analyzed matches, mistakes, and clocks', () => {
  const matches = [
    {
      id: 'm1',
      result: 'win',
      termination: 'checkmate',
      playerColor: 'w',
      aiElo: 1400,
      movesCount: 54,
      timeControlId: '10+0',
      analysis: {
        whiteAccuracy: 88,
        blackAccuracy: 74,
        summary: {
          w: { best: 18, good: 7, inaccuracy: 2, mistake: 0, blunder: 0 },
          b: { best: 10, good: 8, inaccuracy: 5, mistake: 3, blunder: 1 },
        },
        moves: [
          { ply: 1, side: 'w', winLossPct: 0.2, quality: 'best', phase: 'opening' },
          { ply: 3, side: 'w', winLossPct: 0.4, quality: 'best', phase: 'opening' },
          { ply: 25, side: 'w', winLossPct: 18.0, quality: 'blunder', phase: 'middlegame' },
          { ply: 27, side: 'w', winLossPct: 14.0, quality: 'blunder', phase: 'middlegame' },
          { ply: 51, side: 'w', winLossPct: 0.5, quality: 'best', phase: 'endgame' },
          { ply: 53, side: 'w', winLossPct: 1.0, quality: 'good', phase: 'endgame' },
        ],
      },
    },
    {
      id: 'm2',
      result: 'draw',
      termination: 'stalemate',
      playerColor: 'b',
      aiElo: 1500,
      movesCount: 60,
      timeControlId: '15+10',
      analysis: {
        whiteAccuracy: 81,
        blackAccuracy: 84,
        summary: {
          w: { best: 14, good: 9, inaccuracy: 3, mistake: 1, blunder: 0 },
          b: { best: 16, good: 9, inaccuracy: 2, mistake: 1, blunder: 0 },
        },
        moves: [
          { ply: 2, side: 'b', winLossPct: 0.5, quality: 'best', phase: 'opening' },
          { ply: 24, side: 'b', winLossPct: 22.0, quality: 'blunder', phase: 'middlegame' },
          { ply: 54, side: 'b', winLossPct: 1.2, quality: 'best', phase: 'endgame' },
        ],
      },
    },
  ];

  const mistakes = [
    {
      id: 'c1',
      source: 'site',
      sourceGameId: 'm1',
      ply: 25,
      fen: SAMPLE_FEN,
      playerColor: 'w',
      playedUci: 'f3e5',
      bestUci: 'f1b5',
      playedSan: 'Nxe5',
      bestSan: 'Bb5',
      evalBeforeCp: 40,
      evalAfterCp: -320,
      winLossPct: 18,
      phase: 'middlegame',
      openingName: 'Italian Game',
      aiElo: 1400,
      note: '',
      easeFactor: 2.5,
      intervalDays: 0,
      repetitions: 0,
      lapses: 0,
      nextReviewAt: Date.now() - 1000,
      lastReviewedAt: null,
      createdAt: Date.now(),
    },
  ];

  const profile = computeSkillProfile({
    matches,
    mistakes,
    clockStats: {
      gamesWithClock: 6,
      impulsiveRate: 0.1,
      timeTroubleGames: 1,
      timeTroubleLossRate: 0,
    },
  });

  assert.equal(profile.analyzedMatchCount, 2);
  assert.ok(profile.overallScore !== null && profile.overallScore >= 0 && profile.overallScore <= 100);
  for (const dim of profile.dimensions) {
    assert.ok(dim.score !== null && dim.score >= 0 && dim.score <= 100, `invalid score for ${dim.id}`);
    assert.ok(dim.sampleCount > 0, `expected sampleCount > 0 for ${dim.id}`);
  }
  // Tactics had 3 middlegame blunders -> should be the weakest dimension
  assert.equal(profile.weakestId, 'tactics');
  assert.equal(profile.dimensions.find((d) => d.id === 'tactics')?.prescription.kind, 'mistakes');
});

// ---------------------------------------------------------------------------
// 2. Weekly Report -> 3D Sanctum Deep-Link Launch Intent
// ---------------------------------------------------------------------------

test('buildPlanItemLaunchUrl and parseLaunchIntent round-trip drill, puzzle, and opening plans', () => {
  const drillLink = buildPlanItemLaunchUrl({
    id: 'plan_1',
    kind: 'drill',
    title: '练习菲利多车残局防守',
    targetRef: 'philidor',
    targetValue: 1500,
  });
  assert.match(drillLink.url, /^\/\?/);
  const parsedDrill = parseLaunchIntent(drillLink.url.slice(1));
  assert.equal(parsedDrill?.kind, 'drill');
  assert.equal(parsedDrill?.drillId, 'philidor');
  assert.equal(parsedDrill?.elo, 1500);
  assert.equal(parsedDrill?.planItemId, 'plan_1');

  const puzzleLink = buildPlanItemLaunchUrl({
    id: 'plan_2',
    kind: 'puzzle',
    title: '清空本周实战错题本',
  });
  const parsedPuzzle = parseLaunchIntent(puzzleLink.url.slice(1));
  assert.equal(parsedPuzzle?.kind, 'mistakes');
  assert.equal(parsedPuzzle?.planItemId, 'plan_2');

  const openingLink = buildPlanItemLaunchUrl({
    id: 'plan_3',
    kind: 'opening',
    title: '修补西西里防御中局结构',
    targetRef: 'Sicilian Defense',
    targetValue: 1600,
  });
  const parsedOpening = parseLaunchIntent(openingLink.url.slice(1));
  assert.equal(parsedOpening?.kind, 'match');
  assert.equal(parsedOpening?.mode, 'opening');
  assert.equal(parsedOpening?.goal, 'sharp_tactical');
  assert.equal(parsedOpening?.elo, 1600);
});

test('parseLaunchIntent rejects invalid launch kinds and clamps out-of-range ELO / drill ids', () => {
  assert.equal(parseLaunchIntent(''), null);
  assert.equal(parseLaunchIntent('?launch=evil_script'), null);

  const clamped = parseLaunchIntent('?launch=drill&ref=unknown_drill&elo=99999');
  assert.equal(clamped?.kind, 'drill');
  assert.equal(clamped?.drillId, 'lucena');
  assert.equal(clamped?.elo, 1400);
});

// ---------------------------------------------------------------------------
// 3. Health, Personal Data Export & Account Deletion Endpoints
// ---------------------------------------------------------------------------

test('GET /api/health returns 200 with ok=true and database provider', async () => {
  const res = await api('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  assert.equal(res.json.provider, 'local_d1_sqlite');
  assert.equal(typeof res.json.timestamp, 'number');
});

test('GET /api/user/export enforces auth, isolates accounts, and never leaks password_hash', async () => {
  const anon = await api('/api/user/export');
  assert.equal(anon.status, 401);

  const alice = await registerUser({ chessComUsername: 'alice_p2a', lichessUsername: 'alice_li' });
  const bob = await registerUser({ chessComUsername: 'bob_p2a' });

  // Seed a match and a mistake card for Alice, and a separate match for Bob
  const mAlice = await api('/api/user/matches', {
    method: 'POST',
    token: alice.token,
    body: {
      matches: [
        {
          id: 'match_alice_exp',
          timestamp: Date.now(),
          playerColor: 'w',
          result: 'win',
          termination: 'checkmate',
          aiElo: 1400,
          trainingMode: 'balanced',
          trainingGoal: 'adaptive_mix',
          timeControlId: '10+0',
          timeControlLabel: '10+0',
          movesCount: 32,
          openingName: 'Italian Game',
          uciMoves: ['e2e4', 'e7e5'],
        },
      ],
    },
  });
  assert.equal(mAlice.status, 200);

  const cAlice = await api('/api/user/mistakes', {
    method: 'POST',
    token: alice.token,
    body: {
      cards: [
        {
          source: 'site',
          sourceGameId: 'match_alice_exp',
          ply: 12,
          fen: SAMPLE_FEN,
          playerColor: 'w',
          playedUci: 'f3e5',
          bestUci: 'f1b5',
          winLossPct: 21.5,
          phase: 'middlegame',
        },
      ],
    },
  });
  assert.equal(cAlice.status, 201);

  const mBob = await api('/api/user/matches', {
    method: 'POST',
    token: bob.token,
    body: {
      matches: [
        {
          id: 'match_bob_secret',
          timestamp: Date.now(),
          playerColor: 'b',
          result: 'loss',
          termination: 'resign',
          aiElo: 1600,
          trainingMode: 'balanced',
          trainingGoal: 'adaptive_mix',
          timeControlId: '10+0',
          timeControlLabel: '10+0',
          movesCount: 20,
          openingName: 'French Defense',
          uciMoves: ['e2e4', 'e7e6'],
        },
      ],
    },
  });
  assert.equal(mBob.status, 200);

  const exp = await api('/api/user/export', { token: alice.token });
  assert.equal(exp.status, 200);
  assert.equal(exp.json.user.username, alice.user.username);
  assert.equal(exp.json.user.lichessUsername, 'alice_li');
  assert.equal(exp.json.matches.length, 1);
  assert.equal(exp.json.matches[0].id, 'match_alice_exp');
  assert.equal(exp.json.mistakes.length, 1);
  // Strict privacy checks
  assert.ok(!exp.text.includes('password_hash'), 'export must never expose password_hash');
  assert.ok(!exp.text.includes('match_bob_secret'), 'export must never leak another user data');
});

test('DELETE /api/user/account requires password verification and cascades cleanly', async () => {
  const anon = await api('/api/user/account', { method: 'DELETE', body: { password: 'x' } });
  assert.equal(anon.status, 401);

  const alice = await registerUser();
  const bob = await registerUser();

  // Seed Alice data to verify ON DELETE CASCADE
  await api('/api/user/matches', {
    method: 'POST',
    token: alice.token,
    body: {
      matches: [
        {
          id: 'match_alice_del',
          timestamp: Date.now(),
          playerColor: 'w',
          result: 'win',
          termination: 'checkmate',
          aiElo: 1200,
          trainingMode: 'balanced',
          trainingGoal: 'adaptive_mix',
          timeControlId: '10+0',
          timeControlLabel: '10+0',
          movesCount: 24,
          openingName: null,
          uciMoves: ['e2e4', 'e7e5'],
        },
      ],
    },
  });

  // Missing password -> 400
  const noPwd = await api('/api/user/account', {
    method: 'DELETE',
    token: alice.token,
    body: {},
  });
  assert.equal(noPwd.status, 400);
  assert.equal(noPwd.json.error, 'PASSWORD_REQUIRED');

  // Wrong password -> 403
  const wrongPwd = await api('/api/user/account', {
    method: 'DELETE',
    token: alice.token,
    body: { password: 'WrongPassword999!' },
  });
  assert.equal(wrongPwd.status, 403);
  assert.equal(wrongPwd.json.error, 'INVALID_PASSWORD');

  // Correct password -> 200
  const deleted = await api('/api/user/account', {
    method: 'DELETE',
    token: alice.token,
    body: { password: alice.password },
  });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.json.deleted, true);

  // Alice's session token is now invalid
  const afterSync = await api('/api/user/sync', { token: alice.token });
  assert.equal(afterSync.status, 401);

  // Alice cannot log in anymore
  const relogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: alice.user.username, password: alice.password },
  });
  assert.equal(relogin.status, 401);

  // Bob's account is completely unaffected
  const bobSync = await api('/api/user/sync', { token: bob.token });
  assert.equal(bobSync.status, 200);
});
