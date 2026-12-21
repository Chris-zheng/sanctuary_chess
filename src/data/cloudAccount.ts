import type { MatchRecord, UnlockedBadgeEntry } from './matchRecords';
import type { ChessComCoachReport } from '../ai/chessComCoach';
import type {
  MistakeCard,
  MistakeCardInput,
  MistakeVaultStats,
  ReviewGrade,
} from '../../shared/srs';

export type D1ProviderMode = 'cloudflare_d1' | 'local_d1_sqlite';

export interface CloudUserProfile {
  id: string;
  username: string;
  email: string;
  chessComUsername: string;
  lichessUsername?: string;
  createdAt: number;
}

export interface CloudAccountState {
  initialized: boolean;
  authenticated: boolean;
  provider: D1ProviderMode;
  user: CloudUserProfile | null;
  lastSyncedAt: number | null;
}

export interface CloudSyncPayload {
  provider: D1ProviderMode;
  user: CloudUserProfile;
  matches: MatchRecord[];
  badges: UnlockedBadgeEntry[];
  coachReport: ChessComCoachReport | null;
}

// Keep fallback Bearer token strictly in JS memory (never written to localStorage/sessionStorage)
let inMemoryToken: string | null = null;

let currentState: CloudAccountState = {
  initialized: false,
  authenticated: false,
  provider: 'local_d1_sqlite',
  user: null,
  lastSyncedAt: null,
};

type AccountListener = (state: CloudAccountState) => void;
const listeners = new Set<AccountListener>();

function emitState(next: Partial<CloudAccountState>): void {
  currentState = { ...currentState, ...next };
  for (const fn of listeners) {
    try {
      fn(currentState);
    } catch {
      // ignore listener errors
    }
  }
}

export function getCloudAccountState(): CloudAccountState {
  return currentState;
}

export function isCloudAuthenticated(): boolean {
  return currentState.authenticated && Boolean(currentState.user);
}

export function getActiveUserId(): string | null {
  return currentState.authenticated && currentState.user ? currentState.user.id : null;
}

export function getActiveStorageScope(): string {
  const uid = getActiveUserId();
  return uid ? `user_${uid}` : 'guest';
}

export function clearUserScopedCache(userId: string | null | undefined): void {
  if (!userId) return;
  try {
    const prefix = `wizard_chess_u_${userId}_`;
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

export function subscribeCloudAccount(fn: AccountListener): () => void {
  listeners.add(fn);
  fn(currentState);
  return () => {
    listeners.delete(fn);
  };
}

async function apiFetch<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'WizardChess',
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...((init.headers as Record<string, string>) || {}),
  };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }

  const res = await fetch(path, {
    ...init,
    credentials: 'include',
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errCode = typeof data?.error === 'string' ? data.error : `HTTP_${res.status}`;
    throw new Error(errCode);
  }
  return data as T;
}

export async function fetchSessionStatus(): Promise<CloudAccountState> {
  try {
    const res = await apiFetch<{
      authenticated: boolean;
      provider: D1ProviderMode;
      user: CloudUserProfile | null;
    }>('/api/auth/me', { method: 'GET' });
    emitState({
      initialized: true,
      authenticated: Boolean(res.authenticated && res.user),
      provider: res.provider || 'local_d1_sqlite',
      user: res.user || null,
    });
  } catch {
    emitState({ initialized: true });
  }
  return currentState;
}

export async function registerCloudAccount(input: {
  username: string;
  email: string;
  password: string;
  chessComUsername?: string;
  lichessUsername?: string;
}): Promise<CloudUserProfile> {
  const res = await apiFetch<{
    provider: D1ProviderMode;
    sessionToken?: string;
    user: CloudUserProfile;
  }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (res.sessionToken) {
    inMemoryToken = res.sessionToken;
  }
  emitState({
    initialized: true,
    authenticated: true,
    provider: res.provider || 'local_d1_sqlite',
    user: res.user,
    lastSyncedAt: Date.now(),
  });
  void flushPendingLocale();
  return res.user;
}

