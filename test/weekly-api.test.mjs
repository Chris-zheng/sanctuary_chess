// Endpoint tests for the report-reading side: list, detail, and plan completion.
// The model provider is stubbed; everything else is the real server.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dataDir = await mkdtemp(path.join(tmpdir(), 'wizard-chess-weekly-api-'));
process.env.WIZARD_CHESS_DATA_DIR = dataDir;
process.env.NODE_ENV = 'production';
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;
process.env.LLM_API_KEY = 'test-key';
process.env.LLM_BASE_URL = 'https://llm.test/v1';
process.env.LLM_MODEL = 'test-model';

const { createServerApp } = await import('../server.ts');

const reportPayload = {
  headline: 'Steady week, one clear leak',
  summary: 'Won two of three blitz games; the rapid loss came from a passive opening.',
  strengths: [{ title: 'Blitz tempo', evidence: '2/3 in blitz' }],
  weaknesses: [{ title: 'Passive openings', evidence: '0/1 in rapid after 1.d4' }],
  trainingPlan: [
    { kind: 'puzzle', title: 'Tactics warm-up', detail: '15 puzzles daily for 4 days' },
    { kind: 'opening', title: 'Sharpen the QGD', detail: '3 study sessions of 20 minutes' },
  ],
  encouragement: 'Good trend, keep playing.',
};

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input?.url;
  if (typeof url === 'string' && url.startsWith('https://llm.test/')) {
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          model: 'test-model',
          choices: [{ message: { content: JSON.stringify(reportPayload) } }],
          usage: { prompt_tokens: 10, completion_tokens: 20 },
        }),
    };
  }
  return realFetch(input, init);
};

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
  const username = `reader_${Date.now().toString(36)}_${counter}`;
  const res = await api('/api/auth/register', {
    method: 'POST',
    body: { username, email: `${username}@example.com`, password: 'correct-horse-9' },
  });
  assert.equal(res.status, 201);
  return { token: res.json.sessionToken, id: res.json.user.id };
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
});

after(async () => {
  globalThis.fetch = realFetch;
  if (server) await new Promise((resolve) => server.close(resolve));
  d1?.close();
  await rm(dataDir, { recursive: true, force: true });
});

test('the report list is empty before anything is generated', async () => {
  const user = await registerUser();
  const res = await api('/api/user/weekly/reports', { token: user.token });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.reports, []);
  assert.equal(res.json.generationEnabled, true, 'provider is configured in this test');
});

test('generation is reported as disabled when no key is configured', async () => {
  const user = await registerUser();
  const saved = process.env.LLM_API_KEY;
  delete process.env.LLM_API_KEY;
  try {
    const res = await api('/api/user/weekly/reports', { token: user.token });
    assert.equal(res.status, 200);
    assert.equal(res.json.generationEnabled, false);
  } finally {
    process.env.LLM_API_KEY = saved;
  }
});

test('list, detail and plan completion work end to end', async () => {
  const user = await registerUser();

  const generated = await api('/api/user/weekly/generate', {
    method: 'POST',
    body: {},
    token: user.token,
  });
  assert.equal(generated.status, 200, JSON.stringify(generated.json));
  const weekStart = generated.json.weekStart;

  const list = await api('/api/user/weekly/reports', { token: user.token });
  assert.equal(list.status, 200);
  assert.equal(list.json.reports.length, 1);
  assert.equal(list.json.reports[0].weekStart, weekStart);
  assert.equal(list.json.reports[0].headline, reportPayload.headline);
  assert.equal(list.json.reports[0].model, 'test-model');

  // No week parameter returns the latest report.
  const latest = await api('/api/user/weekly/report', { token: user.token });
  assert.equal(latest.status, 200);
  assert.equal(latest.json.weekStart, weekStart);
  assert.equal(latest.json.report.headline, reportPayload.headline);
  assert.equal(latest.json.facts.totals.games, 0, 'no games were seeded');
  assert.equal(latest.json.planItems.length, 2);
  assert.equal(latest.json.planItems[0].status, 'pending');
  assert.equal(latest.json.planItems[1].targetRef === null, true);

  // Explicit week returns the same thing.
  const byWeek = await api(`/api/user/weekly/report?weekStart=${weekStart}`, { token: user.token });
  assert.equal(byWeek.status, 200);
  assert.equal(byWeek.json.weekStart, weekStart);

  const unknownWeek = await api(`/api/user/weekly/report?weekStart=${weekStart - 7 * 86_400_000}`, {
    token: user.token,
  });
  assert.equal(unknownWeek.status, 404);
  assert.equal(unknownWeek.json.error, 'REPORT_NOT_FOUND');

  const itemId = latest.json.planItems[0].id;
  const done = await api('/api/user/weekly/plan', {
    method: 'PATCH',
    body: { itemId, status: 'done' },
    token: user.token,
  });
  assert.equal(done.status, 200);
  assert.equal(done.json.status, 'done');

  const refreshed = await api('/api/user/weekly/report', { token: user.token });
  const toggled = refreshed.json.planItems.find((item) => item.id === itemId);
  assert.equal(toggled.status, 'done');
  assert.ok(toggled.completedAt > 0, 'completion timestamp should be recorded');

  // Back to pending clears the timestamp.
  await api('/api/user/weekly/plan', {
    method: 'PATCH',
    body: { itemId, status: 'pending' },
    token: user.token,
  });
  const reverted = await api('/api/user/weekly/report', { token: user.token });
  assert.equal(reverted.json.planItems.find((item) => item.id === itemId).completedAt, null);
});

test('another account cannot touch someone else’s plan item', async () => {
  const owner = await registerUser();
  const intruder = await registerUser();

  const generated = await api('/api/user/weekly/generate', {
    method: 'POST',
    body: {},
    token: owner.token,
  });
  assert.equal(generated.status, 200);

  const detail = await api('/api/user/weekly/report', { token: owner.token });
  const itemId = detail.json.planItems[0].id;

  const res = await api('/api/user/weekly/plan', {
    method: 'PATCH',
    body: { itemId, status: 'done' },
    token: intruder.token,
  });
  assert.equal(res.status, 404);
  assert.equal(res.json.error, 'PLAN_ITEM_NOT_FOUND');
});

test('plan updates validate their input and reject anonymous callers', async () => {
  const user = await registerUser();

  const badStatus = await api('/api/user/weekly/plan', {
    method: 'PATCH',
    body: { itemId: 'whatever', status: 'completed' },
    token: user.token,
  });
  assert.equal(badStatus.status, 400);
  assert.equal(badStatus.json.error, 'INVALID_PLAN_UPDATE');

  const anonymous = await api('/api/user/weekly/reports');
  assert.equal(anonymous.status, 401);

  const anonymousDetail = await api('/api/user/weekly/report');
  assert.equal(anonymousDetail.status, 401);
});
