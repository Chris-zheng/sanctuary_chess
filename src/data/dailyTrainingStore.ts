// Local account-scoped persistence for Personalized Daily Training (3-5 daily tasks)
import { getActiveUserId } from './cloudAccount';
import { getLocalDateKey } from '../../shared/dailyTraining';

export interface DailyDayProgress {
  completedIds: string[];
  hintsUsedIds: string[];
  updatedAt: number;
}

export interface DailyTrainingStorageState {
  targetCount: 3 | 4 | 5;
  byDate: Record<string, DailyDayProgress>;
}

const GUEST_DAILY_KEY = 'wizard_chess_guest_daily_training_v1';
const MAX_STORED_DAYS = 35;

function getStorageKey(userId: string | null = getActiveUserId()): string {
  return userId ? `wizard_chess_u_${userId}_daily_training_v1` : GUEST_DAILY_KEY;
}

function emptyState(): DailyTrainingStorageState {
  return { targetCount: 4, byDate: {} };
}

function pruneOldDays(byDate: Record<string, DailyDayProgress>): Record<string, DailyDayProgress> {
  const keys = Object.keys(byDate).sort();
  if (keys.length <= MAX_STORED_DAYS) return byDate;
  const keep = keys.slice(keys.length - MAX_STORED_DAYS);
  const next: Record<string, DailyDayProgress> = {};
  for (const k of keep) {
    next[k] = byDate[k];
  }
  return next;
}

export function loadDailyTrainingState(): DailyTrainingStorageState {
  const uid = getActiveUserId();
  try {
    const raw = localStorage.getItem(getStorageKey(uid));
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return emptyState();
    const targetCount: 3 | 4 | 5 =
      parsed.targetCount === 3 || parsed.targetCount === 5 ? parsed.targetCount : 4;
    const byDate: Record<string, DailyDayProgress> = {};
    if (parsed.byDate && typeof parsed.byDate === 'object') {
      for (const [k, v] of Object.entries(parsed.byDate)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !v || typeof v !== 'object') continue;
        const entry = v as Partial<DailyDayProgress>;
        byDate[k] = {
          completedIds: Array.isArray(entry.completedIds)
            ? Array.from(new Set(entry.completedIds.filter((x): x is string => typeof x === 'string')))
            : [],
          hintsUsedIds: Array.isArray(entry.hintsUsedIds)
            ? Array.from(new Set(entry.hintsUsedIds.filter((x): x is string => typeof x === 'string')))
            : [],
          updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : Date.now(),
        };
      }
    }
    return { targetCount, byDate: pruneOldDays(byDate) };
  } catch {
    return emptyState();
  }
}

export function saveDailyTrainingState(state: DailyTrainingStorageState): DailyTrainingStorageState {
  const uid = getActiveUserId();
  const clean: DailyTrainingStorageState = {
    targetCount: state.targetCount === 3 || state.targetCount === 5 ? state.targetCount : 4,
    byDate: pruneOldDays(state.byDate || {}),
  };
  try {
    localStorage.setItem(getStorageKey(uid), JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
  return clean;
}

export function setDailyTargetCount(targetCount: 3 | 4 | 5): DailyTrainingStorageState {
  const cur = loadDailyTrainingState();
  return saveDailyTrainingState({ ...cur, targetCount });
}

export function markDailyTaskCompleted(
  taskId: string,
  opts: { dateKey?: string; usedHint?: boolean } = {}
): DailyTrainingStorageState {
  const dateKey = opts.dateKey || getLocalDateKey();
  const cur = loadDailyTrainingState();
  const day = cur.byDate[dateKey] || { completedIds: [], hintsUsedIds: [], updatedAt: Date.now() };
  const completedIds = day.completedIds.includes(taskId)
    ? day.completedIds
    : [...day.completedIds, taskId];
  const hintsUsedIds =
    opts.usedHint && !day.hintsUsedIds.includes(taskId)
      ? [...day.hintsUsedIds, taskId]
      : day.hintsUsedIds;
  return saveDailyTrainingState({
    ...cur,
    byDate: {
      ...cur.byDate,
      [dateKey]: {
        completedIds,
        hintsUsedIds,
        updatedAt: Date.now(),
      },
    },
  });
}

export function getRecentSolvedTaskIds(
  state: DailyTrainingStorageState,
  excludeDateKey: string
): string[] {
  const ids = new Set<string>();
  for (const [k, v] of Object.entries(state.byDate)) {
    if (k === excludeDateKey) continue;
    for (const id of v.completedIds) {
      ids.add(id);
    }
  }
  return Array.from(ids);
}

export function getAllSolvedTaskIds(state: DailyTrainingStorageState): string[] {
  const ids = new Set<string>();
  for (const v of Object.values(state.byDate)) {
    for (const id of v.completedIds) {
      ids.add(id);
    }
  }
  return Array.from(ids);
}

export function computeDailyStreak(
  state: DailyTrainingStorageState,
  todayKey: string = getLocalDateKey()
): { streakDays: number; totalSolved: number } {
  let totalSolved = 0;
  for (const day of Object.values(state.byDate)) {
    totalSolved += day.completedIds.length;
  }

  // Count consecutive days up to today (or yesterday if today not started yet)
  const parseKey = (k: string) => {
    const [y, m, d] = k.split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  };
  const fmtKey = (dt: Date) => getLocalDateKey(dt);

  const cursor = parseKey(todayKey);
  if (!(state.byDate[todayKey]?.completedIds.length > 0)) {
    cursor.setDate(cursor.getDate() - 1);
  }

  let streakDays = 0;
  for (let i = 0; i < MAX_STORED_DAYS; i++) {
    const k = fmtKey(cursor);
    if ((state.byDate[k]?.completedIds.length || 0) > 0) {
      streakDays++;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }

  return { streakDays, totalSolved };
}
