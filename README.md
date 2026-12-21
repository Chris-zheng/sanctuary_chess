# SurvivalOS Wizard Chess (`sanctuary_chess`)

A 3D wizard-chess application: a Gothic-cathedral board with sculpted stone pieces, cinematic
captures, Stockfish-powered single-player AI, post-game analysis, and optional cloud-synced
accounts.

Production hostname: **https://chess.survivalos.app** (configured as a Worker custom domain in
[`wrangler.toml`](wrangler.toml)). The repository is still named `sanctuary_chess`; the product name
is SurvivalOS Wizard Chess.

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
| `LLM_API_KEY` | Enables weekly report generation. Without it the generate endpoint returns `503 LLM_NOT_CONFIGURED`. |
| `LLM_BASE_URL` | OpenAI-compatible base URL (default `https://api.openai.com/v1`; DeepSeek: `https://api.deepseek.com/v1`) |
| `LLM_MODEL` | Model id (default `gpt-4o-mini`) |
| `LLM_API_KEY_ZH` / `LLM_BASE_URL_ZH` / `LLM_MODEL_ZH` | Optional Chinese-report provider, overriding the defaults for `zh` |
| `LLM_API_KEY_EN` / `LLM_BASE_URL_EN` / `LLM_MODEL_EN` | Optional English-report provider, overriding the defaults for `en` |
| `LLM_TIMEOUT_MS` | Per-request timeout (default `45000`) |
| `WEEKLY_CRON_MAX_USERS` | Players handled per cron invocation (default `10`, hard cap `25`) |
| `EMAIL_API_KEY` | Resend API key. Without it the forgot-password endpoint answers `503 EMAIL_NOT_CONFIGURED`. |
| `EMAIL_FROM` | Verified sender address, e.g. `noreply@survivalos.app` |
| `EMAIL_API_URL` | Override for a Resend-compatible provider (default `https://api.resend.com/emails`) |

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
| `npm run worker:dev` | Run the Cloudflare Worker locally (local D1 simulation) |
| `npm run worker:deploy` | Build output is assumed; deploy the Worker |
| `npm run worker:dry-run` | Validate `wrangler.toml` + bundle the Worker, no upload |
| `npm run worker:tail` / `worker:deployments` / `worker:rollback` | Observe logs, list and roll back deployments |
| `npm run worker:d1:migrate` / `worker:d1:query -- "<sql>"` | Apply the schema, run a remote query |
| `npm run worker:secret:llm-key` / `worker:secret:list` | Store and list Worker secrets |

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

## Rate limiting

Mutating API requests are limited in both runtimes, on purpose before CSRF so abusive traffic is
rejected before any other work. Reads are not limited (a page load legitimately calls
`/api/auth/me` more than once).

| Bucket | Express (`server/rateLimit.ts`) | Worker |
| --- | --- | --- |
| `/api/auth/*` mutations, per client IP | 10 / 60 s | `AUTH_RATE_LIMITER` binding **and** a D1 counter, 10 / 60 s |
| `/api/auth/login`, per submitted identifier | 5 / 15 min | key `id:<identifier>`, 5 / 15 min (binding + D1) |
| `/api/user/*` mutations, per client IP | 120 / 60 s | `API_RATE_LIMITER` binding, 120 / 60 s |

Over-limit responses are `429` with `Retry-After` and `{ "error": "RATE_LIMITED" }`. Express limits
are overridable with `RATE_LIMIT_AUTH_MAX`, `RATE_LIMIT_LOGIN_MAX`, `RATE_LIMIT_API_MAX`, or
disabled entirely with `WIZARD_CHESS_DISABLE_RATE_LIMIT=1` (tests do this; a dedicated suite
exercises the limiter with tiny thresholds).

Caveats worth knowing:

- The Express buckets live in process memory. A multi-instance deployment multiplies the effective
  limit; a restart clears it.
