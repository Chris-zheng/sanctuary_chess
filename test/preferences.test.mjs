// Preferences are validated by a single implementation shared by both runtimes.
// These tests pin the rules the client's error messages already depend on.
import assert from 'node:assert/strict';
import test from 'node:test';

const {
  applyPreferencePatch,
  clampTrainingDays,
  isValidIanaTimezone,
  normalizePreferences,
  preferenceParams,
  UPSERT_PREFERENCES_SQL,
} = await import('../shared/preferences.ts');

test('defaults apply when there is no row', () => {
  assert.deepEqual(normalizePreferences(null), {
    timezone: 'Asia/Shanghai',
    locale: 'zh',
    weeklyReportEnabled: true,
    weeklyEmailEnabled: true,
    trainingDaysPerWeek: 3,
  });
});

test('a stored row is normalised, including values written by older code', () => {
  const prefs = normalizePreferences({
    timezone: 'Europe/Berlin',
    locale: 'en',
    weekly_report_enabled: 0,
    weekly_email_enabled: 0,
    training_days_per_week: 99,
  });

  assert.equal(prefs.timezone, 'Europe/Berlin');
  assert.equal(prefs.locale, 'en');
  assert.equal(prefs.weeklyReportEnabled, false, '0 means disabled');
  assert.equal(prefs.weeklyEmailEnabled, false, '0 means email digest disabled');
  assert.equal(prefs.trainingDaysPerWeek, 7, 'out-of-range value is clamped, not trusted');
});

test('timezones are validated by asking the platform, not by pattern', () => {
  assert.equal(isValidIanaTimezone('Asia/Shanghai'), true);
  assert.equal(isValidIanaTimezone('America/Argentina/Buenos_Aires'), true);
  assert.equal(isValidIanaTimezone('Mars/Olympus'), false);
  assert.equal(isValidIanaTimezone(''), false);
  assert.equal(isValidIanaTimezone('x'.repeat(80)), false, 'length guard');
});

test('a patch touches only the keys it carries', () => {
  const existing = {
    timezone: 'UTC',
    locale: 'en',
    weekly_report_enabled: 0,
    weekly_email_enabled: 1,
    training_days_per_week: 5,
  };

  const result = applyPreferencePatch({ trainingDaysPerWeek: 2, weeklyEmailEnabled: false }, existing);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, {
    timezone: 'UTC',
    locale: 'en',
    weeklyReportEnabled: false,
    weeklyEmailEnabled: false,
    trainingDaysPerWeek: 2,
  });
});

test('invalid values are rejected with the codes the client maps', () => {
  const cases = [
    [{ timezone: 'Mars/Olympus' }, 'INVALID_TIMEZONE'],
    [{ locale: 'de' }, 'INVALID_LOCALE'],
    [{ weeklyReportEnabled: 'yes' }, 'INVALID_WEEKLY_FLAG'],
    [{ weeklyEmailEnabled: 'no' }, 'INVALID_WEEKLY_EMAIL_FLAG'],
    [{ trainingDaysPerWeek: 0 }, 'INVALID_TRAINING_DAYS'],
    [{ trainingDaysPerWeek: 8 }, 'INVALID_TRAINING_DAYS'],
    [{ trainingDaysPerWeek: 2.5 }, 'INVALID_TRAINING_DAYS'],
  ];

  for (const [body, error] of cases) {
    const result = applyPreferencePatch(body, null);
    assert.equal(result.ok, false, `${JSON.stringify(body)} should be rejected`);
    assert.equal(result.error, error);
  }
});

test('locale input is trimmed and case-folded like before', () => {
  const result = applyPreferencePatch({ locale: '  EN ' }, null);
  assert.equal(result.ok, true);
  assert.equal(result.value.locale, 'en');
});

test('the upsert binds one parameter per placeholder', () => {
  const prefs = normalizePreferences({ training_days_per_week: 4 });
  const params = preferenceParams('user-1', prefs, 123);

  assert.equal(params.length, (UPSERT_PREFERENCES_SQL.match(/\?/g) ?? []).length);
  assert.deepEqual(params, ['user-1', 'Asia/Shanghai', 'zh', 1, 1, 4, 123]);
});

test('clamping keeps the stored value inside the supported range', () => {
  // 0 counts as "unset" rather than as a value to clamp, which is what the original
  // `Number(x) || 3` did; keeping it avoids rewriting stored rows on upgrade.
  assert.equal(clampTrainingDays(0), 3);
  assert.equal(clampTrainingDays(-3), 1);
  assert.equal(clampTrainingDays(9), 7);
  assert.equal(clampTrainingDays('4'), 4);
  assert.equal(clampTrainingDays(undefined), 3);
  assert.equal(clampTrainingDays('nonsense'), 3);
});
