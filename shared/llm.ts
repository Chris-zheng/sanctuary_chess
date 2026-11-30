// Minimal OpenAI-compatible chat client.
//
// Deliberately provider-agnostic: OpenAI, DeepSeek and most hosted gateways speak
// this shape, so switching providers is configuration (LLM_BASE_URL / LLM_MODEL),
// not code. No SDK dependency, works identically in workerd and Node.

export type FetchLikeResponse = {
  ok: boolean;
  status: number;
  text(): Promise<string>;
};

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<FetchLikeResponse>;

export type LlmErrorCode = 'not_configured' | 'upstream' | 'invalid_response';

export class LlmError extends Error {
  readonly code: LlmErrorCode;
  readonly status?: number;

  constructor(code: LlmErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'LlmError';
    this.code = code;
    this.status = status;
  }
}

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

export interface LlmResult {
  data: unknown;
  model: string;
  tokensIn: number;
  tokensOut: number;
}

export const DEFAULT_LLM_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_LLM_MODEL = 'gpt-4o-mini';

export type LlmLocale = 'zh' | 'en';

const LOCALE_SUFFIX: Record<LlmLocale, string> = { zh: 'ZH', en: 'EN' };

function trim(value: string | undefined): string {
  return (value ?? '').trim();
}

/**
 * Resolves the provider used for one report language.
 *
 * Overrides are opt-in and form a set: setting `LLM_API_KEY_EN` makes English
 * reports use that provider, described by `LLM_BASE_URL_EN` / `LLM_MODEL_EN`.
 * Everything without an override keeps using the default `LLM_*` configuration,
 * so a single provider is still a valid setup.
 *
 * When an override key exists, its URL and model do **not** inherit from the
 * default provider — falling back to the built-in defaults instead. Inheriting
 * would silently send one provider's key to another provider's endpoint, which is
 * a much worse failure than requiring the URL to be stated explicitly.
 *
 * Returns null when no API key is configured for that language.
 */
export function llmConfigFromEnv(
  env: Record<string, string | undefined>,
  locale?: LlmLocale,
): LlmConfig | null {
  const suffix = locale ? LOCALE_SUFFIX[locale] : '';
  const localeKey = suffix ? trim(env[`LLM_API_KEY_${suffix}`]) : '';

  const pick = (base: string, fallback: string): string => {
    if (suffix && localeKey) return trim(env[`${base}_${suffix}`]) || fallback;
    return trim(env[base]) || fallback;
  };

  const apiKey = localeKey || trim(env.LLM_API_KEY);
  if (!apiKey) return null;

  // Timeouts are not provider-specific: a language override still uses the shared
  // LLM_TIMEOUT_MS. (Falling back to the literal "45_000" here would produce NaN
  // and make setTimeout fire immediately, aborting every request.)
  const timeoutRaw =
    (suffix ? trim(env[`LLM_TIMEOUT_MS_${suffix}`]) : '') || trim(env.LLM_TIMEOUT_MS) || '45000';
  const parsedTimeout = Number(timeoutRaw);

  return {
    apiKey,
    baseUrl: pick('LLM_BASE_URL', DEFAULT_LLM_BASE_URL).replace(/\/+$/, ''),
    model: pick('LLM_MODEL', DEFAULT_LLM_MODEL),
    timeoutMs: Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 45_000,
  };
}

/**
 * True when at least one language has a provider configured. The UI uses this to
 * decide whether to offer the generate button at all.
 */
export function anyLlmConfigured(env: Record<string, string | undefined>): boolean {
  return (
    llmConfigFromEnv(env) !== null ||
    llmConfigFromEnv(env, 'zh') !== null ||
    llmConfigFromEnv(env, 'en') !== null
  );
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1] : trimmed;
}

export interface CompleteJsonParams {
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
}

/**
 * Requests a JSON object and returns it parsed.
 *
 * Two robustness concessions to real providers:
 * - `response_format: json_object` is attempted first and dropped once if the
 *   provider rejects it (400), since support varies by model.
 * - A fenced ```json reply is unwrapped before parsing, which some models still do.
 */
export async function completeJson(
  fetchImpl: FetchLike,
  config: LlmConfig,
  params: CompleteJsonParams,
): Promise<LlmResult> {
  const url = `${config.baseUrl}/chat/completions`;

  const request = async (jsonMode: boolean): Promise<{ status: number; body: string }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          temperature: params.temperature ?? 0.2,
          max_tokens: params.maxTokens ?? 900,
          messages: [
            { role: 'system', content: params.system },
            { role: 'user', content: params.user },
          ],
          ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: controller.signal,
      });
      return { status: response.status, body: await response.text() };
    } finally {
      clearTimeout(timer);
    }
  };

  let attempt = await request(true);
  if (attempt.status === 400 && /response_format/i.test(attempt.body)) {
    attempt = await request(false);
  }

  if (attempt.status < 200 || attempt.status >= 300) {
    throw new LlmError('upstream', `model provider responded ${attempt.status}`, attempt.status);
  }

  let payload: any;
  try {
    payload = JSON.parse(attempt.body);
  } catch {
    throw new LlmError('invalid_response', 'provider returned non-JSON body', attempt.status);
  }

  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new LlmError('invalid_response', 'provider returned no message content', attempt.status);
  }

  let data: unknown;
  try {
    data = JSON.parse(stripCodeFence(content));
  } catch {
    throw new LlmError('invalid_response', 'model output was not valid JSON', attempt.status);
  }

  return {
    data,
    model: String(payload?.model ?? config.model),
    tokensIn: Number(payload?.usage?.prompt_tokens ?? 0),
    tokensOut: Number(payload?.usage?.completion_tokens ?? 0),
  };
}
