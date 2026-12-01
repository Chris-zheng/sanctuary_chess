// A locale change made while signed out must still reach the server. It used to be
// dropped: the request could only fail (no session), the failure was swallowed, and the
// next weekly report came back in the other language.
import assert from 'node:assert/strict';
import test from 'node:test';

// The module touches localStorage and fetch lazily, so both stubs can be installed
// before importing it.
const store = new Map();
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
  clear: () => store.clear(),
  key: (index) => [...store.keys()][index] ?? null,
  get length() {
    return store.size;
  },
};

const calls = [];
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), method: init.method ?? 'GET', body: init.body ?? null });

  if (String(url).endsWith('/api/auth/login')) {
    return {
      ok: true,
      json: async () => ({
        provider: 'local_d1_sqlite',
        sessionToken: 'token-1',
        user: { id: 'u1', username: 'alice', email: 'a@b.c', chessComUsername: '' },
      }),
    };
  }

  if (String(url).endsWith('/api/user/preferences')) {
    return {
      ok: true,
      json: async () => ({
        timezone: 'Asia/Shanghai',
        locale: 'en',
        weeklyReportEnabled: true,
        trainingDaysPerWeek: 3,
        updatedAt: 1,
      }),
    };
  }

  return { ok: true, json: async () => ({}) };
};

const { flushPendingLocale, getPendingLocale, markLocalePending, loginCloudAccount } = await import(
  '../src/data/cloudAccount.ts'
);

test('a locale chosen while signed out is queued, then pushed on login', async () => {
  assert.equal(getPendingLocale(), null);

  markLocalePending('en');
  assert.equal(getPendingLocale(), 'en', 'queued without a session');

  // Nothing is sent while signed out.
  assert.equal(calls.length, 0);

  await loginCloudAccount({ identifier: 'alice', password: 'secret123' });
  await new Promise((resolve) => setTimeout(resolve, 0));

  const patches = calls.filter((call) => call.method === 'PATCH');
  assert.equal(patches.length, 1, 'exactly one push after login');
  assert.deepEqual(JSON.parse(patches[0].body), { locale: 'en' });
  assert.equal(getPendingLocale(), null, 'queue clears once it lands');
});

test('flushing without a queued change sends nothing', async () => {
  const before = calls.length;
  assert.equal(await flushPendingLocale(), false);
  assert.equal(calls.length, before);
});

test('a failed push keeps the change queued for the next attempt', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).endsWith('/api/user/preferences') && (init.method ?? 'GET') === 'PATCH') {
      return { ok: false, status: 500, json: async () => ({ error: 'PREFERENCES_UPDATE_FAILED' }) };
    }
    return realFetch(url, init);
  };

  markLocalePending('zh');
  assert.equal(await flushPendingLocale(), false);
  assert.equal(getPendingLocale(), 'zh', 'still queued');

  globalThis.fetch = realFetch;
});
