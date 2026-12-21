// Weekly D1 snapshot to R2.
//
// The whole product state lives in one D1 database (two users, but also every report
// the model has ever produced). Cloudflare's Time Travel covers 30 days; this gives an
// independent copy in a different service with a 12-snapshot retention.
//
// Deliberately excluded: sessions, password_reset_tokens, rate_limit_counters,
// push_subscriptions (device endpoints + browser keys) and master_commentary_cache
// (derivable). users.password_hash is redacted. A snapshot is a data-recovery copy,
// not a credential backup — after a restore users would set a new password.

export interface BackupStatement {
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}

export interface BackupDatabase {
  prepare(sql: string): BackupStatement;
}

export interface BackupBucket {
  put(
    key: string,
    value: string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  list(options?: { prefix?: string }): Promise<{ objects: { key: string }[] }>;
  delete(key: string): Promise<unknown>;
}

export const BACKUP_TABLES = [
  'users',
  'user_preferences',
  'external_games',
  'match_records',
  'mistake_cards',
  'unlocked_badges',
  'weekly_reports',
  'weekly_plan_items',
  'weekly_runs',
  'coach_reports',
  'schema_migrations',
] as const;

/** Columns replaced before writing. Only credentials live here. */
export const REDACTED_COLUMNS: Record<string, string[]> = {
  users: ['password_hash'],
};

export const BACKUP_PREFIX = 'backups/d1-';
export const BACKUP_RETENTION = 12;

export function backupKey(now: Date): string {
  return `${BACKUP_PREFIX}${now.toISOString().slice(0, 10)}.json`;
}

export interface BackupResult {
  key: string;
  rows: number;
  bytes: number;
}

/**
 * Snapshots every data table, uploads one JSON object, then trims to the newest
 * BACKUP_RETENTION snapshots. Throws on failure: the caller decides whether that is
 * fatal (the cron treats it as best effort).
 */
export async function createD1Backup(
  db: BackupDatabase,
  bucket: BackupBucket,
  now: Date,
): Promise<BackupResult> {
  const tables: Record<string, Record<string, unknown>[]> = {};
  let rows = 0;

  for (const table of BACKUP_TABLES) {
    const result = await db.prepare(`SELECT * FROM ${table}`).all<Record<string, unknown>>();
    const redact = REDACTED_COLUMNS[table] ?? [];
    const records = (result.results ?? []).map((row) => {
      const copy: Record<string, unknown> = { ...row };
      for (const column of redact) {
        if (column in copy) copy[column] = '[redacted]';
      }
      return copy;
    });
    tables[table] = records;
    rows += records.length;
  }

  const body = JSON.stringify({
    version: 1,
    takenAt: new Date(now).toISOString(),
    tables,
  });
  const key = backupKey(now);
  await bucket.put(key, body, { httpMetadata: { contentType: 'application/json' } });

  const listed = await bucket.list({ prefix: BACKUP_PREFIX });
  const keys = listed.objects.map((object) => object.key).sort();
  for (const stale of keys.slice(0, Math.max(0, keys.length - BACKUP_RETENTION))) {
    await bucket.delete(stale);
  }

  return { key, rows, bytes: body.length };
}
