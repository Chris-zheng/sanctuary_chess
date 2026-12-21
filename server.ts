import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
// `import type` is required here: Node's native TypeScript type-stripping cannot
// elide a type imported as a value, and `express` is CommonJS, so a plain named
// import throws `SyntaxError: Named export 'NextFunction' not found` at startup.
import type { Express, NextFunction, Request, Response } from 'express';
import { D1Client } from './server/d1Client.ts';
import { createRateLimiters, rateLimitOptionsFromEnv } from './server/rateLimit.ts';
import type { RateLimitOptions } from './server/rateLimit.ts';
import { ChessComError, fetchRecentGames } from './shared/chesscom.ts';
import { LichessError, fetchLichessRecentGames, validateLichessUsername } from './shared/lichess.ts';
import {
  isValidReviewGrade,
  sanitizeMistakeCardInput,
  scheduleNextReview,
  summarizeMistakeCards,
} from './shared/srs.ts';
import type { MistakeCard } from './shared/srs.ts';
import { createWeeklyStore } from './server/weeklyStore.ts';
import { generateWeeklyReport, ReportValidationError } from './shared/weeklyReport.ts';
import type { Locale, WeeklyReport } from './shared/weeklyReport.ts';
import {
  applyPreferencePatch,
  normalizePreferences,
  preferenceParams,
  UPSERT_PREFERENCES_SQL,
} from './shared/preferences.ts';
import type { PreferenceRow } from './shared/preferences.ts';
import { anyLlmConfigured, llmConfigFromEnv, llmProviderChain, LlmError } from './shared/llm.ts';
import { previousWeekStartMs, weekStartMs } from './shared/week.ts';
import type { SiteMatchRow } from './shared/week.ts';
import { rowsToPgn } from './shared/pgn.ts';
import { emailConfigFromEnv, sendEmail } from './shared/email.ts';
import { buildWeeklyDigestEmail } from './shared/weeklyEmail.ts';
import { RESET_TTL_MS, resetEmail, resetLink } from './shared/passwordReset.ts';
import {
  computeCrossWeekVerification,
  computeLongitudinalRadarSeries,
} from './shared/longitudinalReport.ts';
import type {
  CrossWeekExternalGameRow,
  CrossWeekMistakeRow,
} from './shared/longitudinalReport.ts';
import type { WeeklyFacts } from './shared/week.ts';
import {
  fetchLichessBroadcastRound,
  fetchLichessTopBroadcasts,
  getCuratedMasterGameSummaries,
  isValidRoundId,
  type MasterBroadcastEvent,
  type MasterGameSummary,
} from './shared/masterBroadcast.ts';
import {
  buildMasterCommentaryCacheKey,
  buildPositionFacts,
  generateAiMasterCommentary,
  generateLocalMasterCommentary,
  parseMasterCommentaryBody,
  type MasterMoveCommentary,
} from './shared/masterCommentary.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_COOKIE_NAME = 'wc_cf_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface AuthUser {
  id: string;
  username: string;
  email: string;
  chessComUsername: string;
  lichessUsername: string;
  createdAt: number;
  tokenHash: string;
}

function mapMistakeCardRow(row: Record<string, unknown>): MistakeCard {
  return {
    id: String(row.id),
    source:
      row.source === 'chesscom' || row.source === 'lichess' ? row.source : 'site',
    sourceGameId: String(row.source_game_id || ''),
    ply: Number(row.ply || 1),
    fen: String(row.fen || ''),
    playerColor: row.player_color === 'b' ? 'b' : 'w',
    playedUci: String(row.played_uci || ''),
    bestUci: String(row.best_uci || ''),
    playedSan: String(row.played_san || ''),
    bestSan: String(row.best_san || ''),
    evalBeforeCp: row.eval_before_cp === null || row.eval_before_cp === undefined ? null : Number(row.eval_before_cp),
    evalAfterCp: row.eval_after_cp === null || row.eval_after_cp === undefined ? null : Number(row.eval_after_cp),
    winLossPct: Number(row.win_loss_pct || 0),
    phase:
      row.phase === 'opening' || row.phase === 'endgame' ? row.phase : 'middlegame',
    openingName: String(row.opening_name || ''),
    aiElo: Number(row.ai_elo || 1400),
    note: String(row.note || ''),
    easeFactor: Number(row.ease_factor ?? 2.5),
    intervalDays: Number(row.interval_days ?? 0),
    repetitions: Number(row.repetitions ?? 0),
    lapses: Number(row.lapses ?? 0),
    nextReviewAt: Number(row.next_review_at || 0),
    lastReviewedAt:
      row.last_reviewed_at === null || row.last_reviewed_at === undefined
        ? null
        : Number(row.last_reviewed_at),
    createdAt: Number(row.created_at || 0),
  };
}

interface AuthedRequest extends Request {
  authUser?: AuthUser;
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = crypto.scryptSync(password, salt, expectedBuf.length);
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function extractSessionToken(req: Request): string | null {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token.length >= 24) return token;
  }
  const cookieHeader = req.headers.cookie || '';
  for (const seg of cookieHeader.split(';')) {
    const idx = seg.indexOf('=');
    if (idx === -1) continue;
    const key = seg.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      return decodeURIComponent(seg.slice(idx + 1).trim());
    }
  }
  return null;
}

