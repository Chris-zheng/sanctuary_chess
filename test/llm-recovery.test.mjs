// Tests for the two resilience layers: model auto-recovery within a provider and
// provider fallback between providers. All network access is stubbed.
import assert from 'node:assert/strict';
import test from 'node:test';

const { completeJsonAuto, llmProviderChain, pickReplacementModel } = await import('../shared/llm.ts');
const { generateWeeklyReport } = await import('../shared/weeklyReport.ts');

const report = {
  headline: '标题',
  summary: '一句总结。',
  strengths: [{ title: 'a', evidence: 'b' }],
  weaknesses: [{ title: 'c', evidence: 'd' }],
  trainingPlan: [{ kind: 'puzzle', title: 't', detail: 'day 1-4, 20 puzzles' }],
  encouragement: '继续。',
};

function config(baseUrl, model, apiKey = 'k') {
  return { baseUrl, model, apiKey, timeoutMs: 5000 };
}

function chatResponse(content, model) {
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        model,
        choices: [{ message: { content: JSON.stringify(content) } }],
        usage: { prompt_tokens: 10, completion_tokens: 20 },
      }),
  };
}

// ---------------------------------------------------------------------------
// Model choice
// ---------------------------------------------------------------------------

test('a retired model is replaced by the newest model of the same family and tier', () => {
  const models = ['gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3.8-pro', 'text-embedding-004'];
  assert.equal(pickReplacementModel(models, 'gemini-3.8-flash'), 'gemini-3.8-flash');
  assert.equal(pickReplacementModel(models, 'gemini-2.5-flash'), 'gemini-3.8-flash');
});

test('it never crosses families or picks a non-chat model', () => {
  assert.equal(pickReplacementModel(['deepseek-chat', 'deepseek-reasoner'], 'gemini-3.8-flash'), null);
  assert.equal(pickReplacementModel(['text-embedding-004', 'whisper-1'], 'gemini-3.8-flash'), null);
});

test('same family without the same tier still recovers', () => {
  assert.equal(pickReplacementModel(['gemini-3.0-pro'], 'gemini-2.5-flash'), 'gemini-3.0-pro');
});

test('a cheaper tier is not upgraded to a pricier one when a same-tier model exists', () => {
  const models = ['gemini-4.0-pro', 'gemini-3.9-flash'];
  assert.equal(pickReplacementModel(models, 'gemini-2.5-flash'), 'gemini-3.9-flash');
});

// ---------------------------------------------------------------------------
// Auto-recovery
// ---------------------------------------------------------------------------

test('a missing model triggers one lookup and one retry', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, model: init?.body ? JSON.parse(init.body).model : null });
    if (url.endsWith('/models')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 'gemini-3.8-flash' }] }) };
    }
    const requested = JSON.parse(init.body).model;
    if (requested === 'gemini-2.5-flash') {
      return { ok: false, status: 404, text: async () => JSON.stringify({ error: { message: 'model not found' } }) };
    }
    return chatResponse(report, requested);
  };

  const result = await completeJsonAuto(fetchImpl, config('https://a.test/v1', 'gemini-2.5-flash'), {
    system: 's',
    user: 'u',
  });

  assert.equal(result.substituted, true);
  assert.equal(result.model, 'gemini-3.8-flash');
  assert.deepEqual(
    calls.map((c) => c.model ?? 'MODELS'),
    ['gemini-2.5-flash', 'MODELS', 'gemini-3.8-flash'],
  );
});

test('an upstream outage does not trigger a model lookup', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return { ok: false, status: 500, text: async () => 'boom' };
  };

  await assert.rejects(
    () => completeJsonAuto(fetchImpl, config('https://a.test/v1', 'm'), { system: 's', user: 'u' }),
    (err) => err.code === 'upstream',
  );
  assert.equal(calls.length, 1, 'no /models call for a non-model error');
});

test('when nothing fits, the original error is surfaced', async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith('/models')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 'other-1' }] }) };
    }
    return { ok: false, status: 404, text: async () => 'model not found' };
  };

  await assert.rejects(
    () => completeJsonAuto(fetchImpl, config('https://a.test/v1', 'gemini-2.5-flash'), { system: 's', user: 'u' }),
    (err) => err.code === 'invalid_model',
  );
});

// ---------------------------------------------------------------------------
// Provider chain
// ---------------------------------------------------------------------------

test('the chain is the language provider followed by the other one', () => {
  const env = {
    LLM_API_KEY_ZH: 'dk',
    LLM_BASE_URL_ZH: 'https://api.deepseek.com/v1',
    LLM_MODEL_ZH: 'deepseek-chat',
    LLM_API_KEY_EN: 'gk',
    LLM_BASE_URL_EN: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    LLM_MODEL_EN: 'gemini-3.8-flash',
  };

  const zh = llmProviderChain(env, 'zh', 'en');
  assert.deepEqual(zh.map((c) => c.model), ['deepseek-chat', 'gemini-3.8-flash']);

  const en = llmProviderChain(env, 'en', 'zh');
  assert.deepEqual(en.map((c) => c.model), ['gemini-3.8-flash', 'deepseek-chat']);
});

test('a single provider is not duplicated', () => {
  const chain = llmProviderChain({ LLM_API_KEY: 'k', LLM_BASE_URL: 'https://x.test/v1', LLM_MODEL: 'm' }, 'zh', 'en');
  assert.equal(chain.length, 1);
});

// ---------------------------------------------------------------------------
// End to end at the report level
// ---------------------------------------------------------------------------

function fakeStore() {
  const state = { runs: [], saved: null };
  return {
    state,
    loadGames: async () => [],
    loadSiteMatches: async () => [],
    saveReport: async (input) => {
      state.saved = input;
      return { reportId: 'r1' };
    },
    savePlanItems: async () => {},
    markRun: async (_u, _w, status, message) => {
      state.runs.push({ status, message });
    },
  };
}

test('the second provider produces the report when the first is down', async () => {
  const store = fakeStore();
  const fetchImpl = async (url) => {
    if (url.startsWith('https://a.test')) return { ok: false, status: 503, text: async () => 'down' };
    return chatResponse(report, 'gemini-3.8-flash');
  };

  const result = await generateWeeklyReport({
    fetchImpl,
    providers: [config('https://a.test/v1', 'deepseek-chat'), config('https://b.test/v1', 'gemini-3.8-flash')],
    store,
    userId: 'u1',
    weekStart: 0,
    timezone: 'Asia/Shanghai',
    locale: 'zh',
  });

  assert.equal(result.model, 'gemini-3.8-flash');
  assert.equal(result.attempts.length, 1);
  assert.match(result.attempts[0].error, /503/);
  assert.equal(store.state.saved.model, 'gemini-3.8-flash', 'the stored model is the one that answered');
  assert.deepEqual(store.state.runs.at(-1), { status: 'delivered', message: undefined });
});

test('when every provider fails the run is marked failed with the last error', async () => {
  const store = fakeStore();
  const fetchImpl = async () => ({ ok: false, status: 500, text: async () => 'boom' });

  await assert.rejects(() =>
    generateWeeklyReport({
      fetchImpl,
      providers: [config('https://a.test/v1', 'a'), config('https://b.test/v1', 'b')],
      store,
      userId: 'u1',
      weekStart: 0,
      timezone: 'UTC',
      locale: 'zh',
    }),
  );

  assert.equal(store.state.runs.at(-1).status, 'failed');
  assert.equal(store.state.saved, null);
});
