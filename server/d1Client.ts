import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type D1ProviderMode = 'cloudflare_d1' | 'local_d1_sqlite';

export interface D1QueryResult<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
}

/**
 * `cloudflare/schema.sql` is the single source of truth for both runtimes: wrangler
 * applies it to D1, and this module executes the same file onto node:sqlite, so local
 * development, tests and production can never drift apart.
 */
const SCHEMA_FILE = new URL('../cloudflare/schema.sql', import.meta.url);

/**
 * Splits a SQL script into individual statements. `--` line comments and single-quoted
 * string literals are respected, so a semicolon inside either cannot split a statement
 * early.
 */
export function splitSqlStatements(script: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inString = false;
  let inLineComment = false;

  for (let i = 0; i < script.length; i += 1) {
    const ch = script[i];
    const next = script[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        current += ch;
      }
      continue;
    }

    if (!inString && ch === '-' && next === '-') {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (ch === "'") {
      inString = !inString;
    }

    if (ch === ';' && !inString) {
      const statement = current.trim();
      if (statement) statements.push(statement);
      current = '';
      continue;
    }

    current += ch;
  }

  const trailing = current.trim();
  if (trailing) statements.push(trailing);
  return statements;
}

function readSchemaStatements(): string[] {
  return splitSqlStatements(fs.readFileSync(SCHEMA_FILE, 'utf8'));
}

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
    for (const statement of readSchemaStatements()) {
      await this.query(statement, []);
    }
    // Seamlessly add columns introduced after initial table creation on existing databases.
    try {
      const cols = await this.query<{ name?: string }>('PRAGMA table_info(users)', []);
      const hasLichess = cols.results.some((c) => c.name === 'lichess_username');
      if (!hasLichess) {
        await this.query("ALTER TABLE users ADD COLUMN lichess_username TEXT DEFAULT ''", []);
      }
    } catch {
      // Ignore if PRAGMA is unsupported or column already exists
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
