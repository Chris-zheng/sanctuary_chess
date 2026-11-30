// The "import before generating" hook: a user who binds chess.com mid-week must
// not get an empty report while waiting for the Monday cron.
import assert from 'node:assert/strict';
import test from 'node:test';

const { generateWeeklyReport } = await import('../shared/weeklyReport.ts');

const report = {
  headline: '标题',
  summary: '总结。',
  strengths: [{ title: 'a', evidence: 'b' }],
  weaknesses: [{ title: 'c', evidence: 'd' }],
  trainingPlan: [{ kind: 'puzzle', title: 't', detail: 'day 1-4' }],
  encouragement: '继续。',
};

const provider = { baseUrl: 'https://llm.test/v1', model: 'm', apiKey: 'k', timeoutMs: 5000 };

function chatResponse(content) {
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        model: 'm',
        choices: [{ message: { content: JSON.stringify(content) } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
  };
}

/** Store whose chess.com games can be filled in later, standing in for an import. */
function storeWithGames(initial = []) {
  const state = { games: [...initial], imported: 0 };
  return {
    state,
    loadGames: async () => state.games,
    loadSiteMatches: async () => [],
    saveReport: async () => ({ reportId: 'r1' }),
    savePlanItems: async () => {},
    markRun: async () => {},
  };
}

function game(endTime = 1000) {
  return {
    externalId: `g-${endTime}`,
    endTime,
    timeClass: 'blitz',
    playerColor: 'white',
    result: 'win',
    playerRating: 1500,
    opponentRating: 1490,
    pgn: '[Opening "Italian Game"]\n\n1. e4 e5 2. Nf3',
  };
}

const baseOptions = {
  fetchImpl: async () => chatResponse(report),
  providers: [provider],
  userId: 'u1',
  weekStart: 0,
  timezone: 'UTC',
  locale: 'zh',
};

test('an empty week triggers one import and the imported games are analysed', async () => {
  const store = storeWithGames([]);
  let calls = 0;

  const result = await generateWeeklyReport({
    ...baseOptions,
    store,
    ensureGames: async () => {
      calls += 1;
      store.state.games = [game(1000), game(2000)];
    },
  });

  assert.equal(calls, 1);
  assert.equal(result.facts.totals.games, 2);
  assert.equal(result.facts.totals.wins, 2);
});

test('a week that already has games does not trigger an import', async () => {
  const store = storeWithGames([game(1000)]);
  let calls = 0;

  await generateWeeklyReport({
    ...baseOptions,
    store,
    ensureGames: async () => {
      calls += 1;
    },
  });

  assert.equal(calls, 0, 'no extra chess.com round trip when data is present');
});

test('a failing import still produces a report', async () => {
  const store = storeWithGames([]);

  const result = await generateWeeklyReport({
    ...baseOptions,
    store,
    ensureGames: async () => {
      throw new Error('chess.com is down');
    },
  });

  assert.equal(result.facts.totals.games, 0);
  assert.ok(result.reportId);
});

test('without the hook nothing is imported and the run still succeeds', async () => {
  const store = storeWithGames([]);
  const result = await generateWeeklyReport({ ...baseOptions, store });
  assert.equal(result.facts.totals.games, 0);
});
