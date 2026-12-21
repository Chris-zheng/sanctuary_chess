// Phase 3 unit + real-HTTP integration tests:
// 1. Smart quiet-week notability gate (`shouldSendWeeklyEmail`)
// 2. Bilingual HTML + text weekly email digest builder (`buildWeeklyDigestEmail`)
// 3. Weekly cron email delivery & fault isolation (`runWeeklyCron`)
// 4. End-to-end HTTP endpoints: POST /api/user/weekly/email, GET /api/health readiness,
//    PATCH /api/user/preferences (`weeklyEmailEnabled`), GET /api/user/weekly/reports (`emailEnabled`).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';

const { computeFacts } = await import('../shared/week.ts');
const { buildWeeklyDigestEmail, shouldSendWeeklyEmail } = await import('../shared/weeklyEmail.ts');
const { runWeeklyCron } = await import('../shared/weeklyCron.ts');

function sampleReport() {
  return {
    version: 1,
    headline: 'Sharp middlegame gains, tighten <3s impulses',
    summary: 'You played 6 rapid games with a 67% win rate and gained +18 rating points.',
    strengths: [{ title: 'Solid Opening Prep', evidence: 'Italian Game scored 3W-1L' }],
    weaknesses: [{ title: 'Time Scramble Drops', evidence: '2 losses under 30 seconds' }],
    trainingPlan: [
      {
        kind: 'drill',
        title: 'Lucena Rook Endgame',
        detail: 'Practice 3 winning conversions at 1500 Elo',
        targetRef: 'lucena',
        targetValue: 1500,
      },
      {
        kind: 'puzzle',
        title: 'Clear Due Blunder Cards',
        detail: 'Review 5 due middlegame mistakes',
        targetRef: null,
        targetValue: 5,
      },
    ],
    encouragement: 'Keep your deliberate scan before every move.',
  };
}

// ---------------------------------------------------------------------------
// 1. Notability gate & digest builder unit tests
// ---------------------------------------------------------------------------

test('shouldSendWeeklyEmail skips quiet weeks with zero games and zero mistake activity', () => {
  const emptyFacts = computeFacts([], Date.UTC(2026, 2, 2), 'UTC');
  const decision = shouldSendWeeklyEmail({
    to: 'player@example.com',
    emailDigestEnabled: true,
    facts: emptyFacts,
  });
  assert.deepEqual(decision, { send: false, reason: 'quiet-week' });
});

test('shouldSendWeeklyEmail respects opt-out and missing email address', () => {
  const activeFacts = computeFacts(
    [
      {
        source: 'chesscom',
        externalId: 'g1',
        endTime: Date.UTC(2026, 2, 3),
        timeClass: 'rapid',
        playerColor: 'white',
        result: 'win',
        playerRating: 1420,
        opponentRating: 1400,
        pgn: '1. e4 e5 2. Nf3 Nc6',
      },
    ],
    Date.UTC(2026, 2, 2),
    'UTC',
  );

  assert.deepEqual(
    shouldSendWeeklyEmail({ to: 'player@example.com', emailDigestEnabled: false, facts: activeFacts }),
    { send: false, reason: 'disabled' },
  );
  assert.deepEqual(
    shouldSendWeeklyEmail({ to: '', emailDigestEnabled: true, facts: activeFacts }),
    { send: false, reason: 'missing-email' },
  );
  assert.deepEqual(
    shouldSendWeeklyEmail({ to: 'player@example.com', emailDigestEnabled: true, facts: activeFacts }),
    { send: true, reason: 'notable' },
  );
});

test('shouldSendWeeklyEmail triggers when due blunder cards >= 3 even without new games', () => {
  const factsWithDue = computeFacts([], Date.UTC(2026, 2, 2), 'UTC', [], {
    harvestedCount: 0,
    byPhase: { opening: 0, middlegame: 0, endgame: 0 },
    avgWinLossPct: null,
    dueCount: 4,
    reviewedThisWeek: 0,
  });
  assert.deepEqual(
    shouldSendWeeklyEmail({ to: 'player@example.com', emailDigestEnabled: true, facts: factsWithDue }),
    { send: true, reason: 'notable' },
  );
});

