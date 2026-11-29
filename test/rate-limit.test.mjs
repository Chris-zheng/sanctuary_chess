// Rate-limit behaviour of the Express runtime. Buckets are per-process and keyed
// by client IP (or by the submitted login identifier), so each test uses its own
// X-Forwarded-For address to stay independent of the others.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dataDir = await mkdtemp(path.join(tmpdir(), 'wizard-chess-ratelimit-'));
process.env.WIZARD_CHESS_DATA_DIR = dataDir;
process.env.NODE_ENV = 'production';
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;

const { createServerApp } = await import('../server.ts');

const LIMITS = {
  auth: { max: 2, windowMs: 60_000 },
  loginIdentifier: { max: 1, windowMs: 60_000 },
  api: { max: 2, windowMs: 60_000 },
};

let server;
let baseUrl;
let d1;

before(async () => {
  const created = await createServerApp({ rateLimit: LIMITS });
  d1 = created.d1;
  server = created.app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  d1?.close();
  await rm(dataDir, { recursive: true, force: true });
});

function post(pathname, body, { ip, token } = {}) {
  const headers = { 'content-type': 'application/json', 'x-requested-with': 'WizardChess' };
  if (ip) headers['x-forwarded-for'] = ip;
  if (token) headers.authorization = `Bearer ${token}`;
  return fetch(`${baseUrl}${pathname}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body ?? {}),
  });
}

test('exceeding the auth limit returns 429 with Retry-After', async () => {
  const ip = '198.51.100.10';
  const body = { username: 'x', email: 'x@example.com', password: 'short' };

  for (let i = 0; i < LIMITS.auth.max; i += 1) {
    const res = await post('/api/auth/register', body, { ip });
    assert.notEqual(res.status, 429, `request ${i + 1} was rate limited too early`);
  }

  const limited = await post('/api/auth/register', body, { ip });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after') !== null, true);

  const payload = await limited.json();
  assert.equal(payload.error, 'RATE_LIMITED');
  assert.ok(payload.retryAfterSec >= 1);
});

test('a different client IP gets an independent bucket', async () => {
  const body = { username: 'x', email: 'x@example.com', password: 'short' };

  // First address is already exhausted by the previous test's bucket? No: each
  // test uses a fresh address, and this one exhausts itself only.
  const ip = '198.51.100.11';
  await post('/api/auth/register', body, { ip });
  await post('/api/auth/register', body, { ip });
  assert.equal((await post('/api/auth/register', body, { ip })).status, 429);

  // A new address still has its full budget.
  const fresh = await post('/api/auth/register', body, { ip: '198.51.100.12' });
  assert.notEqual(fresh.status, 429);
});

test('repeated login attempts for one identifier are limited regardless of IP', async () => {
  const credentials = { identifier: 'target_player', password: 'wrong-password' };

  const first = await post('/api/auth/login', credentials, { ip: '198.51.100.20' });
  assert.notEqual(first.status, 429);

  const second = await post('/api/auth/login', credentials, { ip: '198.51.100.21' });
  assert.equal(second.status, 429, 'identifier bucket should apply across IPs');
});

test('reads under /api/auth are not rate limited', async () => {
  const ip = '198.51.100.30';
  for (let i = 0; i < 6; i += 1) {
    const res = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'x-forwarded-for': ip },
    });
    assert.equal(res.status, 200, 'GET /api/auth/me must stay available');
  }
});

test('mutations under /api/user use the api bucket', async () => {
  const ip = '198.51.100.40';
  // No valid session, so these are 401s — but they still consume the bucket.
  const body = { matches: [] };
  for (let i = 0; i < LIMITS.api.max; i += 1) {
    const res = await post('/api/user/matches', body, { ip });
    assert.equal(res.status, 401);
  }
  const limited = await post('/api/user/matches', body, { ip });
  assert.equal(limited.status, 429);
});