export async function loginCloudAccount(input: {
  identifier: string;
  password: string;
}): Promise<CloudUserProfile> {
  const res = await apiFetch<{
    provider: D1ProviderMode;
    sessionToken?: string;
    user: CloudUserProfile;
  }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (res.sessionToken) {
    inMemoryToken = res.sessionToken;
  }
  emitState({
    initialized: true,
    authenticated: true,
    provider: res.provider || 'local_d1_sqlite',
    user: res.user,
    lastSyncedAt: Date.now(),
  });
  void flushPendingLocale();
  return res.user;
}

export async function logoutCloudAccount(): Promise<string | null> {
  const prevUserId = currentState.user?.id ?? null;
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // ignore network failure on logout
  } finally {
    inMemoryToken = null;
    clearUserScopedCache(prevUserId);
    emitState({
      authenticated: false,
      user: null,
      lastSyncedAt: null,
    });
  }
  return prevUserId;
}

export async function pullCloudDatabase(): Promise<CloudSyncPayload> {
  const data = await apiFetch<CloudSyncPayload>('/api/user/sync', { method: 'GET' });
  emitState({
    initialized: true,
    authenticated: true,
    provider: data.provider || currentState.provider,
    user: data.user,
    lastSyncedAt: Date.now(),
  });
  void flushPendingLocale();
  return data;
}

export async function updateCloudExternalAccounts(patch: {
  chessComUsername?: string;
  lichessUsername?: string;
}): Promise<{
  chessComUsername: string;
  lichessUsername: string;
  coachReportCleared: boolean;
}> {
  const res = await apiFetch<{
    ok: boolean;
    chessComUsername: string;
    lichessUsername?: string;
    coachReportCleared?: boolean;
  }>('/api/user/profile', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  const lichessUsername = res.lichessUsername ?? currentState.user?.lichessUsername ?? '';
  if (currentState.user) {
    emitState({
      user: {
        ...currentState.user,
        chessComUsername: res.chessComUsername,
        lichessUsername,
      },
    });
  }
  return {
    chessComUsername: res.chessComUsername,
    lichessUsername,
    coachReportCleared: Boolean(res.coachReportCleared),
  };
}

export async function updateCloudChessComUsername(
  chessComUsername: string
): Promise<{ chessComUsername: string; coachReportCleared: boolean }> {
  const res = await updateCloudExternalAccounts({ chessComUsername });
  return {
    chessComUsername: res.chessComUsername,
    coachReportCleared: res.coachReportCleared,
  };
}

export async function pushMatchesToCloud(matches: MatchRecord[]): Promise<void> {
  if (!isCloudAuthenticated() || matches.length === 0) return;
  try {
    await apiFetch('/api/user/matches', {
      method: 'POST',
      body: JSON.stringify({ matches }),
    });
    emitState({ lastSyncedAt: Date.now() });
  } catch {
    // non-blocking background sync
  }
}

export async function deleteAllCloudMatches(): Promise<void> {
  if (!isCloudAuthenticated()) return;
  try {
    await apiFetch('/api/user/matches', { method: 'DELETE' });
    emitState({ lastSyncedAt: Date.now() });
  } catch {
    // non-blocking
  }
}

export async function pushBadgesToCloud(badges: UnlockedBadgeEntry[]): Promise<void> {
  if (!isCloudAuthenticated() || badges.length === 0) return;
  try {
    await apiFetch('/api/user/badges', {
      method: 'POST',
      body: JSON.stringify({ badges }),
    });
    emitState({ lastSyncedAt: Date.now() });
  } catch {
    // non-blocking
  }
}

export async function pushCoachReportToCloud(report: ChessComCoachReport): Promise<void> {
  if (!isCloudAuthenticated() || !report) return;
  try {
    const res = await apiFetch<{ ok: boolean; chessComUsername?: string }>(
      '/api/user/coach-report',
      {
        method: 'POST',
        body: JSON.stringify({ report }),
      }
    );
    const nextUser =
      currentState.user && res.chessComUsername
        ? { ...currentState.user, chessComUsername: res.chessComUsername }
        : currentState.user;
    emitState({ user: nextUser, lastSyncedAt: Date.now() });
  } catch {
    // non-blocking
  }
}

export async function deleteCloudCoachReport(): Promise<void> {
  if (!isCloudAuthenticated()) return;
  try {
    await apiFetch('/api/user/coach-report', { method: 'DELETE' });
    emitState({ lastSyncedAt: Date.now() });
  } catch {
    // non-blocking
  }
}

/**
 * Requests a password-reset email. The server answers the same way whether or not
 * the address exists, so the UI must not read anything into success.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  await apiFetch('/api/auth/forgot', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

/** Consumes a reset token from the email link. */
export async function resetPassword(token: string, password: string): Promise<void> {
  await apiFetch('/api/auth/reset', {
    method: 'POST',
    body: JSON.stringify({ token, password }),
  });
}

/**
 * Asks the server to import the linked chess.com account.
 *
 * The weekly report reads the server's copy (`external_games`), which the cron
 * otherwise only refreshes once a week — so binding a username or pressing "sync
 * now" must call this, not just push local records.
 */
export async function syncChessComFromServer(): Promise<{
  months: string[];
  requests: number;
  fetched: number;
  inserted: number;
  skipped: number;
}> {
  return apiFetch('/api/user/chesscom/sync', { method: 'POST' });
}

const PENDING_LOCALE_KEY = 'wizard_chess_pending_locale';

function readStorage(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, value);
  } catch {
    // storage unavailable (private mode, quota): the queue is simply lost
  }
}