test('buildWeeklyDigestEmail builds safe bilingual HTML and text with 3D deep-links', () => {
  const facts = computeFacts(
    [
      {
        source: 'lichess',
        externalId: 'l1',
        endTime: Date.UTC(2026, 2, 3),
        timeClass: 'rapid',
        playerColor: 'white',
        result: 'win',
        playerRating: 1510,
        opponentRating: 1490,
        pgn: '1. e4 e5 2. Nf3 Nc6',
      },
    ],
    Date.UTC(2026, 2, 2),
    'UTC',
  );
  const report = sampleReport();
  report.headline = 'Watch <script>alert(1)</script> & forks';

  const zhMsg = buildWeeklyDigestEmail({
    to: 'hero@example.com',
    username: 'wizard_hero',
    weekStart: Date.UTC(2026, 2, 2),
    locale: 'zh',
    facts,
    report,
    origin: 'https://chess.survivalos.app/',
  });
  assert.equal(zhMsg.to, 'hero@example.com');
  assert.match(zhMsg.subject, /巫师棋周报/);
  assert.match(zhMsg.text, /https:\/\/chess\.survivalos\.app\/report/);
  assert.match(zhMsg.text, /launch=drill/);
  assert.ok(zhMsg.html);
  assert.doesNotMatch(zhMsg.html, /<script>/, 'HTML output must escape unsafe angle brackets');
  assert.match(zhMsg.html, /&lt;script&gt;/);

  const enMsg = buildWeeklyDigestEmail({
    to: 'hero@example.com',
    username: 'wizard_hero',
    weekStart: Date.UTC(2026, 2, 2),
    locale: 'en',
    facts,
    report: sampleReport(),
    origin: 'https://chess.survivalos.app',
  });
  assert.match(enMsg.subject, /Weekly Coach Report/);
  assert.match(enMsg.html, /Next Week Training Plan/);
});

test('runWeeklyCron tracks emailed & emailSkipped and isolates email failures from report generation', async () => {
  const activeFacts = computeFacts([], Date.UTC(2026, 2, 2), 'UTC');
  const report = sampleReport();

  const summary = await runWeeklyCron(
    {
      listUsers: async () => [
        { id: 'u1', username: 'alice', email: 'a@example.com', timezone: 'UTC', locale: 'en', trainingDaysPerWeek: 3, weeklyEmailEnabled: true },
        { id: 'u2', username: 'bob', email: 'b@example.com', timezone: 'UTC', locale: 'zh', trainingDaysPerWeek: 3, weeklyEmailEnabled: false },
        { id: 'u3', username: 'carol', email: 'c@example.com', timezone: 'UTC', locale: 'zh', trainingDaysPerWeek: 3, weeklyEmailEnabled: true },
      ],
      getRun: async () => null,
      hasReport: async () => false,
      ingest: async () => {},
      generate: async () => ({ facts: activeFacts, report }),
      deliverEmail: async (user) => {
        if (user.id === 'u1') return 'sent';
        if (user.id === 'u2') return 'skipped';
        throw new Error('resend 503');
      },
      log: () => {},
      retryAfterMs: 86_400_000,
    },
    new Date(Date.UTC(2026, 2, 10)),
    { limit: 10, generationEnabled: true },
  );

  assert.equal(summary.generated, 3);
  assert.equal(summary.failed, 0, 'email outage must not mark report generation failed');
  assert.equal(summary.emailed, 1);
  assert.equal(summary.emailSkipped, 1);
});

// ---------------------------------------------------------------------------
// 2. End-to-end Express API integration tests
// ---------------------------------------------------------------------------

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-chess-p3-'));
const originalFetch = globalThis.fetch;
let server;
let baseUrl;
let d1;
let token;
let savedEmailEnv;

before(async () => {
  process.env.WIZARD_CHESS_DATA_DIR = tmpDir;
  process.env.NODE_ENV = 'production';
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_API_TOKEN;
  delete process.env.CLOUDFLARE_D1_DATABASE_ID;
  savedEmailEnv = {
    EMAIL_API_KEY: process.env.EMAIL_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    EMAIL_API_URL: process.env.EMAIL_API_URL,
    LLM_API_KEY: process.env.LLM_API_KEY,
    LLM_BASE_URL: process.env.LLM_BASE_URL,
    LLM_MODEL: process.env.LLM_MODEL,
  };
  delete process.env.EMAIL_API_KEY;
  delete process.env.EMAIL_FROM;
  delete process.env.LLM_API_KEY;

  const { createServerApp } = await import('../server.ts');
  const { listenOnSafePort } = await import('./listen.mjs');
  const created = await createServerApp({ rateLimit: { disabled: true } });
  d1 = created.d1;
  const listening = await listenOnSafePort(created.app);
  server = listening.server;
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const reg = await originalFetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'WizardChess' },
    body: JSON.stringify({
      username: 'phase3_tester',
      email: 'phase3@example.com',
      password: 'password1234',
    }),
  });
  const regData = await reg.json();
  assert.equal(reg.status, 201);
  token = regData.sessionToken;
});

