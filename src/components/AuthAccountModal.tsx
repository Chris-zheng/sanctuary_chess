import React, { useEffect, useState } from 'react';
import {
  type CloudAccountState,
  loginCloudAccount,
  requestPasswordReset,
  logoutCloudAccount,
  registerCloudAccount,
  updateCloudChessComUsername,
} from '../data/cloudAccount';
import { type Locale, UI_TEXT } from '../i18n/locale';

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
  onProfileUpdated?: (chessComUsername: string, coachReportCleared: boolean) => void;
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
  const [profileChessCom, setProfileChessCom] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setErrorMsg(null);
      setInfoMsg(null);
      setProfileChessCom(account.user?.chessComUsername || '');
    }
  }, [open, account.user?.chessComUsername]);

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
      const updated = await updateCloudChessComUsername(profileChessCom.trim());
      setProfileChessCom(updated.chessComUsername);
      onProfileUpdated?.(updated.chessComUsername, updated.coachReportCleared);
      setInfoMsg(t.authProfileSaved);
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
      setChessComId('');
      onLoggedOut(prevUserId);
    } finally {
      setBusy(false);
    }
  };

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