/** A locale change that has not reached the server yet, if any. */
export function getPendingLocale(): 'zh' | 'en' | null {
  const value = readStorage(PENDING_LOCALE_KEY);
  return value === 'zh' || value === 'en' ? value : null;
}

/**
 * Queues a locale change.
 *
 * The language switch must work while signed out, but the preference only exists on
 * the server, so the change is parked and pushed once an account is available. Without
 * this the setting silently never reached the backend, and the next report came back in
 * the other language.
 */
export function markLocalePending(locale: 'zh' | 'en'): void {
  writeStorage(PENDING_LOCALE_KEY, locale);
}

/**
 * Pushes a queued locale change. Safe to call whenever an account becomes available;
 * does nothing when the queue is empty or the request fails (it stays queued).
 */
export async function flushPendingLocale(): Promise<boolean> {
  const pending = getPendingLocale();
  if (!pending || !currentState.authenticated) return false;

  try {
    await updateCloudPreferences({ locale: pending });
    writeStorage(PENDING_LOCALE_KEY, null);
    return true;
  } catch {
    return false;
  }
}
export interface CloudUserPreferences {
  timezone: string;
  locale: 'zh' | 'en';
  weeklyReportEnabled: boolean;
  weeklyEmailEnabled: boolean;
  trainingDaysPerWeek: number;
  updatedAt: number | null;
}

export async function fetchCloudPreferences(): Promise<CloudUserPreferences> {
  return apiFetch<CloudUserPreferences>('/api/user/preferences', { method: 'GET' });
}

