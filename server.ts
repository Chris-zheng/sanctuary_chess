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
import { createWeeklyStore } from './server/weeklyStore.ts';
import { generateWeeklyReport, ReportValidationError } from './shared/weeklyReport.ts';
import type { Locale } from './shared/weeklyReport.ts';
import { anyLlmConfigured, llmConfigFromEnv, llmProviderChain, LlmError } from './shared/llm.ts';
import { previousWeekStartMs, weekStartMs } from './shared/week.ts';
import type { SiteMatchRow } from './shared/week.ts';
import { rowsToPgn } from './shared/pgn.ts';
import { emailConfigFromEnv, sendEmail } from './shared/email.ts';
import { RESET_TTL_MS, resetEmail, resetLink } from './shared/passwordReset.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_COOKIE_NAME = 'wc_cf_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface AuthUser {
  id: string;
  username: string;
  email: string;
  chessComUsername: string;
  createdAt: number;
  tokenHash: string;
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
}

/**
 * Builds the Express (and, in dev, Vite middleware) app without binding a port.
 * `node server.ts` calls this and listens; tests import it directly and listen on port 0.
 */
export async function createServerApp(options: ServerOptions = {}): Promise<WizardChessApp> {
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
    if (req.path.startsWith('/user/')) {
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
      `SELECT u.id, u.username, u.email, u.chesscom_username, u.created_at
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
              createdAt: user.createdAt,
            }
          : null,
      });
    } catch {
      res.status(500).json({ error: 'SERVER_ERROR' });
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
        'INSERT INTO users (id, username, email, password_hash, chesscom_username, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [userId, username, email, pwHash, chessComUsername, now, now]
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
        'SELECT id, username, email, password_hash, chesscom_username, created_at FROM users WHERE lower(email) = lower(?) OR lower(username) = lower(?) LIMIT 1',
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

  function isValidIanaTimezone(tz: string): boolean {
    if (!tz || tz.length > 64) return false;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }

  app.get('/api/user/preferences', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const row = await d1.first<{
        timezone?: string;
        locale?: string;
        weekly_report_enabled?: number;
        training_days_per_week?: number;
        updated_at?: number;
      }>('SELECT * FROM user_preferences WHERE user_id = ?', [user.id]);

      res.json({
        timezone: typeof row?.timezone === 'string' && row.timezone ? row.timezone : 'Asia/Shanghai',
        locale: row?.locale === 'en' ? 'en' : 'zh',
        weeklyReportEnabled: row?.weekly_report_enabled === undefined ? true : Number(row.weekly_report_enabled) !== 0,
        trainingDaysPerWeek:
          row?.training_days_per_week !== undefined
            ? Math.max(1, Math.min(7, Math.trunc(Number(row.training_days_per_week)) || 3))
            : 3,
        updatedAt: row?.updated_at ? Number(row.updated_at) : null,
      });
    } catch {
      res.status(500).json({ error: 'PREFERENCES_FETCH_FAILED' });
    }
  });

  app.patch('/api/user/preferences', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        timezone?: unknown;
        locale?: unknown;
        weeklyReportEnabled?: unknown;
        trainingDaysPerWeek?: unknown;
      };

      const existing = await d1.first<{
        timezone?: string;
        locale?: string;
        weekly_report_enabled?: number;
        training_days_per_week?: number;
      }>('SELECT * FROM user_preferences WHERE user_id = ?', [user.id]);

      let timezone =
        typeof existing?.timezone === 'string' && existing.timezone ? existing.timezone : 'Asia/Shanghai';
      if (body.timezone !== undefined) {
        const tz = String(body.timezone || '').trim();
        if (!isValidIanaTimezone(tz)) {
          res.status(400).json({ error: 'INVALID_TIMEZONE' });
          return;
        }
        timezone = tz;
      }

      let locale: Locale = existing?.locale === 'en' ? 'en' : 'zh';
      if (body.locale !== undefined) {
        const loc = String(body.locale || '').trim().toLowerCase();
        if (loc !== 'zh' && loc !== 'en') {
          res.status(400).json({ error: 'INVALID_LOCALE' });
          return;
        }
        locale = loc;
      }

      let weeklyReportEnabled =
        existing?.weekly_report_enabled === undefined
          ? true
          : Number(existing.weekly_report_enabled) !== 0;
      if (body.weeklyReportEnabled !== undefined) {
        if (typeof body.weeklyReportEnabled !== 'boolean') {
          res.status(400).json({ error: 'INVALID_WEEKLY_FLAG' });
          return;
        }
        weeklyReportEnabled = body.weeklyReportEnabled;
      }

      let trainingDaysPerWeek =
        existing?.training_days_per_week !== undefined
          ? Math.max(1, Math.min(7, Math.trunc(Number(existing.training_days_per_week)) || 3))
          : 3;
      if (body.trainingDaysPerWeek !== undefined) {
        const days = Number(body.trainingDaysPerWeek);
        if (!Number.isInteger(days) || days < 1 || days > 7) {
          res.status(400).json({ error: 'INVALID_TRAINING_DAYS' });
          return;
        }
        trainingDaysPerWeek = days;
      }

      const now = Date.now();
      await d1.query(
        `INSERT INTO user_preferences (user_id, timezone, locale, weekly_report_enabled, training_days_per_week, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           timezone = excluded.timezone,
           locale = excluded.locale,
           weekly_report_enabled = excluded.weekly_report_enabled,
           training_days_per_week = excluded.training_days_per_week,
           updated_at = excluded.updated_at`,
        [user.id, timezone, locale, weeklyReportEnabled ? 1 : 0, trainingDaysPerWeek, now]
      );

      res.json({
        ok: true,
        timezone,
        locale,
        weeklyReportEnabled,
        trainingDaysPerWeek,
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

  app.post('/api/user/weekly/generate', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;

      const prefs = await d1.first<{ timezone?: string; locale?: string }>(
        // SELECT * tolerates databases created before a column was added (there is
        // no migration runner yet); missing values fall back to defaults below.
        'SELECT * FROM user_preferences WHERE user_id = ?',
        [user.id]
      );
      const timezone = prefs?.timezone || 'Asia/Shanghai';
      const locale: Locale = prefs?.locale === 'en' ? 'en' : 'zh';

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
        // Pull chess.com games in when this week looks empty, so a user who binds
        // mid-week does not have to wait for the cron to get a real report.
        ensureGames: async () => {
          const username = String(user.chessComUsername || '')
            .trim()
            .toLowerCase();
          if (username) await ingestChessComForUser(user.id, username);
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
      });
    } catch {
      res.status(500).json({ error: 'WEEKLY_LIST_FAILED' });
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

  app.patch('/api/user/profile', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const chessComUsername = String(req.body?.chessComUsername || '')
        .trim()
        .toLowerCase()
        .slice(0, 32);
      if (chessComUsername && !/^[a-z0-9_-]{3,25}$/.test(chessComUsername)) {
        res.status(400).json({ error: 'INVALID_CHESSCOM_USERNAME' });
        return;
      }
      const prevUsername = String(user.chessComUsername || '').trim().toLowerCase();
      await d1.query('UPDATE users SET chesscom_username = ?, updated_at = ? WHERE id = ?', [
        chessComUsername,
        Date.now(),
        user.id,
      ]);
      let coachReportCleared = false;
      if (!chessComUsername) {
        await d1.query('DELETE FROM coach_reports WHERE user_id = ?', [user.id]);
        coachReportCleared = true;
      } else if (prevUsername !== chessComUsername) {
        await d1.query(
          'DELETE FROM coach_reports WHERE user_id = ? AND lower(chesscom_username) != lower(?)',
          [user.id, chessComUsername]
        );
        coachReportCleared = true;
      }
      res.json({ ok: true, chessComUsername, coachReportCleared });
    } catch {
      res.status(500).json({ error: 'UPDATE_PROFILE_FAILED' });
    }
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