- The Worker uses two layers because the platform one alone is not enough. Cloudflare's
  [rate-limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
  is documented as approximate and eventually consistent ("requests can exceed your configured limit
  while counts update in the background"), and in production a 30-request burst still returned
  `success: true` for every call. Credential endpoints therefore also increment a
  `rate_limit_counters` row in D1, which is exact: the 11th auth mutation in a minute is rejected even
  though the binding let it through. Both layers fail open so a broken limiter cannot take the site
  down, but both log to `wrangler tail` instead of failing silently.
- The per-identifier login bucket means an attacker who knows a username can lock that account out
  for the window. At this user count that is a better failure mode than unlimited guessing, but it
  is a deliberate trade-off.

## Weekly chess.com ingestion

`POST /api/user/chesscom/sync` imports the signed-in player's recent chess.com games into
`external_games`. It uses the username stored on the profile (never one supplied in the request),
so a caller cannot make the server fetch an arbitrary account.

- **Window.** The first sync fetches the last two monthly archives; later syncs start at the month
  of the most recent stored game. The window is clamped to 12 months so a stale or clock-skewed
  timestamp cannot fan out into an unbounded loop.
- **Idempotent.** Rows are keyed on `(source, external_id)` and inserted with
  `ON CONFLICT DO NOTHING`, so re-running a sync — or overlapping with the cron — adds nothing.
  The response reports `fetched` / `inserted` / `skipped` for the batch.
- **Filtered.** Non-standard variants (`rules != "chess"`), games that do not include the player,
  and games without a PGN are skipped.
- **User-Agent.** Requests carry `SanctuaryChess/0.1 (+repo)`; chess.com answers `403` without it.
  See [scripts/ua-spike](scripts/ua-spike).
- **Errors map to** `400 CHESSCOM_USERNAME_MISSING`, `404 CHESSCOM_USER_NOT_FOUND`,
  `429 CHESSCOM_RATE_LIMITED`, `502 CHESSCOM_UPSTREAM_ERROR`.

The Worker additionally runs `scheduled()` on the cron in `wrangler.toml`
(`0 18 * * SUN`, i.e. Monday 02:00 in Asia/Shanghai) for up to 25 enabled players, one at a time.
Cloudflare rejects a numeric day-of-week here, so the schedule uses the `SUN` keyword.
Each run does two phases: **import first**, then **generate one report per player**. Importing first
means a week's newest games are already stored when the report is built, and a player whose import
fails still gets a report attempt (based on what is already stored). One player's failure never
aborts the rest.

Generation inside the cron is skipped when work is already done, so a repeated or overlapping run
cannot spend the model budget twice:

| Condition | Outcome |
| --- | --- |
| a `weekly_reports` row exists for that week | skip (`report-exists`) |
| `weekly_runs.status = delivered` | skip (`delivered`) |
| `weekly_runs.status = failed` within the last 24 h | skip (`recently-failed`) |

`WEEKLY_CRON_MAX_USERS` (default 10, hard cap 25) bounds one invocation. Sequential generation is
deliberate at this scale — ten users of mostly-idle network waits fit comfortably in a cron run;
the cap keeps a bad day bounded and the remainder rolls into the next run. Moving to Cloudflare
Queues (one message per player, independent retries) is the upgrade path once that stops holding.

A run logs one line per player plus a machine-readable summary, e.g.
`[weekly-cron] summary {"users":2,"ingested":0,"generated":1,"skipped":1,"failed":0,"generationEnabled":true}`.

## Weekly report generation

`POST /api/user/weekly/generate` (authenticated) turns one week of imported games into a stored
report plus an actionable plan. Body is optional: `{ "weekStart": <epoch ms> }` snaps to the Monday
that starts that local week; the default is the previous week. The current and future weeks are
rejected with `400 INVALID_WEEK_START`.

The pipeline is split so each step is inspectable:

1. **Facts** (`shared/week.ts`) — deterministic statistics only: totals, win rate, per-colour and
   per-time-class splits, rating delta, opening distribution, recent form, and the first plies of up
   to two losses. No engine evaluation runs server-side, so no accuracy or blunder numbers exist.
2. **Prompt** (`shared/weeklyReport.ts`) — the facts JSON plus explicit constraints: use only the
   provided numbers, do not invent tactics or evaluations, make the plan concrete and dated. A week
   with no games is not skipped — it produces a maintenance plan, per an explicit product decision.
3. **Model** (`shared/llm.ts`) — any OpenAI-compatible provider. `response_format: json_object` is
   attempted first and dropped once if the provider rejects it; fenced replies are unwrapped.
4. **Validation** — required fields, length caps, plan item count and `kind` enum are enforced
   before anything is written. Invalid output returns `502 REPORT_INVALID` with the issue list and
   persists nothing.
5. **Storage** — `weekly_reports` (facts + report + model + prompt version + token counts),
   `weekly_plan_items` (the plan, for next week's follow-through check), and `weekly_runs`
   (`analyzing → delivered | failed`, with the error message and an attempt counter).

Report language follows `user_preferences.locale` (`zh` default, `en` supported); the timezone for
the week boundary comes from `user_preferences.timezone`. The **provider is chosen per language**:
`zh` reports go to DeepSeek and `en` reports to Gemini in the current configuration, each configured
independently via `LLM_*_ZH` / `LLM_*_EN` (see the configuration table). Without an override, a
language falls back to the default `LLM_*` provider, so a single provider also works.

Two resilience layers sit behind that:

1. **Model auto-recovery.** Providers retire and rename models constantly — during this project's
   own deployment DeepSeek silently dropped `deepseek-chat` and Gemini started prefixing ids with
   `models/`. If the configured model returns "not found", the client asks the provider for
   `GET /models`, picks the newest model of the same family *and* tier (a `flash` is never silently
   swapped for a `pro`), and retries once. The model that actually answered is what gets stored in
   `weekly_reports.model`.
2. **Provider fallback.** The report language's provider is tried first and the other language's
   provider second, so DeepSeek and Gemini cover each other. Fallback happens on any failure —
   outage, missing model, or output that fails validation — and every failed attempt is recorded in
   the response's `attempts` array and in `weekly_runs.last_error`.

A third rule handles reasoning models: they bill their thinking against `max_tokens`, so a small
budget yields `finish_reason: "length"` with no content. That is detected as `truncated` and retried
once with a larger budget instead of being reported as a malformed reply. (The live Chinese report
used 1,678 output tokens, so the original 900-token budget would have cut it off.)

Known limits, stated plainly: the report reasons over statistics and opening lines, not engine
evaluations, so its tactical claims are deliberately generic. Generation runs on the weekly cron as
well as this endpoint; see the ingestion section above for the skip rules that keep a repeated run
from regenerating the same week.

### Reading reports

`/report` is a separate entry point. `src/main.tsx` lazily imports the page only for that path, so
opening a report loads the shell, React and ~10 kB of page code — not the ~1.1 MB engine bundle or
the 17 MB of chess assets. (The app-wide stylesheet is still imported by the shell; splitting CSS per
entry is a follow-up.)

- `GET /api/user/weekly/reports` — the last 12 weeks (week, headline, model) plus
  `generationEnabled`, so the page can hide the generate button when no key is configured.
- `GET /api/user/weekly/report[?weekStart=…]` — facts, report and plan items for one week;
  defaults to the latest.
- `PATCH /api/user/weekly/plan` — `{ itemId, status }` with `pending | done | skipped`, scoped to
  the signed-in user so an item id from another account cannot be touched.

The page chrome is Chinese (matching the default locale); the report body follows
`user_preferences.locale`. The plan checklist writes through immediately, which is what makes next
week's follow-through measurable.

## How moves are graded

Two public platforms publish enough to borrow from, and they do not use the same scale.
What this repo uses, and where each piece comes from:

| Piece | Ours | Source |
|---|---|---|
| Rating thresholds | 5 / 10 / 20 percentage points of win probability | chess.com's expected-points model |
| Labels | best · good · inaccuracy · mistake · blunder · miss · book | chess.com's set |
| Win% conversion | `50 + 50·(2/(1+e^(−0.00368208·cp)) − 1)` | lichess |
| Per-move accuracy | `103.16681·e^(−0.04354415·Δ) − 3.16692 + 1` | lichess (`AccuracyPercent`) |
| Game and phase accuracy | volatility-weighted mean averaged with the harmonic mean | lichess |
| Exported annotations | PGN NAGs `$1` `$2` `$3` `$4` `$6` | PGN specification |

Thresholds are chess.com's because the labels are: Book and Miss only exist there.
Accuracy is lichess's because their formula and aggregation are published, so the
number can be reproduced instead of guessed.

Three things are deliberately not theirs:

- **Book** means "inside the training repertoire in `trainingData.ts`", not a complete
  opening database. A mainline that is missing from `OPENING_LINES` is graded normally.
- **Miss** is our own rule built on their idea: a forced mate that was not played, or a
  tactic worth at least three points while the position was still at least equal. We do
  not run their model.
- **Phase accuracy** slices the win-probability series per phase the way lichess does,
  and falls back to a plain mean for analyses stored before `whiteWinPct` existed.

The number still will not match another site for the same game: every ply here is
evaluated at depth 8–10 with an 85–140 ms budget, while the public sites use cloud
evaluations many plies deeper. Identical formulas over coarser inputs give different
ratings and different accuracy. Treat the value as comparable with itself over time,
not as a cross-platform score.

## chess.com data: two paths, on purpose

- **Server** (`external_games`) — written by the weekly cron and by "sync now", read by
  the weekly report and the stored coach report. This is the record of truth.
- **Browser** (`src/ai/chessComCoach.ts`) — fetched live when the player opens the coach
  panel, so the panel works without waiting for an import.

They are deliberately not merged. The report has to be reproducible from what is stored
(two runs on the same week must see the same facts), and the live panel should not go
blank because the database is an hour behind. The cost is that the same account is parsed
twice; the shapes are kept separate on purpose (`ExternalGame` server-side, a coach
report client-side), and the report never reads the browser path.

## Password reset
`POST /api/auth/forgot { email }` mails a 30-minute link to `https://<host>/reset?token=…`;
`POST /api/auth/reset { token, password }` consumes it. The pieces that matter:

- **No account enumeration.** Both an existing and a missing address get `202` with the same body,
  and an invalid address is never even looked up.
- **Only the hash is stored** (`password_reset_tokens.token_hash`), so a database leak does not hand
  out working links. Tokens are single-use and expire; using one drops every session for that user,
  so a reset also signs the attacker out.
- **Delivery is explicit.** With no `EMAIL_API_KEY` the endpoint answers `503 EMAIL_NOT_CONFIGURED`
  rather than pretending an email went out; the operator sees it immediately instead of users
  silently not receiving links.

The email provider is a single HTTP call (`shared/email.ts`, Resend by default), so swapping
providers does not touch the flow.

## Testing

```bash
npm test
```

### Pre-push checks

```bash
npm run hooks:install     # git config core.hooksPath .githooks  (once per clone)
```

`.githooks/pre-push` runs `bun install --frozen-lockfile`, `npm run lint` and `npm test`
before a push is sent. It exists because four pushes were built from a stale checkout or
forgot to regenerate the lockfile; each time a feature already in `main` was overwritten
and CI went red. Bypass it only with `git push --no-verify` when you are sure.

- `test/api.test.mjs` boots the real Express app on an ephemeral port with a throwaway SQLite
  directory and covers registration, login, CSRF rejection, session handling, match/badge/coach
  persistence, profile validation and logout.
- `test/assets.test.mjs` verifies every committed GLB decompresses to a valid glTF 2.0 header and
  that the Stockfish assets the AI layer loads are present.
- `test/schema.test.mjs` applies `cloudflare/schema.sql` from scratch and pins its integrity rules
  (status enum, one report per user/week, cascading deletes, idempotent re-ingest).
- `test/rate-limit.test.mjs` exercises the Express limiter with tiny thresholds.
- `test/chesscom.test.mjs` covers month planning, result derivation, variant filtering and upstream
  error mapping.
- `test/chesscom-sync.test.mjs` drives the sync endpoint end to end with `globalThis.fetch` swapped
  for a chess.com stub (dedupe, stored row shape, 404/429/502 paths, User-Agent on the wire).
- `test/weekly-unit.test.mjs` covers week boundaries across timezones, fact aggregation, PGN
  parsing, prompt branches (including the no-games case) and report validation.
- `test/weekly-generate.test.mjs` generates reports end to end with the model provider stubbed:
  persistence, plan rows, run state, locale/timezone preference, refusal of future weeks, invalid
  output, provider failure, and the missing-key path.

Tests deliberately assert behaviour (HTTP requests/responses) rather than UI structure, so
interface refactors do not break them.

### End-to-end (browser)

```bash
bun install
npx playwright install chromium   # once per machine; skip if a system Chrome is used
npm run build                     # the suite serves dist/
npm run test:e2e
```

`e2e/regression.mjs` drives a real headless Chromium against the built app: the 3D canvas and
camera presets, the audio toggle, the OTB focus/deliberate/vision flows, the 2D review board with
its SVG arrows, the mobile drawer at 390x844, and the `/report` page.

Two details that cost an afternoon if rediscovered:

- The suite starts the Express app itself on an ephemeral port (throwaway SQLite directory), so it
  needs `dist/` but no running server. Point it elsewhere with `E2E_BASE_URL`.
- WebGL needs SwiftShader in headless mode; the launch flags are already set, and `CHROMIUM_PATH`
  picks a system browser instead of Playwright's download.

The review-board fixtures live in `e2e/fixtures.mjs` and must match `MatchRecord` /
`MatchAnalysisResult` exactly — a stale fixture is what made the suite crash rather than fail.

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs typecheck, tests and build on Linux
**and** Windows for every push and pull request (Windows because npm scripts there go through
`cmd.exe`, which has already broken a POSIX-only shell trick once), plus a `wrangler` config
validation on Linux and the Playwright suite on Linux.

## Deploying to Cloudflare Workers

The Worker serves the SPA from the `ASSETS` binding and the API from D1.

**Step-by-step runbook with expected output, smoke tests, cron verification and rollback:
[DEPLOY.md](DEPLOY.md).** Short version:

```bash
npm run worker:d1:create      # once; paste the printed database_id into wrangler.toml
npm run worker:d1:migrate     # apply cloudflare/schema.sql to the remote database
npm run worker:secret:llm-key # store the model API key (prompts, never echoed)
npm run build
npm run worker:deploy
```

Non-secret model settings live in `[vars]` in `wrangler.toml` (`LLM_BASE_URL`, `LLM_MODEL`,
`LLM_TIMEOUT_MS`, `WEEKLY_CRON_MAX_USERS`), so switching providers is a config change.

`wrangler` is pinned in `devDependencies`, and every deploy step goes through an npm script so the
pinned version is what runs. Prefer the scripts over a bare `npx wrangler`: `npx` can resolve a
globally installed wrangler and silently run a different version (this happened on the dev machine,
where `npx wrangler` picked 4.132.0 instead of the pinned 4.169.1).

For local Worker testing use `npm run worker:dev` (it reads `.dev.vars`, which is gitignored).
`npm run worker:dry-run` validates the config and bundles the Worker without uploading — CI runs it
on every push.

**chess.com requires a `User-Agent`.** Without one the API answers `403`, and the Workers runtime
sends none by default. Setting it explicitly works and is verified by
[`scripts/ua-spike`](scripts/ua-spike): with
`User-Agent: SanctuaryChess/0.1 (+https://github.com/Chris-zheng/sanctuary_chess)` the archives
endpoint returns `200`; with no header it returns `403`. Any ingestion code must set that header.

## Roadmap

Not implemented yet, in rough dependency order:

1. ~~**Server-side chess.com ingestion**~~ — done: `shared/chesscom.ts`, `POST
   /api/user/chesscom/sync`, and a weekly Worker cron writing games into D1. Still open: the in-app
   coach (`src/ai/chessComCoach.ts`) fetches its own copy in the browser for interactive use, so
   the same games exist in two places for now.
2. **Generated analysis** — an LLM narrates the weekly statistics and writes a plan;
   since weekly-v3 a server-side engine pass (`shared/engineEval.ts`) also produces
   per-move loss, accuracy and up to five "moments" (blunder/mistake/inaccuracy with the
   engine's preferred move) for the week's external games. It is deliberately a shallow
   search (default depth 1 plus 2-ply quiescence, 6s budget, newest two games) — the
   Worker cannot load the browser's worker-style Stockfish build and a 30s CPU budget
   cannot run a deep search over a whole week. It finds hanging pieces and simple
   captures, not deep strategy; the prompt is told the depth and the budget, and the
   existing site-game mistake vault (client Stockfish) remains the deeper source.
   The pass is opt-in via the `ENGINE_ANALYSIS=on` Worker var: it is CPU-bound, so the
   Workers Free plan (10ms CPU per invocation) cannot run it — on the paid plan also set
   `[limits] cpu_ms` high enough for one cron to cover every player. With the flag absent
   (the default) generation behaves exactly as before.
   Remaining: deeper engine or a queue/offline analysis for full-game accuracy.
3. ~~**Weekly report delivery**~~ — done: `/report` ships full `zh`/`en` bilingual chrome, interactive trend chart navigation, Markdown copy, print/PDF dossier layout, and on-demand `POST /api/user/weekly/email`. Automated cron email delivery (`shared/weeklyEmail.ts`) is gated by `user_preferences.weekly_email_enabled` and a smart quiet-week filter (`shouldSendWeeklyEmail`) so inactive weeks never trigger spam.
4. ~~**Scheduled analysis**~~ — done: the weekly cron imports, generates reports, and delivers notable digests sequentially, skipping completed work. Scale path when that stops holding: Cloudflare Queues with one message per player, or Durable Objects for per-user serialisation.
5. **Hardening for real users** — rate limiting, password reset, account deletion, data export, D1 delta migrations, CI Playwright E2E, and `/api/health` readiness metadata shipped; email verification and scheduled D1 backups remain optional operational follow-ups.

### Evaluating a "Brilliant" badge, before writing any code

`!!` is the one chess.com rating we deliberately skipped. It is high status and easy to get wrong:
calling an ordinary good move brilliant makes every other rating look unreliable, which is worse
than not having the badge. So it goes on the roadmap as an **evaluation task**, not an
implementation one.

What it would have to satisfy, from chess.com's own description plus the PGN tradition:

1. **The move is not the only good move by luck.** If several moves keep the position, none of them
   is brilliant.
2. **Material is given up.** A sacrifice on the board, not merely an aggressive-looking move.
3. **The sacrifice is sound**: the engine still rates the position at least equal for the player
   after the best defence, and it usually needs a concrete follow-up (mate or decisive material).
4. **The player found it, the engine did not have to**: the move must not be a book move.

The evaluation work, in order of cost:

- **Define the acceptance set first.** Hand-label 50–100 positions from real games in this app where
  a human would say "that is brilliant". Without that set, any rule can be tuned until it "feels"
  right, which is exactly how badges become noise.
- **Prototype the detector offline** (`scripts/`, not shipped): flag a move when it sacrifices at
  least a minor piece, the position is still at least equal after the engine's best reply, and the
  best alternative is clearly worse. Measure precision on the acceptance set; a detector that fires
  on more than a handful of moves per hundred games is too loose.
- **Only then decide.** If precision is high on the labelled set, ship it behind the same
  `MoveQuality` plumbing (`'brilliant'` + NAG `$3`, which the PGN exporter already maps). If it is
  not, the honest outcome is to leave the badge out and say so here.

Cost of being wrong is asymmetric: a missing badge is invisible, a wrong one teaches the player to
distrust the review.

## License

No license file is present yet; treat the code as all-rights-reserved until one is added.