export async function updateCloudPreferences(
  patch: Partial<
    Pick<
      CloudUserPreferences,
      'timezone' | 'locale' | 'weeklyReportEnabled' | 'weeklyEmailEnabled' | 'trainingDaysPerWeek'
    >
  >
): Promise<CloudUserPreferences> {
  return apiFetch<CloudUserPreferences>('/api/user/preferences', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export interface PushConfig {
  configured: boolean;
  publicKey: string | null;
  subscriptions: number;
}

export async function fetchPushConfig(): Promise<PushConfig> {
  return apiFetch<PushConfig>('/api/user/push', { method: 'GET' });
}

export async function savePushSubscription(input: {
  endpoint: string;
  p256dh: string;
  auth: string;
}): Promise<{ ok: boolean }> {
  return apiFetch('/api/user/push/subscribe', { method: 'POST', body: JSON.stringify(input) });
}

export async function deletePushSubscription(endpoint: string): Promise<{ ok: boolean }> {
  return apiFetch('/api/user/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint }) });
}
export interface WeeklyReportSummaryItem {
  weekStart: number;
  createdAt: number;
  headline: string;
  model: string | null;
  source: string;
}

export async function syncLichessFromServer(): Promise<{
  username: string;
  requests: number;
  fetched: number;
  inserted: number;
  skipped: number;
}> {
  return apiFetch('/api/user/lichess/sync', { method: 'POST' });
}

export interface CloudExternalGame {
  source: 'chesscom' | 'lichess';
  externalId: string;
  endTime: number;
  timeClass: string;
  playerColor: 'white' | 'black';
  result: 'win' | 'loss' | 'draw';
  playerRating: number | null;
  opponentRating: number | null;
  pgn: string;
}

export async function fetchCloudExternalGames(
  limit = 24,
  source?: 'chesscom' | 'lichess'
): Promise<CloudExternalGame[]> {
  const qs = new URLSearchParams({ limit: String(limit) });
  if (source) qs.set('source', source);
  const res = await apiFetch<{ games: CloudExternalGame[] }>(
    `/api/user/external-games?${qs.toString()}`,
    { method: 'GET' }
  );
  return Array.isArray(res.games) ? res.games : [];
}

export async function fetchCloudMistakes(): Promise<{
  cards: MistakeCard[];
  stats: MistakeVaultStats;
}> {
  return apiFetch<{ cards: MistakeCard[]; stats: MistakeVaultStats }>('/api/user/mistakes', {
    method: 'GET',
  });
}

export async function pushMistakesToCloud(
  cards: MistakeCardInput[]
): Promise<{ ok: boolean; saved: number; cards: MistakeCard[]; stats: MistakeVaultStats } | null> {
  if (!isCloudAuthenticated() || cards.length === 0) return null;
  const res = await apiFetch<{
    ok: boolean;
    saved: number;
    cards: MistakeCard[];
    stats: MistakeVaultStats;
  }>('/api/user/mistakes', {
    method: 'POST',
    body: JSON.stringify({ cards: cards.slice(0, 30) }),
  });
  emitState({ lastSyncedAt: Date.now() });
  return res;
}

export async function reviewCloudMistake(
  cardId: string,
  grade: ReviewGrade
): Promise<{ ok: boolean; card: MistakeCard }> {
  const res = await apiFetch<{ ok: boolean; card: MistakeCard }>('/api/user/mistakes/review', {
    method: 'POST',
    body: JSON.stringify({ cardId, grade }),
  });
  emitState({ lastSyncedAt: Date.now() });
  return res;
}

export async function deleteCloudMistake(cardId: string): Promise<void> {
  await apiFetch(`/api/user/mistakes/${encodeURIComponent(cardId)}`, { method: 'DELETE' });
  emitState({ lastSyncedAt: Date.now() });
}

export async function fetchWeeklyReportSummary(): Promise<{
  reports: WeeklyReportSummaryItem[];
  generationEnabled: boolean;
  emailEnabled?: boolean;
}> {
  return apiFetch<{
    reports: WeeklyReportSummaryItem[];
    generationEnabled: boolean;
    emailEnabled?: boolean;
  }>('/api/user/weekly/reports', { method: 'GET' });
}

export async function updateWeeklyPlanItemStatus(
  itemId: string,
  status: 'pending' | 'done' | 'skipped'
): Promise<void> {
  await apiFetch('/api/user/weekly/plan', {
    method: 'PATCH',
    body: JSON.stringify({ itemId, status }),
  });
}

export async function deleteCloudAccount(password: string): Promise<string | null> {
  const prevUserId = currentState.user?.id ?? null;
  await apiFetch<{ ok: boolean; deleted: boolean }>('/api/user/account', {
    method: 'DELETE',
    body: JSON.stringify({ password }),
  });
  inMemoryToken = null;
  clearUserScopedCache(prevUserId);
  emitState({
    authenticated: false,
    user: null,
    lastSyncedAt: null,
  });
  return prevUserId;
}


