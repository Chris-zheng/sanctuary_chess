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

/** Returns null when no API key is configured, so callers can report "not configured". */
export function llmConfigFromEnv(env: Record<string, string | undefined>): LlmConfig | null {
  const apiKey = (env.LLM_API_KEY ?? '').trim();
  if (!apiKey) return null;

  return {
    baseUrl: (env.LLM_BASE_URL ?? DEFAULT_LLM_BASE_URL).trim().replace(/\/+$/, ''),
    apiKey,
    model: (env.LLM_MODEL ?? DEFAULT_LLM_MODEL).trim(),
    timeoutMs: Number(env.LLM_TIMEOUT_MS ?? 45_000),
  };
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
