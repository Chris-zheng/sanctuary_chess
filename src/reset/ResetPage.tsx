// Standalone password-reset page reached from the email link (/reset?token=...).
// Kept out of the game bundle like the report page: a reset link should be fast and
// should not need a 3D engine to render a form.
import { useMemo, useState } from 'react';
import { resetPassword } from '../data/cloudAccount';
import '../report/report.css';

export default function ResetPage() {
  const token = useMemo(() => new URLSearchParams(window.location.search).get('token') ?? '', []);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);

    if (password.length < 8) {
      setError('密码至少需要 8 位字符。');
      return;
    }
    if (password !== confirm) {
      setError('两次输入的密码不一致。');
      return;
    }

    setBusy(true);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch {
      setError('链接无效或已过期，请重新申请重置邮件。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="report-page">
      <header className="report-header">
        <div>
          <p className="report-eyebrow">SurvivalOS 巫师棋</p>
          <h1>设置新密码</h1>
        </div>
      </header>

      {!token && (
        <section className="report-card report-state">
          <h2>链接无效</h2>
          <p>这个地址缺少重置令牌，请从邮件里的链接重新打开。</p>
          <a className="report-button primary" href="/">
            返回首页
          </a>
        </section>
      )}

      {token && done && (
        <section className="report-card report-state">
          <h2>密码已更新</h2>
          <p>所有设备都已退出登录，请用新密码重新登录。</p>
          <a className="report-button primary" href="/">
            去登录
          </a>
        </section>
      )}

      {token && !done && (
        <section className="report-card" style={{ maxWidth: 460, margin: '40px auto' }}>
          <p className="report-muted" style={{ marginBottom: 16 }}>
            链接 30 分钟内有效。设置成功后，所有设备都需要用新密码重新登录。
          </p>
          <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label className="auth-label" htmlFor="reset-password">
              新密码
            </label>
            <input
              id="reset-password"
              type="password"
              className="chesscom-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 8 位字符"
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={128}
            />
            <label className="auth-label" htmlFor="reset-confirm">
              再输入一次
            </label>
            <input
              id="reset-confirm"
              type="password"
              className="chesscom-input"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={128}
            />

            {error && (
              <p className="report-alert" role="alert" style={{ margin: 0 }}>
                {error}
              </p>
            )}

            <button
              type="submit"
              className="report-button primary"
              disabled={busy}
              style={{ marginTop: 4 }}
            >
              {busy ? '保存中…' : '保存新密码'}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
