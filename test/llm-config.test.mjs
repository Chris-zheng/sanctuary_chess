// Unit tests for per-language provider resolution. Pure environment parsing:
// no network, no server.
import assert from 'node:assert/strict';
import test from 'node:test';

const { llmConfigFromEnv, anyLlmConfigured, DEFAULT_LLM_BASE_URL, DEFAULT_LLM_MODEL } = await import(
  '../shared/llm.ts'
);

const defaultProvider = {
  LLM_API_KEY: 'sk-default',
  LLM_BASE_URL: 'https://api.deepseek.com/v1',
  LLM_MODEL: 'deepseek-chat',
};

const englishProvider = {
  LLM_API_KEY_EN: 'AIza-gemini',
  LLM_BASE_URL_EN: 'https://generativelanguage.googleapis.com/v1beta/openai/',
  LLM_MODEL_EN: 'gemini-2.5-flash',
};

test('one provider serves every language when no override is set', () => {
  for (const locale of [undefined, 'zh', 'en']) {
    const config = llmConfigFromEnv(defaultProvider, locale);
    assert.equal(config.apiKey, 'sk-default');
    assert.equal(config.baseUrl, 'https://api.deepseek.com/v1');
    assert.equal(config.model, 'deepseek-chat');
  }
});

test('a language override wins for that language only', () => {
  const env = { ...defaultProvider, ...englishProvider };

  const english = llmConfigFromEnv(env, 'en');
  assert.equal(english.apiKey, 'AIza-gemini');
  assert.equal(english.model, 'gemini-2.5-flash');
  assert.equal(
    english.baseUrl,
    'https://generativelanguage.googleapis.com/v1beta/openai',
    'trailing slash is stripped so /chat/completions joins cleanly',
  );

  const chinese = llmConfigFromEnv(env, 'zh');
  assert.equal(chinese.apiKey, 'sk-default');
  assert.equal(chinese.model, 'deepseek-chat');
});

test('an override does not inherit the default provider’s endpoint', () => {
  // Key set, URL forgotten: the worst outcome would be sending a Gemini key to
  // DeepSeek's endpoint. Falling back to the built-in default is predictable.
  const config = llmConfigFromEnv({ ...defaultProvider, LLM_API_KEY_EN: 'AIza-gemini' }, 'en');
  assert.equal(config.apiKey, 'AIza-gemini');
  assert.equal(config.baseUrl, DEFAULT_LLM_BASE_URL);
  assert.equal(config.model, DEFAULT_LLM_MODEL);
});

test('the timeout stays shared when a language override is active', () => {
  const env = { ...defaultProvider, ...englishProvider, LLM_TIMEOUT_MS: '30000' };
  assert.equal(llmConfigFromEnv(env, 'en').timeoutMs, 30000);
  assert.equal(llmConfigFromEnv(env, 'zh').timeoutMs, 30000);

  // A blank or malformed value must not become NaN: setTimeout(NaN) aborts at once.
  assert.equal(llmConfigFromEnv({ ...env, LLM_TIMEOUT_MS: 'soon' }, 'en').timeoutMs, 45_000);
  assert.equal(llmConfigFromEnv({ ...env, LLM_TIMEOUT_MS: '' }, 'en').timeoutMs, 45_000);
});

test('a language without any key is not configured, even if another is', () => {
  const env = { ...englishProvider };
  assert.equal(llmConfigFromEnv(env, 'zh'), null);
  assert.equal(llmConfigFromEnv(env, 'en').model, 'gemini-2.5-flash');
  assert.equal(anyLlmConfigured(env), true, 'the UI should still offer generation');
});

test('no keys at all means not configured', () => {
  assert.equal(llmConfigFromEnv({}), null);
  assert.equal(llmConfigFromEnv({}, 'zh'), null);
  assert.equal(anyLlmConfigured({}), false);
});

test('blank values are treated as absent', () => {
  assert.equal(llmConfigFromEnv({ LLM_API_KEY: '   ' }), null);
  assert.equal(llmConfigFromEnv({ LLM_API_KEY: 'sk-x', LLM_MODEL: '  ' }).model, DEFAULT_LLM_MODEL);
});
