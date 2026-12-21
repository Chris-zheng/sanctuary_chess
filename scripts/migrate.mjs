#!/usr/bin/env node
// Applies cloudflare/migrations/*.sql in order, once each, and records them.
//
// schema.sql stays the idempotent baseline for a fresh database (CREATE ... IF NOT
// EXISTS). ALTER TABLE has no IF NOT EXISTS in SQLite, so any change to an existing
// table must live in a numbered migration file instead.
//
//   node scripts/migrate.mjs            # apply pending migrations to remote D1
//   node scripts/migrate.mjs --local    # ...to the local .wrangler database
//   node scripts/migrate.mjs --baseline # record every file as applied, run nothing
//
// --baseline exists for databases that were changed by hand before this existed;
// it records the current files without executing them.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const MIGRATIONS_DIR = path.join(ROOT, 'cloudflare', 'migrations');
const DB_NAME = 'wizard-chess-db';
const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

const args = process.argv.slice(2);
const local = args.includes('--local');
const baseline = args.includes('--baseline');
const dryRun = args.includes('--dry-run');
const target = local ? '--local' : '--remote';

function wrangler(extra) {
  return execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', DB_NAME, target, ...extra], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function queryJson(sql) {
  const out = wrangler(['--json', '--command', sql]);
  const [first] = JSON.parse(out);
  return first?.results ?? [];
}

function appliedVersions() {
  try {
    return new Set(queryJson('SELECT version FROM schema_migrations').map((row) => String(row.version)));
  } catch {
    // The table is created by schema.sql; if this is the first run on a database
    // that predates it, tell the operator what to do rather than crashing.
    console.error(
      'schema_migrations is missing. Run `npm run worker:d1:migrate` (schema.sql) first.',
    );
    process.exit(1);
  }
}

const files = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort();

if (files.length === 0) {
  console.log('No migration files in cloudflare/migrations — nothing to do.');
  process.exit(0);
}

const applied = appliedVersions();
const pending = files.filter((name) => !applied.has(name.replace(/\.sql$/, '')));

if (pending.length === 0) {
  console.log(`All ${files.length} migration(s) already applied.`);
  process.exit(0);
}

if (dryRun) {
  console.log(`Pending migrations (${pending.length}): ${pending.join(', ')}`);
  process.exit(0);
}

if (baseline) {
  for (const name of pending) {
    const version = name.replace(/\.sql$/, '');
    wrangler(['--command', `INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES ('${version}', ${Date.now()})`]);
    console.log(`baselined ${version}`);
  }
  process.exit(0);
}

for (const name of pending) {
  const version = name.replace(/\.sql$/, '');
  const file = path.join(MIGRATIONS_DIR, name);
  // Normalised to LF before pattern checks: the checkout on Windows has CRLF, and the
  // duplicate-column regex below pairs a comment line with \n, which fails on a trailing \r.
  const sql = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  console.log(`applying ${version}...`);
  try {
    // Pass the absolute file path via --file rather than --command: SQL files often
    // start with `--` comments, which wrangler's CLI parser misreads as flags if passed
    // as a bare `--command <sql>` argument.
    wrangler(['--file', file]);
    wrangler([
      '--command',
      `INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES ('${version}', ${Date.now()})`,
    ]);
    console.log(`  done`);
  } catch (err) {
    const detail = [err.stdout, err.stderr, err.message]
      .filter(Boolean)
      .map((chunk) => String(chunk).trim())
      .join('\n');
    // Fresh databases initialized from schema.sql already include columns added by
    // historical ALTER TABLE ADD COLUMN migrations; record as applied safely.
    if (/duplicate column name/i.test(detail) && /^\s*(--.*\n|\s)*ALTER\s+TABLE\s+\S+\s+ADD\s+COLUMN\b/i.test(sql)) {
      wrangler([
        '--command',
        `INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES ('${version}', ${Date.now()})`,
      ]);
      console.log(`  column already present (baseline recorded)`);
      continue;
    }
    const summaryLine =
      detail
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line && !/proxy environment variables detected/i.test(line)) ?? detail;
    console.error(`  FAILED: ${summaryLine}`);
    console.error('  later migrations were not applied.');
    process.exit(1);
  }
}

console.log(`Applied ${pending.length} migration(s).`);
