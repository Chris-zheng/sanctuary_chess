import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type D1ProviderMode = 'cloudflare_d1' | 'local_d1_sqlite';

export interface D1QueryResult<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
}

const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    chesscom_username TEXT DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)`,
  `CREATE TABLE IF NOT EXISTS match_records (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    timestamp INTEGER NOT NULL,
    result TEXT NOT NULL,
    player_color TEXT NOT NULL,
    ai_elo INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    PRIMARY KEY (user_id, id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_match_records_user_ts ON match_records(user_id, timestamp DESC)`,
  `CREATE TABLE IF NOT EXISTS unlocked_badges (
    user_id TEXT NOT NULL,
    badge_id TEXT NOT NULL,
    unlocked_at INTEGER NOT NULL,
    elo INTEGER NOT NULL,
    PRIMARY KEY (user_id, badge_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS coach_reports (
    user_id TEXT PRIMARY KEY,
    chesscom_username TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    report_json TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
];

const ID_PATTERN = /^[a-fA-F0-9-]{16,64}$/;

/**
 * Dual-Mode Cloudflare D1 Client:
 * - When CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, and CLOUDFLARE_D1_DATABASE_ID are set,
 *   executes parameterized SQL directly against Cloudflare's official D1 HTTP API.
 * - Otherwise runs the exact same D1 SQLite schema on a local SQLite file via Node 22 node:sqlite.
 */
export class D1Client {
  public readonly mode: D1ProviderMode;
  private readonly cfAccountId: string;
  private readonly cfApiToken: string;
  private readonly cfDatabaseId: string;
  private localDb: DatabaseSync | null = null;
  private schemaReady = false;

  constructor() {
    const acc = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const tok = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
    const dbId = (process.env.CLOUDFLARE_D1_DATABASE_ID || '').trim();

    if (acc && tok && dbId && ID_PATTERN.test(acc) && ID_PATTERN.test(dbId)) {
      this.mode = 'cloudflare_d1';
      this.cfAccountId = acc;
      this.cfApiToken = tok;
      this.cfDatabaseId = dbId;
    } else {
      this.mode = 'local_d1_sqlite';
      this.cfAccountId = '';
      this.cfApiToken = '';
      this.cfDatabaseId = '';
      // WIZARD_CHESS_DATA_DIR lets tests (and alternate deployments) point the
      // local SQLite file somewhere disposable instead of the repo's .data/.
      const dataDir = process.env.WIZARD_CHESS_DATA_DIR
        ? path.resolve(process.env.WIZARD_CHESS_DATA_DIR)
        : path.resolve(process.cwd(), '.data');
      fs.mkdirSync(dataDir, { recursive: true });
      const dbPath = path.join(dataDir, 'wizard-chess-d1.sqlite');
      this.localDb = new DatabaseSync(dbPath);
      this.localDb.exec('PRAGMA foreign_keys = ON;');
      this.localDb.exec('PRAGMA journal_mode = WAL;');
    }
  }

  /** Releases the local SQLite handle. Required before deleting the data directory on Windows. */
  public close(): void {
    this.localDb?.close();
    this.localDb = null;
  }

  public async ensureSchema(): Promise<void> {
    if (this.schemaReady) return;
    for (const stmt of SCHEMA_STATEMENTS) {
      await this.query(stmt, []);
    }
    this.schemaReady = true;
  }

  public async query<T = Record<string, unknown>>(
    sql: string,
    params: Array<string | number | null> = []
  ): Promise<D1QueryResult<T>> {
    if (this.mode === 'cloudflare_d1') {
      const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
        this.cfAccountId
      )}/d1/database/${encodeURIComponent(this.cfDatabaseId)}/query`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.cfApiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sql, params }),
      });

      const payload = (await res.json().catch(() => null)) as any;
      if (!res.ok || !payload?.success) {
        const msg = payload?.errors?.[0]?.message || `Cloudflare D1 HTTP ${res.status}`;
        throw new Error(msg);
      }
      const first = Array.isArray(payload.result) ? payload.result[0] : null;
      return {
        results: (first?.results || []) as T[],
        success: Boolean(first?.success ?? true),
      };
    }

    if (!this.localDb) {
      throw new Error('Local D1 SQLite database not initialized');
    }

    const trimmed = sql.trim().toUpperCase();
    const stmt = this.localDb.prepare(sql);
    if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
      const rows = stmt.all(...params) as T[];
      return { results: rows, success: true };
    }
    stmt.run(...params);
    return { results: [], success: true };
  }

  public async first<T = Record<string, unknown>>(
    sql: string,
    params: Array<string | number | null> = []
  ): Promise<T | null> {
    const res = await this.query<T>(sql, params);
    return res.results.length > 0 ? res.results[0] : null;
  }
}