function setSessionCookie(res: Response, req: Request, token: string, maxAgeSec: number): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
  ];
  if (isSecure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function verifyCsrf(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'WizardChess') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export interface WizardChessApp {
  app: Express;
  d1: D1Client;
}

export interface ServerOptions {
  /** Overrides for the in-process rate limiters (tests set `disabled: true`). */
  rateLimit?: Partial<RateLimitOptions>;
  /** Optional fetch implementation override (used by integration tests). */
  fetchImpl?: typeof fetch;
}

/**
 * Builds the Express (and, in dev, Vite middleware) app without binding a port.
 * `node server.ts` calls this and listens; tests import it directly and listen on port 0.
 */
export async function createServerApp(options: ServerOptions = {}): Promise<WizardChessApp> {
  const fetchFn = options.fetchImpl ?? fetch;
  const d1 = new D1Client();
  await d1.ensureSchema();
  const weeklyStore = createWeeklyStore(d1);

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  const rateLimits = options.rateLimit ?? rateLimitOptionsFromEnv();
  const limiters = createRateLimiters(rateLimits);

  // Rate limiting runs before CSRF so brute-force traffic is rejected before any
  // other work, and only for mutating requests: reads are cheap and a normal page
  // load legitimately hits /api/auth/me more than once.
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const isMutation =
      req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT' || req.method === 'DELETE';
    if (!isMutation) {
      next();
      return;
    }

    if (req.path.startsWith('/auth/login')) {
      // Two independent buckets: per-IP, and per-submitted-identifier so a single
      // account cannot be sprayed from many addresses.
      limiters.auth(req, res, () => limiters.loginIdentifier(req, res, next));
      return;
    }
    if (req.path.startsWith('/auth/')) {
      limiters.auth(req, res, next);
      return;
    }
    if (req.path.startsWith('/user/') || req.path.startsWith('/masters/')) {
      limiters.api(req, res, next);
      return;
    }
    next();
  });

  // CSRF check for mutating API endpoints
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT' || req.method === 'DELETE') {
      if (!verifyCsrf(req)) {
        res.status(403).json({ error: 'CSRF_CHECK_FAILED' });
        return;
      }
    }
    next();
  });

  async function resolveAuthUser(req: Request): Promise<AuthUser | null> {
    const token = extractSessionToken(req);
    if (!token) return null;
    const tokenHash = sha256Hex(token);
    const now = Date.now();
    const row = await d1.first<any>(
      `SELECT u.id, u.username, u.email, u.chesscom_username, u.lichess_username, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
      [tokenHash, now]
    );
    if (!row) return null;
    return {
      id: String(row.id),
      username: String(row.username),
      email: String(row.email),
      chessComUsername: String(row.chesscom_username || ''),
      lichessUsername: String(row.lichess_username || ''),
      createdAt: Number(row.created_at || 0),
      tokenHash,
    };
  }

  async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
    try {
      const user = await resolveAuthUser(req);
      if (!user) {
        res.status(401).json({ error: 'UNAUTHORIZED' });
        return;
      }
      req.authUser = user;
      next();
    } catch {
      res.status(500).json({ error: 'AUTH_LOOKUP_FAILED' });
    }
  }

  // --- Auth Endpoints ---
  app.get('/api/auth/me', async (req: Request, res: Response) => {
    try {
      const user = await resolveAuthUser(req);
      res.json({
        authenticated: Boolean(user),
        provider: d1.mode,
        user: user
          ? {
              id: user.id,
              username: user.username,
              email: user.email,
              chessComUsername: user.chessComUsername,
              lichessUsername: user.lichessUsername,
              createdAt: user.createdAt,
            }
          : null,
      });
    } catch {
      res.status(500).json({ error: 'SERVER_ERROR' });
    }
  });

  app.get('/api/health', async (_req: Request, res: Response) => {
    try {
      await d1.first('SELECT 1 AS ok');
      let schemaVersion: string | null = null;
      try {
        const mig = await d1.first<{ version?: string }>(
          'SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1'
        );
        if (mig?.version) schemaVersion = String(mig.version);
      } catch {
        // Older local databases without schema_migrations still report healthy.
      }
      res.json({
        ok: true,
        provider: d1.mode,
        timestamp: Date.now(),
        llmConfigured: anyLlmConfigured(process.env),
        emailConfigured: Boolean(emailConfigFromEnv(process.env)),
        schemaVersion,
      });
    } catch {
      res.status(503).json({ ok: false, error: 'DB_UNAVAILABLE' });
    }
  });

  app.post('/api/auth/register', async (req: Request, res: Response) => {
    try {
      const username = String(req.body?.username || '').trim();
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const chessComUsername = String(req.body?.chessComUsername || '')
        .trim()
        .toLowerCase()
        .slice(0, 32);
      const rawLichess = String(req.body?.lichessUsername || '').trim().slice(0, 32);
      const lichessUsername = rawLichess ? validateLichessUsername(rawLichess) : '';

      if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) {
        res.status(400).json({ error: 'INVALID_USERNAME' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) {
        res.status(400).json({ error: 'INVALID_EMAIL' });
        return;
      }
      if (password.length < 8 || password.length > 128) {
        res.status(400).json({ error: 'WEAK_PASSWORD' });
        return;
      }
      if (chessComUsername && !/^[a-z0-9_-]{3,25}$/.test(chessComUsername)) {
        res.status(400).json({ error: 'INVALID_CHESSCOM_USERNAME' });
        return;
      }
      if (rawLichess && !lichessUsername) {
        res.status(400).json({ error: 'INVALID_LICHESS_USERNAME' });
        return;
      }

      const existing = await d1.first(
        'SELECT id FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?) LIMIT 1',
        [username, email]
      );
      if (existing) {
        res.status(409).json({ error: 'ACCOUNT_EXISTS' });
        return;
      }

      const now = Date.now();
      const userId = crypto.randomUUID();
      const pwHash = hashPassword(password);
      await d1.query(
        'INSERT INTO users (id, username, email, password_hash, chesscom_username, lichess_username, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [userId, username, email, pwHash, chessComUsername, lichessUsername || '', now, now]
      );

      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = sha256Hex(rawToken);
      await d1.query(
        'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
        [tokenHash, userId, now + SESSION_TTL_MS, now]
      );

      setSessionCookie(res, req, rawToken, Math.floor(SESSION_TTL_MS / 1000));
      res.status(201).json({
        provider: d1.mode,
        sessionToken: rawToken,
        user: {
          id: userId,
          username,
          email,
          chessComUsername,
          lichessUsername: lichessUsername || '',
          createdAt: now,
        },
      });
    } catch {
      res.status(500).json({ error: 'REGISTER_FAILED' });
    }
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const identifier = String(req.body?.identifier || '').trim();
      const password = String(req.body?.password || '');
      if (!identifier || !password) {
        res.status(400).json({ error: 'INVALID_CREDENTIALS' });
        return;
      }

      const row = await d1.first<any>(
        'SELECT id, username, email, password_hash, chesscom_username, lichess_username, created_at FROM users WHERE lower(email) = lower(?) OR lower(username) = lower(?) LIMIT 1',
        [identifier, identifier]
      );

      if (!row || !verifyPassword(password, String(row.password_hash))) {
        res.status(401).json({ error: 'INVALID_CREDENTIALS' });
        return;
      }

      const now = Date.now();
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = sha256Hex(rawToken);
      await d1.query(
        'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
        [tokenHash, String(row.id), now + SESSION_TTL_MS, now]
      );

      // Opportunistically purge expired sessions for this user
      await d1.query('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?', [
        String(row.id),
        now,
      ]);

      setSessionCookie(res, req, rawToken, Math.floor(SESSION_TTL_MS / 1000));
      res.json({
        provider: d1.mode,
        sessionToken: rawToken,
        user: {
          id: String(row.id),
          username: String(row.username),
          email: String(row.email),
          chessComUsername: String(row.chesscom_username || ''),
          lichessUsername: String(row.lichess_username || ''),
          createdAt: Number(row.created_at || 0),
        },
      });
    } catch {
      res.status(500).json({ error: 'LOGIN_FAILED' });
    }
  });

  app.post('/api/auth/logout', async (req: Request, res: Response) => {
    try {
      const user = await resolveAuthUser(req);
      if (user) {
        await d1.query('DELETE FROM sessions WHERE token_hash = ?', [user.tokenHash]);
      }
      setSessionCookie(res, req, '', 0);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'LOGOUT_FAILED' });
    }
  });

  app.post('/api/auth/forgot', async (req: Request, res: Response) => {
    try {
      const email = String(req.body?.email ?? '')
        .trim()
        .toLowerCase();

      const mail = emailConfigFromEnv(process.env);
      // Without a provider the link cannot be delivered; say so instead of
      // pretending an email was sent.
      if (!mail) {
        res.status(503).json({ error: 'EMAIL_NOT_CONFIGURED' });
        return;
      }

      const now = Date.now();
      const user = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        ? await d1.first<{ id: string; email: string }>(
            'SELECT id, email FROM users WHERE lower(email) = lower(?)',
            [email]
          )
        : null;

      if (user) {
        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = sha256Hex(rawToken);
        await d1.query(
          'INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, used_at, created_at) VALUES (?, ?, ?, NULL, ?)',
          [tokenHash, user.id, now + RESET_TTL_MS, now]
        );

        const base = `${req.protocol}://${req.get('host')}`;
        const message = resetEmail(process.env.DEFAULT_LOCALE === 'en' ? 'en' : 'zh', resetLink(base, rawToken));
        try {
          await sendEmail(fetch, mail, { to: user.email, ...message });
        } catch (err) {
          console.error(`[forgot] send failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // Identical response either way, so the endpoint cannot enumerate accounts.
      res.status(202).json({ ok: true });
    } catch {
      res.status(500).json({ error: 'FORGOT_FAILED' });
    }
  });

  app.post('/api/auth/reset', async (req: Request, res: Response) => {
    try {
      const token = String(req.body?.token ?? '').trim();
      const password = String(req.body?.password ?? '');
      if (!token || password.length < 8 || password.length > 128) {
        res.status(400).json({ error: 'INVALID_RESET' });
        return;
      }

      const tokenHash = sha256Hex(token);
      const row = await d1.first<{ user_id: string; expires_at: number; used_at: number | null }>(
        'SELECT user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?',
        [tokenHash]
      );
      if (!row || row.used_at !== null || Number(row.expires_at) < Date.now()) {
        res.status(400).json({ error: 'INVALID_RESET' });
        return;
      }

      const now = Date.now();
      await d1.query('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [
        hashPassword(password),
        now,
        row.user_id,
      ]);
      await d1.query('UPDATE password_reset_tokens SET used_at = ? WHERE token_hash = ?', [now, tokenHash]);
      // A reset must not leave old sessions alive.
      await d1.query('DELETE FROM sessions WHERE user_id = ?', [row.user_id]);

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'RESET_FAILED' });
    }
  });

  // --- User Database Sync Endpoints (All protected by requireAuth + server-verified userId) ---
  app.get('/api/user/sync', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const matchRes = await d1.query<any>(
        'SELECT payload_json FROM match_records WHERE user_id = ? ORDER BY timestamp DESC LIMIT 50',
        [user.id]
      );
      const badgeRes = await d1.query<any>(
        'SELECT badge_id, unlocked_at, elo FROM unlocked_badges WHERE user_id = ? ORDER BY unlocked_at ASC',
        [user.id]
      );
      const coachRow = await d1.first<any>(
        'SELECT report_json FROM coach_reports WHERE user_id = ? LIMIT 1',
        [user.id]
      );

      const matches = matchRes.results
        .map((r) => {
          try {
            return JSON.parse(String(r.payload_json));
          } catch {
            return null;
          }
        })
        .filter(Boolean);

      const badges = badgeRes.results.map((b) => ({
        id: String(b.badge_id),
        unlockedAt: Number(b.unlocked_at),
        elo: Number(b.elo),
      }));

      let coachReport = null;
      if (coachRow?.report_json) {
        try {
          const parsed = JSON.parse(String(coachRow.report_json));
          const parsedUser =
            typeof parsed?.username === 'string' ? parsed.username.trim().toLowerCase() : '';
          const boundUser = String(user.chessComUsername || '').trim().toLowerCase();
          if (parsed && (!boundUser || !parsedUser || parsedUser === boundUser)) {
            coachReport = { ...parsed, ownerUserId: user.id };
          }
        } catch {
          coachReport = null;
        }
      }

      res.json({
        provider: d1.mode,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          chessComUsername: user.chessComUsername,
          lichessUsername: user.lichessUsername,
          createdAt: user.createdAt,
        },
        matches,
        badges,
        coachReport,
      });
    } catch {
      res.status(500).json({ error: 'SYNC_FAILED' });
    }
  });

  app.post('/api/user/matches', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const list = Array.isArray(req.body?.matches)
        ? req.body.matches.slice(0, 50)
        : req.body?.match
        ? [req.body.match]
        : [];

      let saved = 0;
      for (const m of list) {
        if (!m || typeof m.id !== 'string' || m.id.length > 80) continue;
        const ownedMatch = { ...m, ownerUserId: user.id };
        await d1.query(
          `INSERT INTO match_records (id, user_id, timestamp, result, player_color, ai_elo, payload_json)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, id) DO UPDATE SET
             timestamp = excluded.timestamp,
             result = excluded.result,
             player_color = excluded.player_color,
             ai_elo = excluded.ai_elo,
             payload_json = excluded.payload_json`,
          [
            m.id,
            user.id,
            Number(m.timestamp || Date.now()),
            String(m.result || 'draw').slice(0, 16),
            String(m.playerColor || 'w').slice(0, 4),
            Number(m.aiElo || 1200),
            JSON.stringify(ownedMatch),
          ]
        );
        saved++;
      }
      res.json({ ok: true, saved });
    } catch {
      res.status(500).json({ error: 'SAVE_MATCH_FAILED' });
    }
  });

  app.delete('/api/user/matches', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      await d1.query('DELETE FROM match_records WHERE user_id = ?', [req.authUser!.id]);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'DELETE_MATCHES_FAILED' });
    }
  });

  app.get('/api/user/matches/pgn', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const from = Number(req.query?.from);
      const to = Number(req.query?.to);
      // Bounded window: the export is a per-week download, not a full archive dump.
      if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 40 * 86_400_000) {
        res.status(400).json({ error: 'INVALID_RANGE' });
        return;
      }

      const rows = await d1.query<SiteMatchRow>(
        `SELECT id, timestamp, player_color, result, ai_elo, payload_json
           FROM match_records
          WHERE user_id = ? AND timestamp >= ? AND timestamp < ?
          ORDER BY timestamp ASC`,
        [user.id, from, to]
      );

      const pgn = rowsToPgn(rows.results);
      if (!pgn) {
        res.status(404).json({ error: 'NO_EXPORTABLE_GAMES' });
        return;
      }

      const day = new Date(from).toISOString().slice(0, 10);
      res.type('application/x-chess-pgn');
      res.setHeader('Content-Disposition', `attachment; filename="survivalos-chess-${day}.pgn"`);
      res.send(pgn);
    } catch {
      res.status(500).json({ error: 'PGN_EXPORT_FAILED' });
    }
  });

  app.post('/api/user/badges', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const list = Array.isArray(req.body?.badges) ? req.body.badges.slice(0, 32) : [];
      for (const b of list) {
        if (!b || typeof b.id !== 'string' || b.id.length > 64) continue;
        await d1.query(
          `INSERT INTO unlocked_badges (user_id, badge_id, unlocked_at, elo)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, badge_id) DO NOTHING`,
          [user.id, b.id, Number(b.unlockedAt || Date.now()), Number(b.elo || 1200)]
        );
      }
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'SAVE_BADGES_FAILED' });
    }
  });

  app.post('/api/user/coach-report', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const report = req.body?.report;
      const chessComUsername =
        report && typeof report.username === 'string'
          ? report.username.trim().toLowerCase().slice(0, 32)
          : '';
      if (!report || !/^[a-z0-9_-]{3,25}$/.test(chessComUsername)) {
        res.status(400).json({ error: 'INVALID_REPORT' });
        return;
      }
      const now = Date.now();
      const boundReport = {
        ...report,
        username: chessComUsername,
        ownerUserId: user.id,
      };
      await d1.query(
        `INSERT INTO coach_reports (user_id, chesscom_username, updated_at, report_json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           chesscom_username = excluded.chesscom_username,
           updated_at = excluded.updated_at,
           report_json = excluded.report_json`,
        [user.id, chessComUsername, now, JSON.stringify(boundReport)]
      );
      if (user.chessComUsername.trim().toLowerCase() !== chessComUsername) {
        await d1.query('UPDATE users SET chesscom_username = ?, updated_at = ? WHERE id = ?', [
          chessComUsername,
          now,
          user.id,
        ]);
      }
      res.json({ ok: true, chessComUsername });
    } catch {
      res.status(500).json({ error: 'SAVE_COACH_FAILED' });
    }
  });

  app.delete('/api/user/coach-report', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      await d1.query('DELETE FROM coach_reports WHERE user_id = ?', [req.authUser!.id]);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'DELETE_COACH_FAILED' });
    }
  });

  app.get('/api/user/preferences', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const row = await d1.first<PreferenceRow & { updated_at?: number }>(
        'SELECT * FROM user_preferences WHERE user_id = ?',
        [user.id]
      );
      const prefs = normalizePreferences(row);
      res.json({
        ...prefs,
        updatedAt: row?.updated_at ? Number(row.updated_at) : null,
      });
    } catch {
      res.status(500).json({ error: 'PREFERENCES_FETCH_FAILED' });
    }
  });

  app.patch('/api/user/preferences', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const existing = await d1.first<PreferenceRow>(
        'SELECT * FROM user_preferences WHERE user_id = ?',
        [user.id]
      );
      const result = applyPreferencePatch(req.body, existing);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }

      const now = Date.now();
      await d1.query(UPSERT_PREFERENCES_SQL, preferenceParams(user.id, result.value, now));

      res.json({
        ok: true,
        ...result.value,
        updatedAt: now,
      });
    } catch {
      res.status(500).json({ error: 'PREFERENCES_UPDATE_FAILED' });
    }
  });

  /**
   * Imports the user's recent chess.com games.
   *
   * Shared by the sync endpoint and by report generation, which calls it when the
   * requested week has no imported games yet — otherwise a user who binds
   * chess.com mid-week would see "no games played" until the weekly cron runs.
   */
  async function ingestChessComForUser(
    userId: string,
    username: string
  ): Promise<{ months: string[]; requests: number; fetched: number; inserted: number }> {
    const stats = await d1.first<{ n: number; last: number | null }>(
      `SELECT COUNT(*) AS n, MAX(end_time) AS last
         FROM external_games
        WHERE user_id = ? AND source = 'chesscom'`,
      [userId]
    );
    const before = Number(stats?.n ?? 0);

    const result = await fetchRecentGames(fetch, username, {
      now: new Date(),
      lastSyncedEndTimeMs: stats?.last ?? null,
    });

    const ingestedAt = Date.now();
    for (const game of result.games) {
      await d1.query(
        `INSERT INTO external_games
           (source, external_id, user_id, end_time, time_class, player_color, result,
            player_rating, opponent_rating, pgn, ingested_at)
         VALUES ('chesscom', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(source, external_id) DO NOTHING`,
        [
          game.externalId,
          userId,
          game.endTime,
          game.timeClass,
          game.playerColor,
          game.result,
          game.playerRating,
          game.opponentRating,
          game.pgn,
          ingestedAt,
        ]
      );
    }

    const afterRow = await d1.first<{ n: number }>(
      `SELECT COUNT(*) AS n FROM external_games WHERE user_id = ? AND source = 'chesscom'`,
      [userId]
    );

    return {
      months: result.months,
      requests: result.requestCount,
      fetched: result.games.length,
      inserted: Number(afterRow?.n ?? 0) - before,
    };
  }

  app.post('/api/user/chesscom/sync', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      // Always the stored username, never a client-supplied one: the request must
      // not be able to make us fetch an arbitrary account.
      const username = String(user.chessComUsername || '')
        .trim()
        .toLowerCase();
      if (!username) {
        res.status(400).json({ error: 'CHESSCOM_USERNAME_MISSING' });
        return;
      }

      const stats = await ingestChessComForUser(user.id, username);

      res.json({
        ok: true,
        username,
        ...stats,
        skipped: stats.fetched - stats.inserted,
      });
    } catch (err) {
      if (err instanceof ChessComError) {
        if (err.code === 'not_found') {
          res.status(404).json({ error: 'CHESSCOM_USER_NOT_FOUND' });
          return;
        }
        if (err.code === 'rate_limited') {
          res.status(429).json({ error: 'CHESSCOM_RATE_LIMITED' });
          return;
        }
        res.status(502).json({ error: 'CHESSCOM_UPSTREAM_ERROR' });
        return;
      }
      res.status(500).json({ error: 'CHESSCOM_SYNC_FAILED' });
    }
  });

  async function ingestLichessForUser(
    userId: string,
    username: string
  ): Promise<{ requests: number; fetched: number; inserted: number; sinceMs: number }> {
    const stats = await d1.first<{ n: number; last: number | null }>(
      `SELECT COUNT(*) AS n, MAX(end_time) AS last
         FROM external_games
        WHERE user_id = ? AND source = 'lichess'`,
      [userId]
    );
    const before = Number(stats?.n ?? 0);

    const result = await fetchLichessRecentGames(fetch, username, {
      now: new Date(),
      lastSyncedEndTimeMs: stats?.last ?? null,
    });

    const ingestedAt = Date.now();
    for (const game of result.games) {
      await d1.query(
        `INSERT INTO external_games
           (source, external_id, user_id, end_time, time_class, player_color, result,
            player_rating, opponent_rating, pgn, ingested_at)
         VALUES ('lichess', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(source, external_id) DO NOTHING`,
        [
          game.externalId,
          userId,
          game.endTime,
          game.timeClass,
          game.playerColor,
          game.result,
          game.playerRating,
          game.opponentRating,
          game.pgn,
          ingestedAt,
        ]
      );
    }

    const afterRow = await d1.first<{ n: number }>(
      `SELECT COUNT(*) AS n FROM external_games WHERE user_id = ? AND source = 'lichess'`,
      [userId]
    );

    return {
      requests: result.requestCount,
      fetched: result.games.length,
      inserted: Number(afterRow?.n ?? 0) - before,
      sinceMs: result.sinceMs,
    };
  }

  app.post('/api/user/lichess/sync', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const username = String(user.lichessUsername || '')
        .trim()
        .toLowerCase();
      if (!username) {
        res.status(400).json({ error: 'LICHESS_USERNAME_MISSING' });
        return;
      }

      const stats = await ingestLichessForUser(user.id, username);
      res.json({
        ok: true,
        username,
        ...stats,
        skipped: stats.fetched - stats.inserted,
      });
    } catch (err) {
      if (err instanceof LichessError) {
        if (err.code === 'not_found') {
          res.status(404).json({ error: 'LICHESS_USER_NOT_FOUND' });
          return;
        }
        if (err.code === 'rate_limited') {
          res.status(429).json({ error: 'LICHESS_RATE_LIMITED' });
          return;
        }
        res.status(502).json({ error: 'LICHESS_UPSTREAM_ERROR' });
        return;
      }
      res.status(500).json({ error: 'LICHESS_SYNC_FAILED' });
    }
  });

  app.get('/api/user/external-games', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const rawSource = String(req.query?.source || '').trim().toLowerCase();
      const rawLimit = Number(req.query?.limit);
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(50, Math.trunc(rawLimit)))
        : 24;

      const filterBySource = rawSource === 'chesscom' || rawSource === 'lichess';
      const rows = await d1.query<{
        source: string;
        external_id: string;
        end_time: number;
        time_class: string;
        player_color: string;
        result: string;
        player_rating: number | null;
        opponent_rating: number | null;
        pgn: string;
      }>(
        filterBySource
          ? `SELECT source, external_id, end_time, time_class, player_color, result,
                    player_rating, opponent_rating, pgn
               FROM external_games
              WHERE user_id = ? AND source = ?
              ORDER BY end_time DESC
              LIMIT ?`
          : `SELECT source, external_id, end_time, time_class, player_color, result,
                    player_rating, opponent_rating, pgn
               FROM external_games
              WHERE user_id = ? AND source IN ('chesscom', 'lichess')
              ORDER BY end_time DESC
              LIMIT ?`,
        filterBySource ? [user.id, rawSource, limit] : [user.id, limit]
      );

      res.json({
        games: rows.results.map((r) => ({
          source: r.source === 'lichess' ? 'lichess' : 'chesscom',
          externalId: String(r.external_id),
          endTime: Number(r.end_time),
          timeClass: String(r.time_class),
          playerColor: r.player_color === 'black' ? 'black' : 'white',
          result: r.result === 'win' ? 'win' : r.result === 'loss' ? 'loss' : 'draw',
          playerRating: r.player_rating === null ? null : Number(r.player_rating),
          opponentRating: r.opponent_rating === null ? null : Number(r.opponent_rating),
          pgn: String(r.pgn),
        })),
      });
    } catch {
      res.status(500).json({ error: 'EXTERNAL_GAMES_FETCH_FAILED' });
    }
  });

  // --- Personal Blunder Vault (SRS Mistake Cards) ---
  app.get('/api/user/mistakes', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const rows = await d1.query<Record<string, unknown>>(
        `SELECT id, source, source_game_id, ply, fen, player_color, played_uci, best_uci,
                played_san, best_san, eval_before_cp, eval_after_cp, win_loss_pct, phase,
                opening_name, ai_elo, note, ease_factor, interval_days, repetitions, lapses,
                next_review_at, last_reviewed_at, created_at
           FROM mistake_cards
          WHERE user_id = ?
          ORDER BY next_review_at ASC, created_at DESC
          LIMIT 200`,
        [user.id]
      );
      const cards = rows.results.map(mapMistakeCardRow);
      res.json({ cards, stats: summarizeMistakeCards(cards) });
    } catch {
      res.status(500).json({ error: 'MISTAKES_FETCH_FAILED' });
    }
  });

  app.post('/api/user/mistakes', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const rawList = Array.isArray(req.body?.cards)
        ? req.body.cards.slice(0, 30)
        : req.body?.card
        ? [req.body.card]
        : [];
      if (rawList.length === 0) {
        res.status(400).json({ error: 'NO_VALID_CARDS' });
        return;
      }

      const beforeRow = await d1.first<{ n: number }>(
        'SELECT COUNT(*) AS n FROM mistake_cards WHERE user_id = ?',
        [user.id]
      );
      const before = Number(beforeRow?.n ?? 0);
      const now = Date.now();
      let validCount = 0;

      for (const raw of rawList) {
        const card = sanitizeMistakeCardInput(raw);
        if (!card) continue;
        validCount += 1;
        await d1.query(
          `INSERT INTO mistake_cards
             (id, user_id, source, source_game_id, ply, fen, player_color, played_uci, best_uci,
              played_san, best_san, eval_before_cp, eval_after_cp, win_loss_pct, phase,
              opening_name, ai_elo, note, ease_factor, interval_days, repetitions, lapses,
              next_review_at, last_reviewed_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 2.5, 0, 0, 0, ?, NULL, ?)
           ON CONFLICT(user_id, source, source_game_id, ply) DO NOTHING`,
          [
            crypto.randomUUID(),
            user.id,
            card.source,
            card.sourceGameId,
            card.ply,
            card.fen,
            card.playerColor,
            card.playedUci,
            card.bestUci,
            card.playedSan || '',
            card.bestSan || '',
            card.evalBeforeCp ?? null,
            card.evalAfterCp ?? null,
            card.winLossPct,
            card.phase,
            card.openingName || '',
            card.aiElo ?? 1400,
            card.note || '',
            now,
            now,
          ]
        );
      }

      if (validCount === 0) {
        res.status(400).json({ error: 'NO_VALID_CARDS' });
        return;
      }

      const rows = await d1.query<Record<string, unknown>>(
        `SELECT id, source, source_game_id, ply, fen, player_color, played_uci, best_uci,
                played_san, best_san, eval_before_cp, eval_after_cp, win_loss_pct, phase,
                opening_name, ai_elo, note, ease_factor, interval_days, repetitions, lapses,
                next_review_at, last_reviewed_at, created_at
           FROM mistake_cards
          WHERE user_id = ?
          ORDER BY next_review_at ASC, created_at DESC
          LIMIT 200`,
        [user.id]
      );
      const cards = rows.results.map(mapMistakeCardRow);
      const saved = Math.max(0, cards.length - before);
      res.status(201).json({ ok: true, saved, cards, stats: summarizeMistakeCards(cards) });
    } catch {
      res.status(500).json({ error: 'MISTAKES_SAVE_FAILED' });
    }
  });

  app.post('/api/user/mistakes/review', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const cardId = String(req.body?.cardId ?? '').trim();
      const grade = req.body?.grade;
      if (!cardId || !isValidReviewGrade(grade)) {
        res.status(400).json({ error: 'INVALID_REVIEW' });
        return;
      }

      const existing = await d1.first<Record<string, unknown>>(
        `SELECT id, source, source_game_id, ply, fen, player_color, played_uci, best_uci,
                played_san, best_san, eval_before_cp, eval_after_cp, win_loss_pct, phase,
                opening_name, ai_elo, note, ease_factor, interval_days, repetitions, lapses,
                next_review_at, last_reviewed_at, created_at
           FROM mistake_cards
          WHERE id = ? AND user_id = ?`,
        [cardId, user.id]
      );
      if (!existing) {
        res.status(404).json({ error: 'MISTAKE_NOT_FOUND' });
        return;
      }

      const current = mapMistakeCardRow(existing);
      const next = scheduleNextReview(current, grade, Date.now());
      await d1.query(
        `UPDATE mistake_cards
            SET ease_factor = ?, interval_days = ?, repetitions = ?, lapses = ?,
                next_review_at = ?, last_reviewed_at = ?
          WHERE id = ? AND user_id = ?`,
        [
          next.easeFactor,
          next.intervalDays,
          next.repetitions,
          next.lapses,
          next.nextReviewAt,
          next.lastReviewedAt,
          cardId,
          user.id,
        ]
      );

      res.json({ ok: true, card: { ...current, ...next } });
    } catch {
      res.status(500).json({ error: 'MISTAKE_REVIEW_FAILED' });
    }
  });

  app.delete('/api/user/mistakes/:id', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const cardId = String(req.params?.id ?? '').trim();
      if (!cardId || cardId.length > 80) {
        res.status(400).json({ error: 'INVALID_MISTAKE_ID' });
        return;
      }
      const existing = await d1.first<{ id: string }>(
        'SELECT id FROM mistake_cards WHERE id = ? AND user_id = ?',
        [cardId, user.id]
      );
      if (!existing) {
        res.status(404).json({ error: 'MISTAKE_NOT_FOUND' });
        return;
      }
      await d1.query('DELETE FROM mistake_cards WHERE id = ? AND user_id = ?', [cardId, user.id]);
      res.json({ ok: true, deleted: cardId });
    } catch {
      res.status(500).json({ error: 'MISTAKE_DELETE_FAILED' });
    }
  });

  app.get('/api/user/export', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const [prefs, matchRows, badgeRows, externalRows, mistakeRows, reportRows] = await Promise.all([
        d1.first<Record<string, unknown>>('SELECT * FROM user_preferences WHERE user_id = ?', [user.id]),
        d1.query<{ payload_json: string }>(
          'SELECT payload_json FROM match_records WHERE user_id = ? ORDER BY timestamp DESC LIMIT 500',
          [user.id]
        ),
        d1.query<{ badge_id: string; unlocked_at: number; elo: number }>(
          'SELECT badge_id, unlocked_at, elo FROM unlocked_badges WHERE user_id = ? ORDER BY unlocked_at DESC',
          [user.id]
        ),
        d1.query<Record<string, unknown>>(
          `SELECT source, external_id, end_time, time_class, player_color, result,
                  player_rating, opponent_rating, pgn, ingested_at
             FROM external_games
            WHERE user_id = ?
            ORDER BY end_time DESC
            LIMIT 500`,
          [user.id]
        ),
        d1.query<Record<string, unknown>>(
          `SELECT id, source, source_game_id, ply, fen, player_color, played_uci, best_uci,
                  played_san, best_san, eval_before_cp, eval_after_cp, win_loss_pct, phase,
                  opening_name, ai_elo, note, ease_factor, interval_days, repetitions, lapses,
                  next_review_at, last_reviewed_at, created_at
             FROM mistake_cards
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 500`,
          [user.id]
        ),
        d1.query<{ week_start: number; source: string; model: string | null; facts_json: string; report_json: string; created_at: number }>(
          `SELECT week_start, source, model, facts_json, report_json, created_at
             FROM weekly_reports
            WHERE user_id = ?
            ORDER BY week_start DESC
            LIMIT 52`,
          [user.id]
        ),
      ]);

      const safeJson = (raw: string) => {
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      };

      const safeFile = user.username.replace(/[^a-zA-Z0-9_-]/g, '_') || 'player';
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="survivalos-chess-export-${safeFile}.json"`
      );
      res.json({
        version: 1,
        exportedAt: Date.now(),
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          chessComUsername: user.chessComUsername,
          lichessUsername: user.lichessUsername,
          createdAt: user.createdAt,
        },
        preferences: prefs
          ? {
              timezone: String(prefs.timezone || 'Asia/Shanghai'),
              locale: prefs.locale === 'en' ? 'en' : 'zh',
              weeklyReportEnabled: Number(prefs.weekly_report_enabled ?? 1) !== 0,
              trainingDaysPerWeek: Number(prefs.training_days_per_week ?? 3),
            }
          : null,
        matches: matchRows.results.map((r) => safeJson(r.payload_json)).filter(Boolean),
        badges: badgeRows.results.map((r) => ({
          id: r.badge_id,
          unlockedAt: Number(r.unlocked_at),
          elo: Number(r.elo),
        })),
        externalGames: externalRows.results.map((r) => ({
          source: String(r.source),
          externalId: String(r.external_id),
          endTime: Number(r.end_time),
          timeClass: String(r.time_class),
          playerColor: String(r.player_color),
          result: String(r.result),
          playerRating: r.player_rating === null ? null : Number(r.player_rating),
          opponentRating: r.opponent_rating === null ? null : Number(r.opponent_rating),
          pgn: String(r.pgn),
        })),
        mistakes: mistakeRows.results.map(mapMistakeCardRow),
        weeklyReports: reportRows.results.map((r) => ({
          weekStart: Number(r.week_start),
          source: r.source,
          model: r.model,
          createdAt: Number(r.created_at),
          facts: safeJson(r.facts_json),
          report: safeJson(r.report_json),
        })),
      });
    } catch {
      res.status(500).json({ error: 'EXPORT_FAILED' });
    }
  });

  app.delete('/api/user/account', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const password = String(req.body?.password ?? '');
      if (!password) {
        res.status(400).json({ error: 'PASSWORD_REQUIRED' });
        return;
      }
      const row = await d1.first<{ password_hash: string }>(
        'SELECT password_hash FROM users WHERE id = ?',
        [user.id]
      );
      if (!row || !verifyPassword(password, String(row.password_hash))) {
        res.status(403).json({ error: 'INVALID_PASSWORD' });
        return;
      }
      await d1.query('DELETE FROM users WHERE id = ?', [user.id]);
      setSessionCookie(res, req, '', 0);
      res.json({ ok: true, deleted: true });
    } catch {
      res.status(500).json({ error: 'ACCOUNT_DELETE_FAILED' });
    }
  });

  app.post('/api/user/weekly/generate', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;

      const prefs = await d1.first<PreferenceRow>(
        // SELECT * tolerates databases created before a column was added; missing
        // values fall back to defaults via normalizePreferences below.
        'SELECT * FROM user_preferences WHERE user_id = ?',
        [user.id]
      );
      const normalizedPrefs = normalizePreferences(prefs);
      const timezone = normalizedPrefs.timezone;
      const locale: Locale = normalizedPrefs.locale;
      const trainingDaysPerWeek = normalizedPrefs.trainingDaysPerWeek;

      // Resolved after the locale is known: each report language may use a
      // different provider, and the other language's provider is the backup.
      const providers = llmProviderChain(process.env as Record<string, string | undefined>, locale, locale === 'zh' ? 'en' : 'zh');
      if (providers.length === 0) {
        res.status(503).json({ error: 'LLM_NOT_CONFIGURED' });
        return;
      }

      const now = new Date();
      const currentWeekStart = weekStartMs(now, timezone);
      const requested = Number((req.body as { weekStart?: unknown } | undefined)?.weekStart);
      // Snap any supplied timestamp to the Monday that starts its local week, so a
      // caller cannot ask for an arbitrary range.
      const weekStart =
        Number.isFinite(requested) && requested > 0
          ? weekStartMs(new Date(requested), timezone)
          : previousWeekStartMs(now, timezone);

      if (weekStart >= currentWeekStart) {
        res.status(400).json({ error: 'INVALID_WEEK_START' });
        return;
      }

      const result = await generateWeeklyReport({
        fetchImpl: fetch,
        providers,
        store: weeklyStore,
        userId: user.id,
        weekStart,
        timezone,
        locale,
        trainingDaysPerWeek,
        // Pull Chess.com & Lichess games in when this week looks empty, so a user who binds
        // mid-week does not have to wait for the cron to get a real report.
        ensureGames: async () => {
          const chessComUser = String(user.chessComUsername || '')
            .trim()
            .toLowerCase();
          if (chessComUser) {
            try {
              await ingestChessComForUser(user.id, chessComUser);
            } catch {
              // One platform outage must not block the other or site-only reports.
            }
          }
          const lichessUser = String(user.lichessUsername || '')
            .trim()
            .toLowerCase();
          if (lichessUser) {
            try {
              await ingestLichessForUser(user.id, lichessUser);
            } catch {
              // Ignore upstream hiccup so report generation still proceeds.
            }
          }
        },
      });

      res.json({
        ok: true,
        weekStart,
        timezone,
        locale,
        reportId: result.reportId,
        model: result.model,
        attempts: result.attempts,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
        facts: result.facts,
        report: result.report,
      });
    } catch (err) {
      if (err instanceof LlmError) {
        if (err.code === 'not_configured') {
          res.status(503).json({ error: 'LLM_NOT_CONFIGURED' });
          return;
        }
        res.status(502).json({ error: 'LLM_REQUEST_FAILED', code: err.code });
        return;
      }
      if (err instanceof ReportValidationError) {
        res.status(502).json({ error: 'REPORT_INVALID', issues: err.issues });
        return;
      }
      res.status(500).json({ error: 'WEEKLY_GENERATE_FAILED' });
    }
  });

  app.get('/api/user/weekly/reports', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const rows = await d1.query<{
        week_start: number;
        created_at: number;
        report_json: string;
        model: string | null;
        source: string;
      }>(
        `SELECT week_start, created_at, report_json, model, source
           FROM weekly_reports
          WHERE user_id = ?
          ORDER BY week_start DESC
          LIMIT 12`,
        [user.id]
      );

      const reports = rows.results.map((row) => {
        let headline = '';
        try {
          headline = String(JSON.parse(String(row.report_json))?.headline ?? '');
        } catch {
          headline = '';
        }
        return {
          weekStart: Number(row.week_start),
          createdAt: Number(row.created_at),
          headline,
          model: row.model,
          source: String(row.source),
        };
      });

      res.json({
        reports,
        generationEnabled: anyLlmConfigured(process.env),
        emailEnabled: Boolean(emailConfigFromEnv(process.env)),
      });
    } catch {
      res.status(500).json({ error: 'WEEKLY_LIST_FAILED' });
    }
  });

  app.get('/api/user/weekly/longitudinal', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const [reportRows, mistakeRows, externalRows] = await Promise.all([
        d1.query<{ week_start: number; facts_json: string }>(
          `SELECT week_start, facts_json
             FROM weekly_reports
            WHERE user_id = ?
            ORDER BY week_start DESC
            LIMIT 12`,
          [user.id]
        ),
        d1.query<{
          id: string;
          phase: string;
          opening_name: string;
          source: string;
          source_game_id: string;
          win_loss_pct: number;
          repetitions: number;
          last_reviewed_at: number | null;
          created_at: number;
        }>(
          `SELECT id, phase, opening_name, source, source_game_id, win_loss_pct,
                  repetitions, last_reviewed_at, created_at
             FROM mistake_cards
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 200`,
          [user.id]
        ),
        d1.query<{
          external_id: string;
          source: string;
          end_time: number;
          result: string;
          pgn: string;
        }>(
          `SELECT external_id, source, end_time, result, pgn
             FROM external_games
            WHERE user_id = ?
            ORDER BY end_time DESC
            LIMIT 30`,
          [user.id]
        ),
      ]);

      const parsedReports: Array<{ weekStart: number; facts: WeeklyFacts }> = [];
      for (const row of reportRows.results) {
        try {
          const facts = JSON.parse(String(row.facts_json)) as WeeklyFacts;
          if (facts && typeof facts === 'object') {
            parsedReports.push({
              weekStart: Number(row.week_start),
              facts: { ...facts, weekStart: Number(row.week_start) },
            });
          }
        } catch {
          // Skip malformed stored JSON gracefully
        }
      }

      const mistakes: CrossWeekMistakeRow[] = mistakeRows.results.map((r) => {
        const rawPhase = String(r.phase);
        const phase: 'opening' | 'middlegame' | 'endgame' =
          rawPhase === 'opening' || rawPhase === 'endgame' ? rawPhase : 'middlegame';
        const rawSource = String(r.source);
        const source: 'site' | 'chesscom' | 'lichess' =
          rawSource === 'chesscom' || rawSource === 'lichess' ? rawSource : 'site';
        return {
          id: String(r.id),
          phase,
          openingName: String(r.opening_name ?? ''),
          source,
          sourceGameId: String(r.source_game_id ?? ''),
          winLossPct: Number(r.win_loss_pct ?? 0),
          repetitions: Number(r.repetitions ?? 0),
          lastReviewedAt: r.last_reviewed_at === null ? null : Number(r.last_reviewed_at),
          createdAt: Number(r.created_at ?? 0),
        };
      });

      const externalGames: CrossWeekExternalGameRow[] = externalRows.results.map((g) => ({
        externalId: String(g.external_id),
        source: String(g.source) === 'lichess' ? 'lichess' : 'chesscom',
        endTime: Number(g.end_time ?? 0),
        result:
          String(g.result) === 'win'
            ? 'win'
            : String(g.result) === 'loss'
            ? 'loss'
            : 'draw',
        pgn: String(g.pgn ?? ''),
      }));

      const { weeks, summary } = computeLongitudinalRadarSeries(parsedReports);
      const verification = computeCrossWeekVerification({ mistakes, externalGames });

      res.json({ weeks, summary, verification });
    } catch {
      res.status(500).json({ error: 'LONGITUDINAL_REPORT_FAILED' });
    }
  });

  app.get('/api/user/weekly/report', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const requested = Number(req.query?.weekStart);
      const hasWeek = Number.isFinite(requested) && requested > 0;

      const row = await d1.first<{
        week_start: number;
        created_at: number;
        source: string;
        facts_json: string;
        report_json: string;
        model: string | null;
      }>(
        hasWeek
          ? `SELECT week_start, created_at, source, facts_json, report_json, model
               FROM weekly_reports WHERE user_id = ? AND week_start = ?`
          : `SELECT week_start, created_at, source, facts_json, report_json, model
               FROM weekly_reports WHERE user_id = ?
               ORDER BY week_start DESC LIMIT 1`,
        hasWeek ? [user.id, Math.trunc(requested)] : [user.id]
      );

      if (!row) {
        res.status(404).json({ error: 'REPORT_NOT_FOUND' });
        return;
      }

      const items = await d1.query<{
        id: string;
        position: number;
        kind: string;
        title: string;
        detail: string | null;
        target_ref: string | null;
        target_value: number | null;
        status: string;
        completed_at: number | null;
      }>(
        `SELECT id, position, kind, title, detail, target_ref, target_value, status, completed_at
           FROM weekly_plan_items
          WHERE user_id = ? AND week_start = ?
          ORDER BY position ASC`,
        [user.id, Number(row.week_start)]
      );

      res.json({
        weekStart: Number(row.week_start),
        createdAt: Number(row.created_at),
        source: String(row.source),
        model: row.model,
        facts: JSON.parse(String(row.facts_json)),
        report: JSON.parse(String(row.report_json)),
        planItems: items.results.map((item) => ({
          id: String(item.id),
          position: Number(item.position),
          kind: String(item.kind),
          title: String(item.title),
          detail: item.detail === null ? null : String(item.detail),
          targetRef: item.target_ref === null ? null : String(item.target_ref),
          targetValue: item.target_value === null ? null : Number(item.target_value),
          status: String(item.status),
          completedAt: item.completed_at === null ? null : Number(item.completed_at),
        })),
      });
    } catch {
      res.status(500).json({ error: 'WEEKLY_REPORT_FAILED' });
    }
  });

  app.patch('/api/user/weekly/plan', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const body = (req.body ?? {}) as { itemId?: unknown; status?: unknown };
      const itemId = String(body.itemId ?? '').trim();
      const status = String(body.status ?? '').trim();

      if (!itemId || !['pending', 'done', 'skipped'].includes(status)) {
        res.status(400).json({ error: 'INVALID_PLAN_UPDATE' });
        return;
      }

      // Scope by user_id so an item id from another account cannot be touched.
      const existing = await d1.first<{ id: string }>(
        'SELECT id FROM weekly_plan_items WHERE id = ? AND user_id = ?',
        [itemId, user.id]
      );
      if (!existing) {
        res.status(404).json({ error: 'PLAN_ITEM_NOT_FOUND' });
        return;
      }

      await d1.query(
        'UPDATE weekly_plan_items SET status = ?, completed_at = ? WHERE id = ? AND user_id = ?',
        [status, status === 'done' ? Date.now() : null, itemId, user.id]
      );

      res.json({ ok: true, status });
    } catch {
      res.status(500).json({ error: 'PLAN_UPDATE_FAILED' });
    }
  });

  app.post('/api/user/weekly/email', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const emailConfig = emailConfigFromEnv(process.env);
      if (!emailConfig) {
        res.status(503).json({ error: 'EMAIL_NOT_CONFIGURED' });
        return;
      }

      const user = req.authUser!;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        weekStart?: unknown;
      };
      const requested = Number(body.weekStart);
      const hasWeek = Number.isFinite(requested) && requested > 0;

      const [row, prefRow] = await Promise.all([
        d1.first<{
          week_start: number;
          facts_json: string;
          report_json: string;
        }>(
          hasWeek
            ? `SELECT week_start, facts_json, report_json
                 FROM weekly_reports WHERE user_id = ? AND week_start = ?`
            : `SELECT week_start, facts_json, report_json
                 FROM weekly_reports WHERE user_id = ?
                 ORDER BY week_start DESC LIMIT 1`,
          hasWeek ? [user.id, Math.trunc(requested)] : [user.id]
        ),
        d1.first<PreferenceRow>('SELECT * FROM user_preferences WHERE user_id = ?', [user.id]),
      ]);

      if (!row) {
        res.status(404).json({ error: 'REPORT_NOT_FOUND' });
        return;
      }

      const planRows = await d1.query<{
        id: string;
        kind: string;
        title: string;
        detail: string | null;
        target_ref: string | null;
        target_value: number | null;
      }>(
        `SELECT id, kind, title, detail, target_ref, target_value
           FROM weekly_plan_items
          WHERE user_id = ? AND week_start = ?
          ORDER BY position ASC`,
        [user.id, Number(row.week_start)]
      );

      const prefs = normalizePreferences(prefRow);
      const origin =
        (process.env.PUBLIC_ORIGIN || '').trim() ||
        `${req.protocol}://${req.get('host') || 'localhost:3000'}`;

      const message = buildWeeklyDigestEmail({
        to: user.email,
        username: user.username,
        weekStart: Number(row.week_start),
        locale: prefs.locale,
        facts: JSON.parse(String(row.facts_json)) as WeeklyFacts,
        report: JSON.parse(String(row.report_json)) as WeeklyReport,
        planItems: planRows.results.map((item) => ({
          id: String(item.id),
          kind: String(item.kind),
          title: String(item.title),
          detail: item.detail,
          targetRef: item.target_ref,
          targetValue: item.target_value === null ? null : Number(item.target_value),
        })),
        origin,
      });

      await sendEmail(fetch, emailConfig, message);
      res.json({ ok: true, weekStart: Number(row.week_start), sentTo: user.email });
    } catch {
      res.status(502).json({ error: 'EMAIL_SEND_FAILED' });
    }
  });

  app.patch('/api/user/profile', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        chessComUsername?: unknown;
        lichessUsername?: unknown;
      };

      const hasChessCom = body.chessComUsername !== undefined;
      const hasLichess = body.lichessUsername !== undefined;

      let chessComUsername = String(user.chessComUsername || '').trim().toLowerCase();
      if (hasChessCom) {
        chessComUsername = String(body.chessComUsername || '')
          .trim()
          .toLowerCase()
          .slice(0, 32);
        if (chessComUsername && !/^[a-z0-9_-]{3,25}$/.test(chessComUsername)) {
          res.status(400).json({ error: 'INVALID_CHESSCOM_USERNAME' });
          return;
        }
      }

      let lichessUsername = String(user.lichessUsername || '').trim().toLowerCase();
      if (hasLichess) {
        const rawLichess = String(body.lichessUsername || '').trim().slice(0, 32);
        if (!rawLichess) {
          lichessUsername = '';
        } else {
          const validated = validateLichessUsername(rawLichess);
          if (!validated) {
            res.status(400).json({ error: 'INVALID_LICHESS_USERNAME' });
            return;
          }
          lichessUsername = validated;
        }
      }

      const prevChessCom = String(user.chessComUsername || '').trim().toLowerCase();
      await d1.query(
        'UPDATE users SET chesscom_username = ?, lichess_username = ?, updated_at = ? WHERE id = ?',
        [chessComUsername, lichessUsername, Date.now(), user.id]
      );

      let coachReportCleared = false;
      if (hasChessCom) {
        if (!chessComUsername) {
          await d1.query('DELETE FROM coach_reports WHERE user_id = ?', [user.id]);
          coachReportCleared = true;
        } else if (prevChessCom !== chessComUsername) {
          await d1.query(
            'DELETE FROM coach_reports WHERE user_id = ? AND lower(chesscom_username) != lower(?)',
            [user.id, chessComUsername]
          );
          coachReportCleared = true;
        }
      }

      res.json({ ok: true, chessComUsername, lichessUsername, coachReportCleared });
    } catch {
      res.status(500).json({ error: 'UPDATE_PROFILE_FAILED' });
    }
  });

  // --- Phase 4B: Top-GM Live Broadcasts & AI Move Commentary ---
  let masterEventsCache: { expiresAt: number; liveEvents: MasterBroadcastEvent[]; liveAvailable: boolean } | null = null;
  const masterRoundCache = new Map<string, { expiresAt: number; games: MasterGameSummary[] }>();

  app.get('/api/masters/events', async (_req: Request, res: Response) => {
    const curatedGames = getCuratedMasterGameSummaries();
    const now = Date.now();
    if (masterEventsCache && masterEventsCache.expiresAt > now) {
      res.json({
        liveEvents: masterEventsCache.liveEvents,
        curatedGames,
        liveAvailable: masterEventsCache.liveAvailable,
        fetchedAt: now,
        llmConfigured: anyLlmConfigured(process.env),
      });
      return;
    }

    let liveEvents: MasterBroadcastEvent[] = [];
    let liveAvailable = false;
    try {
      liveEvents = await fetchLichessTopBroadcasts(fetchFn, 10);
      liveAvailable = liveEvents.length > 0;
      masterEventsCache = {
        expiresAt: now + 60_000,
        liveEvents,
        liveAvailable,
      };
    } catch {
      // Upstream timeout or offline: still return curated offline mastergames cleanly.
      masterEventsCache = {
        expiresAt: now + 15_000,
        liveEvents: [],
        liveAvailable: false,
      };
    }

    res.json({
      liveEvents,
      curatedGames,
      liveAvailable,
      fetchedAt: now,
      llmConfigured: anyLlmConfigured(process.env),
    });
  });

  app.get('/api/masters/round/:roundId', async (req: Request, res: Response) => {
    const roundId = String(req.params.roundId || '').trim();
    if (!isValidRoundId(roundId)) {
      res.status(400).json({ error: 'INVALID_ROUND_ID' });
      return;
    }

    const now = Date.now();
    const hit = masterRoundCache.get(roundId);
    if (hit && hit.expiresAt > now) {
      res.json({ roundId, games: hit.games, fetchedAt: now, cached: true });
      return;
    }

    try {
      const eventFallback = typeof req.query.event === 'string' ? req.query.event.slice(0, 100) : undefined;
      const roundFallback = typeof req.query.round === 'string' ? req.query.round.slice(0, 60) : undefined;
      const games = await fetchLichessBroadcastRound(fetchFn, roundId, {
        eventFallback,
        roundFallback,
      });
      if (masterRoundCache.size > 40) masterRoundCache.clear();
      masterRoundCache.set(roundId, { expiresAt: now + 45_000, games });
      res.json({ roundId, games, fetchedAt: now, cached: false });
    } catch {
      res.status(502).json({ error: 'BROADCAST_ROUND_FETCH_FAILED', roundId, games: [] });
    }
  });

  app.post('/api/masters/comment', async (req: Request, res: Response) => {
    const parsed = parseMasterCommentaryBody(req.body);
    if (!parsed) {
      res.status(400).json({ error: 'INVALID_COMMENTARY_REQUEST' });
      return;
    }

    const facts = buildPositionFacts(parsed);
    if (!facts) {
      res.status(400).json({ error: 'INVALID_MOVE_CONTEXT' });
      return;
    }

    const cacheKey = buildMasterCommentaryCacheKey(parsed);
    const providers = llmProviderChain(
      process.env,
      parsed.locale,
      parsed.locale === 'zh' ? 'en' : 'zh',
    );
    const llmConfigured = providers.length > 0;

    // 1. Check global D1/SQLite cache first (zero token cost on repeat views)
    try {
      const cachedRow = await d1.first<{ payload_json?: string; model?: string | null }>(
        'SELECT payload_json, model FROM master_commentary_cache WHERE cache_key = ?',
        [cacheKey],
      );
      if (cachedRow?.payload_json) {
        const stored = JSON.parse(String(cachedRow.payload_json)) as MasterMoveCommentary;
        res.json({
          commentary: { ...stored, source: 'cache', model: cachedRow.model ?? stored.model ?? null },
          cached: true,
          llmConfigured,
        });
        return;
      }
    } catch {
      // Cache lookup error should never block commentary generation.
    }

    // 2. If LLM is configured, generate Stockfish-grounded commentary and cache it
    if (llmConfigured) {
      try {
        const result = await generateAiMasterCommentary({
          fetchImpl: fetchFn,
          providers,
          req: parsed,
        });
        try {
          await d1.query(
            `INSERT INTO master_commentary_cache
               (cache_key, game_key, ply, locale, payload_json, model, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(cache_key) DO UPDATE SET
               payload_json = excluded.payload_json,
               model = excluded.model,
               created_at = excluded.created_at`,
            [
              cacheKey,
              parsed.gameKey,
              parsed.ply,
              parsed.locale,
              JSON.stringify(result.commentary),
              result.model,
              Date.now(),
            ],
          );
        } catch {
          // Ignore non-fatal cache write failure.
        }
        res.json({
          commentary: result.commentary,
          cached: false,
          llmConfigured: true,
        });
        return;
      } catch {
        // Fall through cleanly to local tactical commentary on upstream outage.
      }
    }

    // 3. Guaranteed zero-failure local Stockfish-grounded fallback
    res.json({
      commentary: generateLocalMasterCommentary(parsed),
      cached: false,
      llmConfigured,
      fallback: true,
    });
  });

  // Unknown /api/* must answer with JSON, never with the SPA shell.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND' });
  });

  // --- Frontend Serving (Vite Dev Middleware or Static Dist) ---
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    // Express 5 rejects the bare '*' wildcard ("Missing parameter name at index 1"),
    // which crashed production startup. A RegExp path works on Express 4 and 5.
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return { app, d1 };
}

const invokedDirectly =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  createServerApp()
    .then(({ app, d1 }) => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(
          `[Wizard Chess Server] listening on http://0.0.0.0:${PORT} (DB: ${d1.mode})`
        );
      });
    })
    .catch((err) => {
      console.error('[Wizard Chess Server] startup error:', err);
      process.exit(1);
    });
}
