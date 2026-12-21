import React, { useEffect, useMemo, useState } from 'react';
import {
  type CloudAccountState,
  deleteCloudAccount,
  fetchCloudPreferences,
  loginCloudAccount,
  logoutCloudAccount,
  registerCloudAccount,
  requestPasswordReset,
  updateCloudExternalAccounts,
  updateCloudPreferences,
} from '../data/cloudAccount';
import { type Locale, UI_TEXT } from '../i18n/locale';
import { disablePush, enablePush, getPushState, type PushState } from '../pwa/push';

const COMMON_TIMEZONES = [
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Taipei',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Asia/Singapore',
  'America/Los_Angeles',
  'America/New_York',
  'America/Chicago',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'Australia/Sydney',
  'UTC',
];

function getBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
  } catch {
    return 'Asia/Shanghai';
  }
}

interface AuthAccountModalProps {
  open: boolean;
  locale: Locale;
  account: CloudAccountState;
  matchCount: number;
  badgeCount: number;
  hasCoachPlan: boolean;
  onClose: () => void;
  onAuthSuccess: (mode: 'login' | 'register') => Promise<void>;
  onManualSync: () => Promise<void>;
  onProfileUpdated?: (updated: {
    chessComUsername: string;
    lichessUsername: string;
    coachReportCleared: boolean;
    changedField: 'chesscom' | 'lichess';
  }) => void;
  onLoggedOut: (prevUserId: string | null) => void;
}

function formatAuthError(code: string, locale: Locale): string {
  const isEn = locale === 'en';
  switch (code) {
    case 'INVALID_USERNAME':
      return isEn
        ? 'Username must be 3–24 letters, numbers, _ or -.'
        : '用户名需为 3–24 位字母、数字、下划线或连字符。';
    case 'INVALID_EMAIL':
      return isEn ? 'Please enter a valid email address.' : '请输入有效的电子邮箱地址。';
    case 'WEAK_PASSWORD':
      return isEn ? 'Password must be at least 8 characters.' : '密码长度至少为 8 位字符。';
    case 'ACCOUNT_EXISTS':
      return isEn
        ? 'An account with this username or email already exists.'
        : '该用户名或邮箱已被注册，请直接登录或更换。';
    case 'INVALID_CREDENTIALS':
      return isEn ? 'Incorrect username/email or password.' : '用户名/邮箱或密码不正确。';
    case 'INVALID_CHESSCOM_USERNAME':
      return isEn
        ? 'Chess.com username must be 3–25 letters, numbers, _ or -.'
        : 'Chess.com 用户名需为 3–25 位字母、数字、下划线或连字符。';
    case 'INVALID_LICHESS_USERNAME':
      return isEn
        ? 'Lichess username must be 2–20 letters, numbers, _ or -.'
        : 'Lichess 用户名需为 2–20 位字母、数字、下划线或连字符。';
    case 'INVALID_TIMEZONE':
      return isEn ? 'Please select a valid timezone.' : '请选择有效的时区。';
    case 'PASSWORD_REQUIRED':
      return isEn ? 'Please enter your current password to confirm.' : '请输入当前账号密码以确认操作。';
    case 'INVALID_PASSWORD':
      return isEn ? 'Password does not match your account.' : '登录密码不正确，未执行注销。';
    default:
      return isEn
        ? `Request failed (${code}). Please try again.`
        : `请求失败（${code}），请稍后重试。`;
  }
}

