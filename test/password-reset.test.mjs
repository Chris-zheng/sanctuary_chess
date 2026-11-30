// Password reset: token issue, delivery, single use, expiry and session revocation.
// The email provider is a stub, so nothing leaves the machine.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dataDir = await mkdtemp(path.join(tmpdir(), 'wizard-chess-reset-'));
process.env.WIZARD_CHESS_DATA_DIR = dataDir;
process.env.NODE_ENV = 'production';
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;

const { createServerApp } = await import('../server.ts');
const { resetEmail, resetLink } = await import('../shared/passwordReset.ts');

const realFetch = globalThis.fetch;
const sent = [];
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input?.url;
  if (typeof url === 'string' && url.startsWith('https://mail.test/')) {
    sent.push(JSON.parse(String(init?.body ?? '{}')));
    return { ok: true, status: 200, text: async () => '{}' };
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
  const username = `reset_${Date.now().toString(36)}_${counter}`;
  const res = await api('/api/auth/register', {
    method: 'POST',
    body: { username, email: `${username}@example.com`, password: 'correct-horse-9' },
  });
  assert.equal(res.status, 201);
  return { token: res.json.sessionToken, id: res.json.user.id, email: `${username}@example.com` };
}

function enableEmail() {
  process.env.EMAIL_API_KEY = 're_test';
  process.env.EMAIL_FROM = 'noreply@survivalos.app';
  process.env.EMAIL_API_URL = 'https://mail.test/emails';
}

function disableEmail() {
  delete process.env.EMAIL_API_KEY;
  delete process.env.EMAIL_FROM;
  delete process.env.EMAIL_API_URL;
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
  disableEmail();
  if (server) await new Promise((resolve) => server.close(resolve));
  d1?.close();
  await rm(dataDir, { recursive: true, force: true });
});

test('the reset email carries a tokenised link', () => {
  const link = resetLink('https://chess.survivalos.app/', 'abc123');
  assert.equal(link, 'https://chess.survivalos.app/reset?token=abc123');

  const zh = resetEmail('zh', link);
  assert.match(zh.subject, /重置/);
  assert.ok(zh.text.includes(link));

  const en = resetEmail('en', link);
  assert.match(en.subject, /Reset/);
  assert.ok(en.text.includes(link));
});

test('without an email provider the endpoint says so instead of pretending', async () => {
  disableEmail();
  const user = await registerUser();
  const res = await api('/api/auth/forgot', { method: 'POST', body: { email: user.email } });
  assert.equal(res.status, 503);
  assert.equal(res.json.error, 'EMAIL_NOT_CONFIGURED');
});

test('a full reset: email, token, new password, old sessions revoked', async () => {
  enableEmail();
  const user = await registerUser();
  sent.length = 0;

  const forgot = await api('/api/auth/forgot', { method: 'POST', body: { email: user.email.toUpperCase() } });
  assert.equal(forgot.status, 202);
  assert.equal(sent.length, 1, 'one email sent');
  assert.deepEqual(sent[0].to, [user.email]);

  const token = sent[0].text.match(/token=([a-f0-9]{64})/)?.[1];
  assert.ok(token, 'the email contains a 64-hex token');

  const reset = await api('/api/auth/reset', { method: 'POST', body: { token, password: 'brand-new-pass-1' } });
  assert.equal(reset.status, 200);

  // Old session is gone. /api/auth/me is a status probe: it answers 200 with
  // authenticated:false rather than 401.
  const me = await api('/api/auth/me', { token: user.token });
  assert.equal(me.json.authenticated, false);

  // Old password no longer works, the new one does.
  const oldLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: user.email, password: 'correct-horse-9' },
  });
  assert.equal(oldLogin.status, 401);

  const newLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { identifier: user.email, password: 'brand-new-pass-1' },
  });
  assert.equal(newLogin.status, 200);

  // The token is single use.
  const replay = await api('/api/auth/reset', { method: 'POST', body: { token, password: 'another-pass-22' } });
  assert.equal(replay.status, 400);
  assert.equal(replay.json.error, 'INVALID_RESET');
});

test('an expired token is rejected', async () => {
  enableEmail();
  const user = await registerUser();

  const raw = 'a'.repeat(64);
  const hash = createHash('sha256').update(raw).digest('hex');
  await d1.query(
    'INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, used_at, created_at) VALUES (?, ?, ?, NULL, ?)',
    [hash, user.id, Date.now() - 1000, Date.now() - 2000],
  );

  const res = await api('/api/auth/reset', { method: 'POST', body: { token: raw, password: 'whatever-pass-1' } });
  assert.equal(res.status, 400);
});

test('an unknown address gets the same answer and no email', async () => {
  enableEmail();
  sent.length = 0;
  const res = await api('/api/auth/forgot', { method: 'POST', body: { email: 'nobody@example.com' } });
  assert.equal(res.status, 202, 'no account enumeration');
  assert.equal(sent.length, 0);
});

test('short passwords and missing tokens are refused', async () => {
  const short = await api('/api/auth/reset', { method: 'POST', body: { token: 'x', password: 'short' } });
  assert.equal(short.status, 400);

  const empty = await api('/api/auth/reset', { method: 'POST', body: { password: 'long-enough-1' } });
  assert.equal(empty.status, 400);
});
