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

export type LlmErrorCode = 'not_configured' | 'invalid_model' | 'truncated' | 'upstream' | 'invalid_response';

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
    // A retired or misspelled model is the most common failure here (providers
    // rename and deprecate constantly), and it is recoverable by looking up what
    // the account actually has. Distinguish it from a genuine upstream outage.
    if (isMissingModel(attempt.status, attempt.body)) {
      throw new LlmError('invalid_model', `model "${config.model}" is not available`, attempt.status);
    }
    throw new LlmError('upstream', `model provider responded ${attempt.status}`, attempt.status);
  }

  let payload: any;
  try {
    payload = JSON.parse(attempt.body);
  } catch {
    throw new LlmError('invalid_response', 'provider returned non-JSON body', attempt.status);
  }

  const content = payload?.choices?.[0]?.message?.content;
  const finishReason = String(payload?.choices?.[0]?.finish_reason ?? '');
  if (typeof content !== 'string' || !content.trim()) {
    // Reasoning models bill their thinking against max_tokens, so a small budget
    // produces an empty answer with finish_reason "length". Report that distinctly
    // so the caller can retry with more room instead of treating it as a bad reply.
    if (finishReason === 'length') {
      throw new LlmError('truncated', 'model hit the token limit before answering', attempt.status);
    }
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

// ---------------------------------------------------------------------------
// Model recovery and provider fallback
// ---------------------------------------------------------------------------

/** Providers retire and rename models constantly; this separates that from a real outage. */
function isMissingModel(status: number, body: string): boolean {
  if (status === 404) return true;
  if (status !== 400 && status !== 422) return false;
  return (
    /model/i.test(body) &&
    /(not found|does not exist|not exist|unsupported|invalid|unknown|decommission|deprecat|no such)/i.test(body)
  );
}

const NON_CHAT_MODEL = /(embed|tts|whisper|audio|speech|image|imagen|veo|moderation|rerank|ocr|davinci|babbage|guard|classif)/i;

function familyOf(model: string): string {
  return model.toLowerCase().split(/[-_./]/)[0] ?? '';
}

function tierOf(model: string): string {
  return model
    .toLowerCase()
    .split(/[-_./]/)
    .slice(1)
    .filter((segment) => !/^\d/.test(segment))
    .join('-');
}

function versionScore(model: string): number {
  let best = 0;
  for (const segment of model.toLowerCase().split(/[-_.]/)) {
    const match = segment.match(/^(\d+(?:\.\d+)?)/);
    if (match) best = Math.max(best, Number(match[1]));
  }
  return best;
}

/**
 * Chooses the best replacement for a model the provider no longer serves.
 *
 * Stays inside the same family (a Gemini model is never replaced by a DeepSeek
 * one), prefers the same tier so a cheap "flash" is not silently upgraded to an
 * expensive "pro", and picks the highest version among what is left. Returns null
 * when nothing matches, which the caller treats as "do not guess".
 */
export function pickReplacementModel(models: string[], configured: string): string | null {
  // Gemini's OpenAI-compatible /models returns ids like "models/gemini-3.8-flash",
  // while the chat endpoint takes the bare id. Normalise both sides before matching.
  const normalize = (id: string): string => (id.includes('/') ? id.slice(id.lastIndexOf('/') + 1) : id);

  const family = familyOf(normalize(configured));
  const tier = tierOf(normalize(configured));

  const candidates = models
    .map(normalize)
    .filter((model) => model.length > 0 && !NON_CHAT_MODEL.test(model) && familyOf(model) === family);
  if (candidates.length === 0) return null;

  const sameTier = candidates.filter((model) => tierOf(model) === tier);
  const pool = sameTier.length > 0 ? sameTier : candidates;

  const sorted = [...pool].sort((a, b) => versionScore(b) - versionScore(a) || a.localeCompare(b));
  return sorted[0] ?? null;
}

/** Lists the model ids the provider exposes to this key. Empty on any failure. */
export async function listModels(fetchImpl: FetchLike, config: LlmConfig): Promise<string[]> {
  try {
    const response = await fetchImpl(`${config.baseUrl}/models`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${config.apiKey}` },
    });
    if (!response.ok) return [];

    const payload = JSON.parse(await response.text()) as { data?: Array<{ id?: unknown }> };
    return Array.isArray(payload?.data)
      ? payload.data.map((entry) => String(entry?.id ?? '')).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

export interface AutoResult extends LlmResult {
  /** True when the configured model was gone and a discovered one produced the reply. */
  substituted: boolean;
}

/**
 * completeJson plus one self-healing step: if the provider says the model does not
 * exist, ask what it does have and retry once with the closest match.
 */
export async function completeJsonAuto(
  fetchImpl: FetchLike,
  config: LlmConfig,
  params: CompleteJsonParams,
): Promise<AutoResult> {
  try {
    return { ...(await completeJson(fetchImpl, config, params)), substituted: false };
  } catch (err) {
    if (!(err instanceof LlmError)) throw err;

    // Reasoning models can spend the entire budget thinking. Give them more room
    // once before giving up on the provider.
    if (err.code === 'truncated') {
      const grown = Math.min((params.maxTokens ?? 900) * 3, 8000);
      if (grown <= (params.maxTokens ?? 900)) throw err;
      return { ...(await completeJson(fetchImpl, config, { ...params, maxTokens: grown })), substituted: false };
    }

    if (err.code !== 'invalid_model') throw err;

    const replacement = pickReplacementModel(await listModels(fetchImpl, config), config.model);
    if (!replacement || replacement === config.model) throw err;

    const retried = await completeJson(fetchImpl, { ...config, model: replacement }, params);
    return { ...retried, substituted: true };
  }
}

/**
 * Ordered providers for one report: the language's own provider first, then the
 * other language's provider as a backup (so DeepSeek and Gemini cover each other).
 * Identical configurations are collapsed so a single-provider setup does not call
 * the same endpoint twice.
 */
export function llmProviderChain(
  env: Record<string, string | undefined>,
  locale: LlmLocale,
  fallbackLocale?: LlmLocale,
): LlmConfig[] {
  const configs = [llmConfigFromEnv(env, locale), fallbackLocale ? llmConfigFromEnv(env, fallbackLocale) : null];

  const seen = new Set<string>();
  return configs.filter((config): config is LlmConfig => {
    if (!config) return false;
    const identity = `${config.baseUrl}|${config.model}`;
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}
