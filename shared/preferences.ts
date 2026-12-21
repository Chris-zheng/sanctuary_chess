// User preferences: validation and normalisation shared by the Express server and the
// Cloudflare Worker.
//
// Both runtimes previously carried their own copy of this logic (~110 lines each),
// which is only kept in step by hand. The SQL and the rules live here; the runtimes
// keep nothing but the route that calls them.
//
// Every rule below matches what shipped before, including the exact error codes the
// client already maps to messages.

export type PreferenceLocale = 'zh' | 'en';

/** A row as it comes out of `SELECT * FROM user_preferences` (or nothing). */
export interface PreferenceRow {
  timezone?: string | null;
  locale?: string | null;
  weekly_report_enabled?: number | string | null;
  weekly_email_enabled?: number | string | null;
  training_days_per_week?: number | string | null;
}

export interface UserPreferences {
  timezone: string;
  locale: PreferenceLocale;
  weeklyReportEnabled: boolean;
  weeklyEmailEnabled: boolean;
  trainingDaysPerWeek: number;
}

export const DEFAULT_TIMEZONE = 'Asia/Shanghai';
export const DEFAULT_TRAINING_DAYS = 3;
export const MIN_TRAINING_DAYS = 1;
export const MAX_TRAINING_DAYS = 7;

export const PREFERENCE_ERRORS = {
  timezone: 'INVALID_TIMEZONE',
  locale: 'INVALID_LOCALE',
  weeklyFlag: 'INVALID_WEEKLY_FLAG',
  weeklyEmailFlag: 'INVALID_WEEKLY_EMAIL_FLAG',
  trainingDays: 'INVALID_TRAINING_DAYS',
} as const;

export type PreferenceError = (typeof PREFERENCE_ERRORS)[keyof typeof PREFERENCE_ERRORS];

/**
 * A timezone is valid when the platform can format a date with it.
 *
 * Constructing the formatter is the only reliable test: the IANA database is
 * platform-dependent, so a hardcoded list would drift, and a syntax check would accept
 * names that do not exist.
 */
export function isValidIanaTimezone(timezone: string): boolean {
  if (!timezone || timezone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function clampTrainingDays(value: unknown): number {
  const days = Math.trunc(Number(value)) || DEFAULT_TRAINING_DAYS;
  return Math.max(MIN_TRAINING_DAYS, Math.min(MAX_TRAINING_DAYS, days));
}

/** Row (possibly missing or partial) to the shape the API returns. */
export function normalizePreferences(row?: PreferenceRow | null): UserPreferences {
  return {
    timezone:
      typeof row?.timezone === 'string' && row.timezone ? row.timezone : DEFAULT_TIMEZONE,
    locale: row?.locale === 'en' ? 'en' : 'zh',
    weeklyReportEnabled:
      row?.weekly_report_enabled === undefined || row?.weekly_report_enabled === null
        ? true
        : Number(row.weekly_report_enabled) !== 0,
    weeklyEmailEnabled:
      row?.weekly_email_enabled === undefined || row?.weekly_email_enabled === null
        ? true
        : Number(row.weekly_email_enabled) !== 0,
    trainingDaysPerWeek:
      row?.training_days_per_week === undefined || row?.training_days_per_week === null
        ? DEFAULT_TRAINING_DAYS
        : clampTrainingDays(row.training_days_per_week),
  };
}

export type PreferencePatchResult =
  | { ok: true; value: UserPreferences }
  | { ok: false; error: PreferenceError };

/**
 * Applies a PATCH body on top of the stored row.
 *
 * Only the keys present in the body are touched, so a client can send one field
 * without resetting the rest. Unknown keys are ignored.
 */
export function applyPreferencePatch(
  body: unknown,
  existing?: PreferenceRow | null,
): PreferencePatchResult {
  const current = normalizePreferences(existing);
  const patch = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;

  if (patch.timezone !== undefined) {
    const timezone = String(patch.timezone ?? '').trim();
    if (!isValidIanaTimezone(timezone)) {
      return { ok: false, error: PREFERENCE_ERRORS.timezone };
    }
    current.timezone = timezone;
  }

  if (patch.locale !== undefined) {
    const locale = String(patch.locale ?? '').trim().toLowerCase();
    if (locale !== 'zh' && locale !== 'en') {
      return { ok: false, error: PREFERENCE_ERRORS.locale };
    }
    current.locale = locale;
  }

  if (patch.weeklyReportEnabled !== undefined) {
    if (typeof patch.weeklyReportEnabled !== 'boolean') {
      return { ok: false, error: PREFERENCE_ERRORS.weeklyFlag };
    }
    current.weeklyReportEnabled = patch.weeklyReportEnabled;
  }

  if (patch.weeklyEmailEnabled !== undefined) {
    if (typeof patch.weeklyEmailEnabled !== 'boolean') {
      return { ok: false, error: PREFERENCE_ERRORS.weeklyEmailFlag };
    }
    current.weeklyEmailEnabled = patch.weeklyEmailEnabled;
  }

  if (patch.trainingDaysPerWeek !== undefined) {
    const days = Number(patch.trainingDaysPerWeek);
    if (!Number.isInteger(days) || days < MIN_TRAINING_DAYS || days > MAX_TRAINING_DAYS) {
      return { ok: false, error: PREFERENCE_ERRORS.trainingDays };
    }
    current.trainingDaysPerWeek = days;
  }

  return { ok: true, value: current };
}

export const UPSERT_PREFERENCES_SQL = `INSERT INTO user_preferences
  (user_id, timezone, locale, weekly_report_enabled, weekly_email_enabled, training_days_per_week, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(user_id) DO UPDATE SET
    timezone = excluded.timezone,
    locale = excluded.locale,
    weekly_report_enabled = excluded.weekly_report_enabled,
    weekly_email_enabled = excluded.weekly_email_enabled,
    training_days_per_week = excluded.training_days_per_week,
    updated_at = excluded.updated_at`;

export function preferenceParams(
  userId: string,
  prefs: UserPreferences,
  updatedAt: number,
): (string | number)[] {
  return [
    userId,
    prefs.timezone,
    prefs.locale,
    prefs.weeklyReportEnabled ? 1 : 0,
    prefs.weeklyEmailEnabled ? 1 : 0,
    prefs.trainingDaysPerWeek,
    updatedAt,
  ];
}