after(async () => {
  globalThis.fetch = originalFetch;
  for (const [k, v] of Object.entries(savedEmailEnv || {})) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
  d1?.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('GET /api/health returns readiness flags without exposing secrets', async () => {
  const res = await originalFetch(`${baseUrl}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(typeof body.llmConfigured, 'boolean');
  assert.equal(body.emailConfigured, false);
  assert.ok('schemaVersion' in body);
});

test('PATCH /api/user/preferences persists weeklyEmailEnabled and validates boolean type', async () => {
  const bad = await originalFetch(`${baseUrl}/api/user/preferences`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'WizardChess',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ weeklyEmailEnabled: 'nope' }),
  });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'INVALID_WEEKLY_EMAIL_FLAG');

  const ok = await originalFetch(`${baseUrl}/api/user/preferences`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'WizardChess',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ weeklyEmailEnabled: false, locale: 'en' }),
  });
  assert.equal(ok.status, 200);
  const patched = await ok.json();
  assert.equal(patched.weeklyEmailEnabled, false);
  assert.equal(patched.locale, 'en');

  const getRes = await originalFetch(`${baseUrl}/api/user/preferences`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const loaded = await getRes.json();
  assert.equal(loaded.weeklyEmailEnabled, false);
  assert.equal(loaded.locale, 'en');
});

test('POST /api/user/weekly/email returns 503 when unconfigured, 404 without report, and 200 with Resend stub', async () => {
  // 1. Unconfigured -> 503 EMAIL_NOT_CONFIGURED
  const unconf = await originalFetch(`${baseUrl}/api/user/weekly/email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'WizardChess',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({}),
  });
  assert.equal(unconf.status, 503);
  assert.equal((await unconf.json()).error, 'EMAIL_NOT_CONFIGURED');

  // 2. Configure email env, still no report -> 404 REPORT_NOT_FOUND
  process.env.EMAIL_API_KEY = 're_test_key';
  process.env.EMAIL_FROM = 'coach@survivalos.app';
  process.env.EMAIL_API_URL = 'https://email.stub.test/send';

  const listRes = await originalFetch(`${baseUrl}/api/user/weekly/reports`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const listData = await listRes.json();
  assert.equal(listData.emailEnabled, true);

  const missing = await originalFetch(`${baseUrl}/api/user/weekly/email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'WizardChess',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({}),
  });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error, 'REPORT_NOT_FOUND');

  // 3. Generate a weekly report with stubbed LLM, then send email via stubbed email provider
  process.env.LLM_API_KEY = 'llm_test_key';
  process.env.LLM_BASE_URL = 'https://llm.stub.test/v1';
  process.env.LLM_MODEL = 'stub-model';

  const sentEmails = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith('https://llm.stub.test')) {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(sampleReport()) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 100, completion_tokens: 120 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.startsWith('https://email.stub.test')) {
      sentEmails.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify({ id: 'msg_123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(url, init);
  };

  const genRes = await originalFetch(`${baseUrl}/api/user/weekly/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'WizardChess',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({}),
  });
  assert.equal(genRes.status, 200);
  const genData = await genRes.json();

  const sendRes = await originalFetch(`${baseUrl}/api/user/weekly/email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'WizardChess',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ weekStart: genData.weekStart }),
  });
  assert.equal(sendRes.status, 200);
  const sendBody = await sendRes.json();
  assert.equal(sendBody.ok, true);
  assert.equal(sendBody.sentTo, 'phase3@example.com');
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to[0], 'phase3@example.com');
  assert.match(sentEmails[0].subject, /Weekly Coach Report/);
  assert.match(sentEmails[0].html, /Lucena Rook Endgame/);
});
