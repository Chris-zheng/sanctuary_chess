# Migrations

`schema.sql` is the **baseline**: it creates every table with `CREATE TABLE IF NOT EXISTS`
and is safe to run on any database, fresh or existing.

SQLite has no `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, so changing an existing table
cannot be written idempotently. Those changes go here, one numbered file each:

```
cloudflare/migrations/0001_add_user_preferences_locale.sql
cloudflare/migrations/0002_add_report_delivery.sql
```

Rules:

1. **One change per file**, named `NNNN_lower_snake_case.sql`.
2. Files are applied in filename order, exactly once; `schema_migrations` records them.
3. A migration that has shipped is never edited — add another one.
4. Keep them small: a migration that rewrites data belongs in a script, not here.

Apply:

```bash
node scripts/migrate.mjs             # remote D1
node scripts/migrate.mjs --local     # local .wrangler database
node scripts/migrate.mjs --baseline  # record files already applied by hand
```
