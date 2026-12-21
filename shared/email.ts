// Minimal transactional email sender.
//
// Resend is the default because it is a single HTTP call with a bearer token, so
// it works unchanged in workerd and Node. Swapping providers means changing this
// file and the three environment variables, not the callers.
//
// With no API key the module reports "not configured" instead of failing at
// runtime — the forgot-password endpoint turns that into an explicit 503, and the
// weekly cron keeps running without it.

export interface EmailConfig {
  apiKey: string;
  from: string;
  apiUrl: string;
}

export type EmailErrorCode = 'not_configured' | 'upstream';

export class EmailError extends Error {
  readonly code: EmailErrorCode;
  readonly status?: number;

  constructor(code: EmailErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'EmailError';
    this.code = code;
    this.status = status;
  }
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export const DEFAULT_EMAIL_API_URL = 'https://api.resend.com/emails';

/** Returns null when no provider is configured. */
export function emailConfigFromEnv(env: Record<string, string | undefined>): EmailConfig | null {
  const apiKey = (env.EMAIL_API_KEY ?? '').trim();
  const from = (env.EMAIL_FROM ?? '').trim();
  if (!apiKey || !from) return null;

  return {
    apiKey,
    from,
    apiUrl: (env.EMAIL_API_URL ?? DEFAULT_EMAIL_API_URL).trim(),
  };
}

type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export async function sendEmail(
  fetchImpl: FetchLike,
  config: EmailConfig,
  message: EmailMessage,
): Promise<void> {
  const payload: Record<string, unknown> = {
    from: config.from,
    to: [message.to],
    subject: message.subject,
    text: message.text,
  };
  if (message.html) {
    payload.html = message.html;
  }

  const response = await fetchImpl(config.apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new EmailError('upstream', `email provider responded ${response.status}: ${body.slice(0, 200)}`, response.status);
  }
}
