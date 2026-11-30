// Password reset: token lifetime, link format and the email body.
//
// Kept separate from the runtimes so both send the same message and agree on the
// TTL; the storage and hashing stay in each runtime next to its crypto helpers.

export const RESET_TTL_MS = 30 * 60 * 1000;

export type ResetLocale = 'zh' | 'en';

export function resetLink(baseUrl: string, token: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return `${trimmed}/reset?token=${encodeURIComponent(token)}`;
}

export function resetEmail(locale: ResetLocale, link: string): { subject: string; text: string } {
  if (locale === 'en') {
    return {
      subject: 'Reset your SurvivalOS Chess password',
      text: [
        'Someone asked to reset the password for your SurvivalOS Chess account.',
        '',
        `Open this link within 30 minutes to choose a new password:`,
        link,
        '',
        'If this was not you, ignore this email — your password has not changed.',
      ].join('\n'),
    };
  }

  return {
    subject: '重置你的 SurvivalOS 巫师棋密码',
    text: [
      '有人请求重置你的 SurvivalOS 巫师棋账号密码。',
      '',
      '请在 30 分钟内打开下面的链接设置新密码：',
      link,
      '',
      '如果不是你本人操作，忽略这封邮件即可，密码不会被修改。',
    ].join('\n'),
  };
}
