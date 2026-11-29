# Sanctuary Chess (`sanctuary_chess`)

A 3D wizard-chess application: a Gothic-cathedral board with sculpted stone pieces, cinematic
captures, Stockfish-powered single-player AI, post-game analysis, and optional cloud-synced
accounts.

The long-term goal of this project is a **weekly coaching pipeline**: pull a player's recent
chess.com games automatically, analyse them together with the games played here, and produce a
strengths/weaknesses report plus a training plan for the coming week. Today the app ships the
single-player experience and the manual analysis tools; the scheduled pipeline is not built yet —
see [Roadmap](#roadmap).

---

## Quick start

Requires **Node.js 24+** (the server runs TypeScript natively via type-stripping and uses the
built-in `node:sqlite`). [Bun](https://bun.sh) also works.

```bash
bun install          # or: npm install
npm run dev          # http://localhost:3000
```

`npm run dev` serves the Vite app through the Express server with hot reload. With no
configuration it writes a local SQLite database to `.data/` and runs the exact D1 schema, so
accounts and match history work offline out of the box.

```bash
npm run build        # production bundle into dist/
npm start            # serve dist/ + API with NODE_ENV=production
```

## Configuration

Copy `.env.example` to `.env` if you want the dev server to talk to a real Cloudflare D1 database
instead of the local SQLite file:

| Variable | Purpose |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account id (all three `CLOUDFLARE_*` must be set to switch providers) |
| `CLOUDFLARE_API_TOKEN` | Token with D1 query permission |
| `CLOUDFLARE_D1_DATABASE_ID` | Target D1 database id |
| `PORT` | Dev/production server port (default `3000`) |
| `WIZARD_CHESS_DATA_DIR` | Override the local SQLite directory (used by tests) |

The three `CLOUDFLARE_*` values are server-side only. Never prefix them with `VITE_` — anything
prefixed that way is bundled into client JavaScript.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Express + Vite middleware with `node --watch` |
| `npm start` | Production server for `dist/` |
| `npm run build` | Vite production build |
| `npm run lint` | `tsc --noEmit` over `src/`, `server/`, `server.ts` |
| `npm test` | Node test runner: HTTP integration tests + asset integrity checks |
| `npm run preview` | Plain `vite preview` (frontend only, no API) |

The `predev` / `prebuild` / `prelint` hooks run `scripts/ensure-deps.mjs`, which installs
dependencies on first use and is cross-platform (the previous shell-bracket version only worked in
POSIX shells).

## Architecture

```
src/
  App.tsx                 React shell: HUD, overlays, modals, engine lifecycle
  wizardChessEngine.js    Three.js scene, board state, move choreography (~5.6k lines)
  components/             HomeOverlay, SanctumDrawer, HistoryAnalysisModal, BoardMinimap,
                          ChessComCoachPanel, AuthAccountModal
  ai/                     stockfishAgent (WASM worker), postGameAnalyzer, chessComCoach,
                          trainingData (drills/Elo presets), moveChronicle
  vfx/                    stoneDestruction, magicEffects, opponentFigure, trophyWall,
                          pieceReadability, pieceThemes
  data/                   matchRecords (local history), cloudAccount (API client)
  i18n/locale.ts          zh/en strings (zh is the default)
server.ts                 Express app: auth, sessions, sync API, static/Vite serving
server/d1Client.ts        Dual-mode client: Cloudflare D1 HTTP API or local node:sqlite
cloudflare/worker.ts      Same API on Cloudflare Workers (D1 binding + WebCrypto)
cloudflare/schema.sql     D1 schema, also embedded in d1Client for local use
test/                     api.test.mjs (real HTTP), assets.test.mjs (GLB + engine assets)
public/                   compressed GLB pieces/cathedral, Stockfish WASM
```

Two runtimes serve the **same ten endpoints** (`/api/auth/*`, `/api/user/*`): Express for local
development and self-hosting, and the Cloudflare Worker for production. `server/d1Client.ts` and
`cloudflare/worker.ts` each implement the schema against their own database adapter.

### Data model

[`cloudflare/schema.sql`](cloudflare/schema.sql) is the single source of truth: wrangler applies it
to D1 and `server/d1Client.ts` executes the same file onto `node:sqlite`, so the two runtimes cannot
drift. Tables:

| Table | Purpose |
| --- | --- |
| `users`, `sessions` | accounts and SHA-256-hashed session tokens |
| `user_preferences` | timezone, weekly-report opt-in, training days per week |
| `match_records` | games played on this site (JSON payload per game) |
| `external_games` | imported chess.com games, keyed by `(source, external_id)` for idempotent re-ingest |
| `weekly_runs` | one row per user/week: the pipeline's idempotency key and status |
| `weekly_reports` | generated report history (`facts_json` inputs + `report_json` output) |
| `weekly_plan_items` | the actionable items of a report, with completion tracking |
| `unlocked_badges`, `coach_reports` | trophy wall, and the legacy one-shot coach cache |

Sessions are SHA-256-hashed bearer tokens, also set as an `HttpOnly` cookie; passwords are scrypt
(Express) or PBKDF2 (Worker). Mutating `/api` routes require a CSRF signal
(`X-Requested-With: WizardChess` or a same-origin `Origin`).

## Testing

```bash
npm test
```

- `test/api.test.mjs` boots the real Express app on an ephemeral port with a throwaway SQLite
  directory and covers registration, login, CSRF rejection, session handling, match/badge/coach
  persistence, profile validation and logout.
- `test/assets.test.mjs` verifies every committed GLB decompresses to a valid glTF 2.0 header and
  that the Stockfish assets the AI layer loads are present.

Tests deliberately assert behaviour (HTTP requests/responses) rather than UI structure, so
interface refactors do not break them.

## Deploying to Cloudflare Workers

The Worker serves the SPA from the `ASSETS` binding and the API from D1.

```bash
# 1. Create the database and put its id in wrangler.toml
npx wrangler d1 create wizard-chess-db
#    -> copy database_id into the [[d1_databases]] block

# 2. Apply the schema
npx wrangler d1 execute wizard-chess-db --remote --file=cloudflare/schema.sql

# 3. Build and deploy
npm run build
npx wrangler deploy
```

`wrangler` is pinned in `devDependencies`, so `npx wrangler` uses the repo's version. For local
Worker testing use `npx wrangler dev` (it reads `.dev.vars`, which is gitignored).

**chess.com requires a `User-Agent`.** Without one the API answers `403`, and the Workers runtime
sends none by default. Setting it explicitly works and is verified by
[`scripts/ua-spike`](scripts/ua-spike): with
`User-Agent: SanctuaryChess/0.1 (+https://github.com/Chris-zheng/sanctuary_chess)` the archives
endpoint returns `200`; with no header it returns `403`. Any ingestion code must set that header.

## Roadmap

Not implemented yet, in rough dependency order:

1. **Server-side chess.com ingestion** — today `src/ai/chessComCoach.ts` fetches the public
   chess.com archives *in the browser* and caches them in `localStorage`. Weekly automation needs a
   Worker cron trigger writing games into D1.
2. **Generated analysis** — current "AI" analysis is Stockfish evaluation plus hand-written
   heuristics (`postGameAnalyzer.ts`, `chessComCoach.ts`). An LLM pass over the evaluated games is
   what turns numbers into a readable diagnosis.
3. **Weekly report + training plan** — tables for report history, a generation job, and a delivery
   channel (in-app page and/or email).
4. **Worker-side job execution** — cron + Queues/Durable Objects so per-user AI calls survive the
   Workers request lifetime.
5. **Hardening for real users** — rate limiting on auth, password reset, account deletion,
   observability, and D1 backups.

## License

No license file is present yet; treat the code as all-rights-reserved until one is added.