export const AuthAccountModal: React.FC<AuthAccountModalProps> = ({
  open,
  locale,
  account,
  matchCount,
  badgeCount,
  hasCoachPlan,
  onClose,
  onAuthSuccess,
  onManualSync,
  onProfileUpdated,
  onLoggedOut,
}) => {
  const isEn = locale === 'en';
  const t = UI_TEXT[locale];

  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>('login');
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [chessComId, setChessComId] = useState('');
  const [lichessId, setLichessId] = useState('');
  const [profileChessCom, setProfileChessCom] = useState('');
  const [profileLichess, setProfileLichess] = useState('');
  const [prefTimezone, setPrefTimezone] = useState<string>(() => getBrowserTimezone());
  const [prefLocale, setPrefLocale] = useState<'zh' | 'en'>(locale);
  const [prefWeeklyEnabled, setPrefWeeklyEnabled] = useState<boolean>(true);
  const [prefWeeklyEmail, setPrefWeeklyEmail] = useState<boolean>(true);
  const [prefTrainingDays, setPrefTrainingDays] = useState<number>(3);
  const [prefsLoaded, setPrefsLoaded] = useState<boolean>(false);
  const [pushState, setPushState] = useState<PushState>('default');
  const [pushBusy, setPushBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');

  const timezoneOptions = useMemo(() => {
    const set = new Set<string>(COMMON_TIMEZONES);
    const browserTz = getBrowserTimezone();
    if (browserTz) set.add(browserTz);
    if (prefTimezone) set.add(prefTimezone);
    return Array.from(set);
  }, [prefTimezone]);

  useEffect(() => {
    if (open) {
      setErrorMsg(null);
      setInfoMsg(null);
      setConfirmDeleteOpen(false);
      setDeletePassword('');
      setProfileChessCom(account.user?.chessComUsername || '');
      setProfileLichess(account.user?.lichessUsername || '');
    }
  }, [open, account.user?.chessComUsername, account.user?.lichessUsername]);

  useEffect(() => {
    if (!open || !account.authenticated || !account.user) {
      setPrefsLoaded(false);
      return;
    }
    let cancelled = false;
    fetchCloudPreferences()
      .then((prefs) => {
        if (cancelled) return;
        setPrefTimezone(prefs.timezone || getBrowserTimezone());
        setPrefLocale(prefs.locale === 'en' ? 'en' : 'zh');
        setPrefWeeklyEnabled(prefs.weeklyReportEnabled);
        setPrefWeeklyEmail(prefs.weeklyEmailEnabled !== false);
        setPrefTrainingDays(prefs.trainingDaysPerWeek || 3);
        setPrefsLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setPrefsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, account.authenticated, account.user?.id]);

  // Ask the browser once the account is known: the row is meaningless when signed out.
  useEffect(() => {
    if (!account.authenticated) return;
    let cancelled = false;
    void getPushState()
      .then((state) => {
        if (!cancelled) setPushState(state);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [account.authenticated]);


  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      if (mode === 'register') {
        await registerCloudAccount({
          username,
          email,
          password,
          chessComUsername: chessComId.trim() || undefined,
          lichessUsername: lichessId.trim() || undefined,
        });
        await onAuthSuccess('register');
        setPassword('');
        setInfoMsg(t.authRegisterDone);
      } else {
        await loginCloudAccount({ identifier, password });
        await onAuthSuccess('login');
        setPassword('');
        setInfoMsg(t.authLoginDone);
      }
    } catch (err: any) {
      const code = typeof err?.message === 'string' ? err.message : 'ERROR';
      setErrorMsg(formatAuthError(code, locale));
    } finally {
      setBusy(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      await requestPasswordReset(email.trim());
      // Deliberately generic: the server never reveals whether the address exists.
      setInfoMsg(t.authForgotSent);
    } catch (err: any) {
      const code = typeof err?.message === 'string' ? err.message : 'ERROR';
      setErrorMsg(formatAuthError(code, locale));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveChessCom = async () => {
    if (busy) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      const updated = await updateCloudExternalAccounts({
        chessComUsername: profileChessCom.trim(),
      });
      setProfileChessCom(updated.chessComUsername);
      onProfileUpdated?.({
        chessComUsername: updated.chessComUsername,
        lichessUsername: updated.lichessUsername,
        coachReportCleared: updated.coachReportCleared,
        changedField: 'chesscom',
      });
      setInfoMsg(t.authProfileSaved);
    } catch (err: any) {
      const code = typeof err?.message === 'string' ? err.message : 'ERROR';
      setErrorMsg(formatAuthError(code, locale));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLichess = async () => {
    if (busy) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      const updated = await updateCloudExternalAccounts({
        lichessUsername: profileLichess.trim(),
      });
      setProfileLichess(updated.lichessUsername);
      onProfileUpdated?.({
        chessComUsername: updated.chessComUsername,
        lichessUsername: updated.lichessUsername,
        coachReportCleared: updated.coachReportCleared,
        changedField: 'lichess',
      });
      setInfoMsg(t.authLichessSaved);
    } catch (err: any) {
      const code = typeof err?.message === 'string' ? err.message : 'ERROR';
      setErrorMsg(formatAuthError(code, locale));
    } finally {
      setBusy(false);
    }
  };

  const handleSavePreferences = async () => {
    if (busy) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      const saved = await updateCloudPreferences({
        timezone: prefTimezone,
        locale: prefLocale,
        weeklyReportEnabled: prefWeeklyEnabled,
        weeklyEmailEnabled: prefWeeklyEmail,
        trainingDaysPerWeek: prefTrainingDays,
      });
      setPrefTimezone(saved.timezone);
      setPrefLocale(saved.locale);
      setPrefWeeklyEnabled(saved.weeklyReportEnabled);
      setPrefWeeklyEmail(saved.weeklyEmailEnabled !== false);
      setPrefTrainingDays(saved.trainingDaysPerWeek);
      setInfoMsg(t.prefsSavedMsg);
    } catch (err: any) {
      const code = typeof err?.message === 'string' ? err.message : 'ERROR';
      setErrorMsg(formatAuthError(code, locale));
    } finally {
      setBusy(false);
    }
  };

  const handleSyncClick = async () => {
    if (busy) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      await onManualSync();
      setInfoMsg(t.authSyncDone);
    } catch (err: any) {
      const code = typeof err?.message === 'string' ? err.message : 'ERROR';
      setErrorMsg(formatAuthError(code, locale));
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const prevUserId = await logoutCloudAccount();
      setPassword('');
      setProfileChessCom('');
      setProfileLichess('');
      setChessComId('');
      setLichessId('');
      onLoggedOut(prevUserId);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (busy) return;
    if (!deletePassword.trim()) {
      setErrorMsg(formatAuthError('PASSWORD_REQUIRED', locale));
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const prevUserId = await deleteCloudAccount(deletePassword);
      setDeletePassword('');
      setConfirmDeleteOpen(false);
      setPassword('');
      setProfileChessCom('');
      setProfileLichess('');
      onLoggedOut(prevUserId);
      onClose();
    } catch (err: any) {
      const code = typeof err?.message === 'string' ? err.message : 'DELETE_FAILED';
      setErrorMsg(formatAuthError(code, locale));
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePush = async () => {
    setPushBusy(true);
    try {
      setPushState(pushState === 'subscribed' ? await disablePush() : await enablePush());
    } catch {
      setErrorMsg(t.pushFailed);
    } finally {
      setPushBusy(false);
    }
  };

  const pushHint =
    pushState === 'subscribed'
      ? t.pushGranted
      : pushState === 'denied'
        ? t.pushDenied
        : pushState === 'unsupported'
          ? t.pushUnsupported
          : pushState === 'unconfigured'
            ? t.pushUnconfigured
            : '';
  const dbProviderLabel =
    account.provider === 'cloudflare_d1' ? t.authDbCloudflare : t.authDbLocalD1;

  return (
    <div className="modal-backdrop open" onClick={onClose}>
      <div
        className="auth-modal"
        role="dialog"
        aria-label={t.authModalTitle}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="auth-modal-head">
          <div>
            <h2 className="auth-modal-title">{t.authModalTitle}</h2>
            <p className="auth-modal-sub">{dbProviderLabel}</p>
          </div>
          <button
            type="button"
            className="sanctum-close-btn"
            onClick={onClose}
            aria-label={t.close}
          >
            ✕
          </button>
        </div>

        <div className="auth-modal-body">
          {account.authenticated && account.user ? (
            <div className="auth-profile-view">
              <div className="auth-user-card">
                <div className="auth-avatar" aria-hidden="true">
                  {account.user.username.slice(0, 1).toUpperCase()}
                </div>
                <div className="auth-user-meta">
                  <div className="auth-user-name">{account.user.username}</div>
                  <div className="auth-user-email">{account.user.email}</div>
                </div>
                <a href="/report" className="hud-btn primary auth-report-link">
                  {t.authOpenReportBtn}
                </a>
              </div>

              <div className="auth-stats-grid">
                <div className="auth-stat-box">
                  <span>{t.authStatMatches}</span>
                  <strong>{matchCount}</strong>
                </div>
                <div className="auth-stat-box">
                  <span>{t.authStatBadges}</span>
                  <strong>{badgeCount}</strong>
                </div>
                <div className="auth-stat-box">
                  <span>{t.authStatPlan}</span>
                  <strong>{hasCoachPlan ? (isEn ? 'Synced' : '已同步') : '—'}</strong>
                </div>
              </div>

              <div className="auth-field-group">
                <label className="auth-label" htmlFor="profile-chesscom-input">
                  {t.authChessComLabel}
                </label>
                <div className="auth-inline-row">
                  <input
                    id="profile-chesscom-input"
                    type="text"
                    className="chesscom-input"
                    value={profileChessCom}
                    onChange={(e) => setProfileChessCom(e.target.value)}
                    placeholder={t.authChessComPlaceholder}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="hud-btn"
                    onClick={handleSaveChessCom}
                    disabled={busy}
                  >
                    {t.authSaveBtn}
                  </button>
                </div>
              </div>

              <div className="auth-field-group">
                <label className="auth-label" htmlFor="profile-lichess-input">
                  {t.authLichessLabel}
                </label>
                <div className="auth-inline-row">
                  <input
                    id="profile-lichess-input"
                    type="text"
                    className="chesscom-input"
                    value={profileLichess}
                    onChange={(e) => setProfileLichess(e.target.value)}
                    placeholder={t.authLichessPlaceholder}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="hud-btn"
                    onClick={handleSaveLichess}
                    disabled={busy}
                  >
                    {t.authSaveBtn}
                  </button>
                </div>
              </div>

              <div className="auth-prefs-section">
                <div className="auth-prefs-head">
                  <span className="auth-label">{t.prefsSectionTitle}</span>
                  <button
                    type="button"
                    className={`sanctum-switch ${prefWeeklyEnabled ? 'on' : ''}`}
                    onClick={() => setPrefWeeklyEnabled((prev) => !prev)}
                    aria-pressed={prefWeeklyEnabled}
                    disabled={busy || !prefsLoaded}
                  >
                    {prefWeeklyEnabled ? t.stateOn : t.stateOff}
                  </button>
                </div>

                <div className="auth-prefs-head" style={{ marginTop: 8 }}>
                  <div>
                    <span className="auth-sub-label" style={{ display: 'block' }}>
                      {t.prefsEmailDigest}
                    </span>
                    <span className="auth-footnote" style={{ margin: 0, textAlign: 'left' }}>
                      {t.prefsEmailDigestHint}
                    </span>
                  </div>
                  <button
                    type="button"
                    id="btn-pref-weekly-email"
                    className={`sanctum-switch ${prefWeeklyEmail ? 'on' : ''}`}
                    onClick={() => setPrefWeeklyEmail((prev) => !prev)}
                    aria-pressed={prefWeeklyEmail}
                    disabled={busy || !prefsLoaded || !prefWeeklyEnabled}
                  >
                    {prefWeeklyEmail && prefWeeklyEnabled ? t.stateOn : t.stateOff}
                  </button>
                </div>

                <div className="auth-prefs-grid">
                  <label className="auth-field-group">
                    <span className="auth-sub-label">{t.prefsTimezone}</span>
                    <select
                      className="sanctum-select"
                      value={prefTimezone}
                      onChange={(e) => setPrefTimezone(e.target.value)}
                      disabled={busy || !prefsLoaded}
                    >
                      {timezoneOptions.map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="auth-field-group">
                    <span className="auth-sub-label">{t.prefsLocale}</span>
                    <select
                      className="sanctum-select"
                      value={prefLocale}
                      onChange={(e) => setPrefLocale(e.target.value === 'en' ? 'en' : 'zh')}
                      disabled={busy || !prefsLoaded}
                    >
                      <option value="zh">中文</option>
                      <option value="en">English</option>
                    </select>
                  </label>

                  <label className="auth-field-group">
                    <span className="auth-sub-label">{t.prefsTrainingDays}</span>
                    <select
                      className="sanctum-select"
                      value={prefTrainingDays}
                      onChange={(e) => setPrefTrainingDays(Number(e.target.value))}
                      disabled={busy || !prefsLoaded}
                    >
                      {[2, 3, 4, 5, 6, 7].map((d) => (
                        <option key={d} value={d}>
                          {t.prefsDaysUnit(d)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="auth-prefs-actions">
                  <button
                    type="button"
                    className="hud-btn"
                    onClick={handleSavePreferences}
                    disabled={busy || !prefsLoaded}
                  >
                    {t.prefsSaveBtn}
                  </button>
                </div>

                <div className="auth-field-group">
                  <span className="auth-sub-label">{t.pushSectionTitle}</span>
                  <div className="auth-inline-row">
                    <span className="auth-prefs-hint">
                      {pushHint || (pushState === 'subscribed' ? t.pushGranted : '')}
                    </span>
                    <button
                      type="button"
                      className="hud-btn"
                      onClick={handleTogglePush}
                      disabled={
                        pushBusy ||
                        pushState === 'unsupported' ||
                        pushState === 'unconfigured' ||
                        pushState === 'denied'
                      }
                    >
                      {pushState === 'subscribed' ? t.pushDisable : t.pushEnable}
                    </button>
                  </div>
                </div>
              </div>

              <div className="auth-data-section">
                <span className="auth-label">{t.authDataSectionTitle}</span>
                <div className="auth-data-actions">
                  <a href="/api/user/export" download className="hud-btn">
                    {t.authExportDataBtn}
                  </a>
                  <button
                    type="button"
                    className="hud-btn danger"
                    onClick={() => {
                      setConfirmDeleteOpen((prev) => !prev);
                      setDeletePassword('');
                      setErrorMsg(null);
                    }}
                    disabled={busy}
                  >
                    {t.authDeleteBtn}
                  </button>
                </div>

                {confirmDeleteOpen && (
                  <div className="auth-delete-panel">
                    <p className="auth-delete-warn">{t.authDeleteWarn}</p>
                    <div className="auth-inline-row">
                      <input
                        type="password"
                        className="chesscom-input"
                        value={deletePassword}
                        onChange={(e) => setDeletePassword(e.target.value)}
                        placeholder={t.authDeletePasswordPlaceholder}
                        autoComplete="current-password"
                      />
                      <button
                        type="button"
                        className="hud-btn danger"
                        onClick={handleDeleteAccount}
                        disabled={busy || !deletePassword.trim()}
                      >
                        {busy ? t.authWorking : t.authDeleteConfirmBtn}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {errorMsg && <div className="chesscom-error">{errorMsg}</div>}
              {infoMsg && <div className="auth-info-box">{infoMsg}</div>}

              <div className="auth-footer-actions">
                <button
                  type="button"
                  className="hud-btn primary"
                  onClick={handleSyncClick}
                  disabled={busy}
                >
                  {t.authSyncNowBtn}
                </button>
                <button
                  type="button"
                  className="hud-btn danger"
                  onClick={handleLogout}
                  disabled={busy}
                >
                  {t.authLogoutBtn}
                </button>
              </div>
            </div>
          ) : (
            <form className="auth-form" onSubmit={mode === 'forgot' ? handleForgot : handleSubmit}>
              <div className="auth-mode-tabs">
                <button
                  type="button"
                  className={`history-tab-btn ${mode === 'login' ? 'active' : ''}`}
                  onClick={() => {
                    setMode('login');
                    setErrorMsg(null);
                  }}
                >
                  {t.authTabLogin}
                </button>
                <button
                  type="button"
                  className={`history-tab-btn ${mode === 'register' ? 'active' : ''}`}
                  onClick={() => {
                    setMode('register');
                    setErrorMsg(null);
                  }}
                >
                  {t.authTabRegister}
                </button>
              </div>

              {mode === 'forgot' ? (
                <>
                  <p className="auth-footnote" style={{ marginBottom: 4 }}>
                    {t.authForgotHint}
                  </p>
                  <div className="auth-field-group">
                    <label className="auth-label" htmlFor="auth-forgot-email">
                      {t.authEmailLabel}
                    </label>
                    <input
                      id="auth-forgot-email"
                      type="email"
                      className="chesscom-input"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="player@example.com"
                      required
                      autoComplete="email"
                    />
                  </div>
                </>
              ) : mode === 'register' ? (
                <>
                  <div className="auth-field-group">
                    <label className="auth-label" htmlFor="auth-username">
                      {t.authUsernameLabel}
                    </label>
                    <input
                      id="auth-username"
                      type="text"
                      className="chesscom-input"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={t.authUsernamePlaceholder}
                      required
                      minLength={3}
                      maxLength={24}
                      autoComplete="username"
                    />
                  </div>
                  <div className="auth-field-group">
                    <label className="auth-label" htmlFor="auth-email">
                      {t.authEmailLabel}
                    </label>
                    <input
                      id="auth-email"
                      type="email"
                      className="chesscom-input"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="player@example.com"
                      required
                      autoComplete="email"
                    />
                  </div>
                  <div className="auth-field-group">
                    <label className="auth-label" htmlFor="auth-password">
                      {t.authPasswordLabel}
                    </label>
                    <input
                      id="auth-password"
                      type="password"
                      className="chesscom-input"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t.authPasswordPlaceholder}
                      required
                      minLength={8}
                      maxLength={128}
                      autoComplete="new-password"
                    />
                  </div>
                  <div className="auth-field-group">
                    <label className="auth-label" htmlFor="auth-chesscom">
                      {t.authChessComOptional}
                    </label>
                    <input
                      id="auth-chesscom"
                      type="text"
                      className="chesscom-input"
                      value={chessComId}
                      onChange={(e) => setChessComId(e.target.value)}
                      placeholder={t.authChessComPlaceholder}
                      autoComplete="off"
                    />
                  </div>
                  <div className="auth-field-group">
                    <label className="auth-label" htmlFor="auth-lichess">
                      {t.authLichessOptional}
                    </label>
                    <input
                      id="auth-lichess"
                      type="text"
                      className="chesscom-input"
                      value={lichessId}
                      onChange={(e) => setLichessId(e.target.value)}
                      placeholder={t.authLichessPlaceholder}
                      autoComplete="off"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="auth-field-group">
                    <label className="auth-label" htmlFor="auth-identifier">
                      {t.authIdentifierLabel}
                    </label>
                    <input
                      id="auth-identifier"
                      type="text"
                      className="chesscom-input"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder={t.authIdentifierPlaceholder}
                      required
                      autoComplete="username"
                    />
                  </div>
                  <div className="auth-field-group">
                    <label className="auth-label" htmlFor="auth-login-password">
                      {t.authPasswordLabel}
                    </label>
                    <input
                      id="auth-login-password"
                      type="password"
                      className="chesscom-input"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t.authPasswordPlaceholder}
                      required
                      autoComplete="current-password"
                    />
                  </div>
                </>
              )}

              {errorMsg && <div className="chesscom-error">{errorMsg}</div>}
              {infoMsg && <div className="auth-info-box">{infoMsg}</div>}

              {mode === 'login' && (
                <button
                  type="button"
                  className="auth-forgot-link"
                  onClick={() => {
                    setErrorMsg(null);
                    setInfoMsg(null);
                    setMode('forgot');
                  }}
                >
                  {t.authForgotLink}
                </button>
              )}

              <button
                type="submit"
                className="hud-btn primary auth-submit-btn"
                disabled={busy}
              >
                {busy
                  ? t.authWorking
                  : mode === 'forgot'
                  ? t.authForgotSubmit
                  : mode === 'register'
                  ? t.authRegisterBtn
                  : t.authLoginBtn}
              </button>

              {mode === 'forgot' && (
                <button
                  type="button"
                  className="auth-forgot-link"
                  onClick={() => {
                    setErrorMsg(null);
                    setInfoMsg(null);
                    setMode('login');
                  }}
                >
                  {t.authBackToLogin}
                </button>
              )}

              <p className="auth-footnote">{t.authFootnote}</p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
