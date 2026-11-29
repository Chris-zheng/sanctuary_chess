// Unit tests for the weekly cron fan-out and its skip rules. No Worker runtime and
// no network: every dependency is a fake.
import assert from 'node:assert/strict';
import test from 'node:test';

const { runWeeklyCron, skipReason } = await import('../shared/weeklyCron.ts');

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RETRY_AFTER = DAY;

function user(id, overrides = {}) {
  return { id, username: `player_${id}`, timezone: 'Asia/Shanghai', locale: 'zh', ...overrides };
}

/**
 * Builds a deps object whose per-user behaviour is driven by `state`:
 *   { users, runMap, hasReportMap, ingestFails, generateFails }
 */
function makeDeps(state = {}) {
  const calls = { ingest: [], generate: [] };
  const logs = [];
  const deps = {
    listUsers: async (limit) => (state.users ?? [user('a')]).slice(0, limit),
    getRun: async (userId) => state.runMap?.[userId] ?? null,
    hasReport: async (userId) => state.hasReportMap?.[userId] ?? false,
    ingest: async (u) => {
      calls.ingest.push(u.id);
      if (state.ingestFails?.includes(u.id)) throw new Error('ingest boom');
    },
    generate: async (u, weekStart) => {
      calls.generate.push({ id: u.id, weekStart });
      if (state.generateFails?.includes(u.id)) throw new Error('model boom');
    },
    log: (message) => logs.push(message),
    retryAfterMs: RETRY_AFTER,
  };
  return { deps, calls, logs };
}

const NOW = new Date('2026-11-30T01:00:00Z'); // Monday

// ---------------------------------------------------------------------------
// Skip rules
// ---------------------------------------------------------------------------

test('a delivered run is skipped', () => {
  assert.equal(
    skipReason({ run: { status: 'delivered', updatedAt: NOW.getTime() }, hasReport: false, now: NOW.getTime(), retryAfterMs: RETRY_AFTER }),
    'delivered',
  );
});

test('an existing report wins over a stale run status', () => {
  assert.equal(
    skipReason({ run: null, hasReport: true, now: NOW.getTime(), retryAfterMs: RETRY_AFTER }),
    'report-exists',
  );
});

test('a recent failure is not retried inside the window', () => {
  const now = NOW.getTime();
  assert.equal(
    skipReason({ run: { status: 'failed', updatedAt: now - HOUR }, hasReport: false, now, retryAfterMs: RETRY_AFTER }),
    'recently-failed',
  );
});

test('an old failure is retried', () => {
  const now = NOW.getTime();
  assert.equal(
    skipReason({ run: { status: 'failed', updatedAt: now - 2 * DAY }, hasReport: false, now, retryAfterMs: RETRY_AFTER }),
    null,
  );
});

test('a fresh user with no run proceeds', () => {
  assert.equal(skipReason({ run: null, hasReport: false, now: NOW.getTime(), retryAfterMs: RETRY_AFTER }), null);
});

// ---------------------------------------------------------------------------
// Fan-out
// ---------------------------------------------------------------------------

test('imports before generating, and generates once per eligible user', async () => {
  const order = [];
  const { deps } = makeDeps({
    users: [user('a'), user('b')],
  });
  const originalIngest = deps.ingest;
  const originalGenerate = deps.generate;
  deps.ingest = async (u) => {
    order.push(`ingest:${u.id}`);
    return originalIngest(u);
  };
  deps.generate = async (u, weekStart) => {
    order.push(`generate:${u.id}`);
    return originalGenerate(u, weekStart);
  };

  const summary = await runWeeklyCron(deps, NOW, { limit: 10, generationEnabled: true });

  assert.deepEqual(order, ['ingest:a', 'ingest:b', 'generate:a', 'generate:b']);
  assert.equal(summary.users, 2);
  assert.equal(summary.ingested, 2);
  assert.equal(summary.generated, 2);
  assert.equal(summary.failed, 0);
});

test('one player failing to import does not stop the others or the generation phase', async () => {
  const { deps, calls } = makeDeps({
    users: [user('a'), user('b')],
    ingestFails: ['a'],
  });

  const summary = await runWeeklyCron(deps, NOW, { limit: 10, generationEnabled: true });

  assert.equal(summary.ingested, 1);
  assert.equal(summary.generated, 2, 'both still get a report attempt');
  assert.deepEqual(calls.generate.map((c) => c.id), ['a', 'b']);
});

test('one player failing to generate does not stop the rest', async () => {
  const { deps, calls } = makeDeps({
    users: [user('a'), user('b'), user('c')],
    generateFails: ['b'],
  });

  const summary = await runWeeklyCron(deps, NOW, { limit: 10, generationEnabled: true });

  assert.equal(summary.generated, 2);
  assert.equal(summary.failed, 1);
  assert.deepEqual(calls.generate.map((c) => c.id), ['a', 'b', 'c']);
});

test('already-processed players are skipped without consuming the model', async () => {
  const { deps, calls } = makeDeps({
    users: [user('a'), user('b'), user('c')],
    hasReportMap: { a: true },
    runMap: { b: { status: 'failed', updatedAt: NOW.getTime() - HOUR } },
  });

  const summary = await runWeeklyCron(deps, NOW, { limit: 10, generationEnabled: true });

  assert.deepEqual(calls.generate.map((c) => c.id), ['c']);
  assert.equal(summary.generated, 1);
  assert.equal(summary.skipped, 2);
});

test('without a model key it still imports but never generates', async () => {
  const { deps, calls } = makeDeps({ users: [user('a'), user('b')] });

  const summary = await runWeeklyCron(deps, NOW, { limit: 10, generationEnabled: false });

  assert.equal(summary.ingested, 2);
  assert.equal(summary.generated, 0);
  assert.equal(summary.generationEnabled, false);
  assert.deepEqual(calls.generate, []);
});

test('the per-run limit is respected', async () => {
  const { deps, calls } = makeDeps({
    users: [user('a'), user('b'), user('c')],
  });

  const summary = await runWeeklyCron(deps, NOW, { limit: 2, generationEnabled: true });

  assert.equal(summary.users, 2);
  assert.deepEqual(calls.generate.map((c) => c.id), ['a', 'b']);
});

test('each player uses their own timezone to pick the week', async () => {
  const { deps, calls } = makeDeps({
    users: [user('a', { timezone: 'Asia/Shanghai' }), user('b', { timezone: 'America/New_York' })],
  });

  await runWeeklyCron(deps, NOW, { limit: 10, generationEnabled: true });

  const shanghai = calls.generate.find((c) => c.id === 'a').weekStart;
  const newYork = calls.generate.find((c) => c.id === 'b').weekStart;

  // NOW is Monday 09:00 in Shanghai but still Sunday 20:00 in New York, so the two
  // players are a week apart at the same instant — which is exactly why the week
  // boundary has to be per user rather than global.
  assert.equal(shanghai, Date.UTC(2026, 10, 22, 16, 0, 0), 'Mon 2026-11-23 00:00 Shanghai');
  assert.equal(newYork, Date.UTC(2026, 10, 16, 5, 0, 0), 'Mon 2026-11-16 00:00 New York (EST)');
});
