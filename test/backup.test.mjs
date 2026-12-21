// The backup exists to recover data the model produced or the user entered. Two
// properties matter and are easy to lose in a refactor: credentials never land in the
// snapshot, and the bucket cannot grow without bound.
import assert from 'node:assert/strict';
import test from 'node:test';

const {
  BACKUP_TABLES,
  BACKUP_RETENTION,
  backupKey,
  createD1Backup,
} = await import('../shared/d1Backup.ts');

function fakeDb() {
  const calls = [];
  const rows = Object.fromEntries(
    BACKUP_TABLES.map((table) => [
      table,
      table === 'users'
        ? [{ id: 'u1', username: 'alice', email: 'a@example.test', password_hash: 'scrypt$secret' }]
        : [{ id: `${table}-row` }],
    ]),
  );
  return {
    calls,
    db: {
      prepare(sql) {
        calls.push(sql);
        const table = sql.match(/^SELECT \* FROM (\w+)$/)?.[1];
        if (!table || !(table in rows)) throw new Error(`unexpected SQL: ${sql}`);
        return { all: async () => ({ results: rows[table] }) };
      },
    },
  };
}

function fakeBucket(existing = []) {
  const store = new Map(existing.map((key) => [key, '{}']));
  const deleted = [];
  return {
    store,
    deleted,
    bucket: {
      put: async (key, value) => {
        store.set(key, value);
      },
      list: async ({ prefix }) => ({
        objects: [...store.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })),
      }),
      delete: async (key) => {
        deleted.push(key);
        store.delete(key);
      },
    },
  };
}

test('snapshots every data table and redacts the password hash', async () => {
  const { db, calls } = fakeDb();
  const { bucket, store } = fakeBucket();
  const now = new Date('2026-12-21T02:00:00Z');

  const result = await createD1Backup(db, bucket, now);

  assert.equal(result.key, 'backups/d1-2026-12-21.json');
  assert.equal(result.rows, BACKUP_TABLES.length); // one row per table
  assert.equal(calls.length, BACKUP_TABLES.length);

  const snapshot = JSON.parse(store.get(result.key));
  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.takenAt, '2026-12-21T02:00:00.000Z');
  assert.deepEqual(Object.keys(snapshot.tables).sort(), [...BACKUP_TABLES].sort());
  assert.equal(snapshot.tables.users[0].password_hash, '[redacted]');
  assert.equal(snapshot.tables.users[0].username, 'alice');

  // Things that must never be backed up.
  for (const forbidden of ['sessions', 'password_reset_tokens', 'rate_limit_counters', 'push_subscriptions']) {
    assert.equal(forbidden in snapshot.tables, false, `${forbidden} should not be in a backup`);
  }
});

test('keeps only the newest snapshots', async () => {
  const existing = Array.from({ length: BACKUP_RETENTION + 3 }, (_, i) => {
    const day = String(i + 1).padStart(2, '0');
    return `backups/d1-2026-11-${day}.json`;
  });
  const { db } = fakeDb();
  const { bucket, deleted } = fakeBucket(existing);

  await createD1Backup(db, bucket, new Date('2026-12-21T02:00:00Z'));

  // 15 existing + 1 new = 16 snapshots; keep 12, drop the oldest 4.
  assert.equal(deleted.length, 4);
  assert.deepEqual(deleted, existing.slice(0, 4));
});

test('the backup key is date-stamped so a retry overwrites the same day', () => {
  assert.equal(
    backupKey(new Date('2026-12-21T02:00:00Z')),
    backupKey(new Date('2026-12-21T23:59:59Z')),
  );
  assert.notEqual(
    backupKey(new Date('2026-12-21T02:00:00Z')),
    backupKey(new Date('2026-12-22T02:00:00Z')),
  );
});
