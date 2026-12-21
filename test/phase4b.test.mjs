// Phase 4B Verification Suite:
// - Verifies all 8 curated World Championship & Super-GM games parse 100% of their
//   moves without silent truncation and that all keyPlies point to valid plies.
// - Tests multi-board Lichess Broadcast PGN parsing (clocks, evals, variations, Elo sort).
// - Tests Stockfish-grounded PositionFacts, instant local commentary (zh/en), and
//   LLM JSON commentary parsing.
// - End-to-end tests Express `/api/masters/events`, `/api/masters/round/:roundId`,
//   and `/api/masters/comment` (including SQLite `master_commentary_cache` persistence).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { listenOnSafePort } from './listen.mjs';

const dataDir = await mkdtemp(path.join(tmpdir(), 'wizard-chess-p4b-'));
process.env.WIZARD_CHESS_DATA_DIR = dataDir;
process.env.NODE_ENV = 'production';
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_D1_DATABASE_ID;

const {
  CURATED_MASTER_GAMES,
  getCuratedMasterGameSummaries,
  parsePgnMoves,
  parseMultiGamePgn,
  fetchLichessTopBroadcasts,
  fetchLichessBroadcastRound,
  isValidRoundId,
} = await import('../shared/masterBroadcast.ts');

const {
  parseMasterCommentaryBody,
  buildMasterCommentaryCacheKey,
  buildPositionFacts,
  generateLocalMasterCommentary,
  generateAiMasterCommentary,
} = await import('../shared/masterCommentary.ts');

const { createServerApp } = await import('../server.ts');

function countRawSanTokens(pgn) {
  const withoutHeaders = pgn.replace(/^(\[[^\]]+\]\s*)+/, '').trim();
  const withoutComments = withoutHeaders.replace(/\{[^}]*\}/g, ' ');
  return withoutComments
    .split(/\s+/)
    .filter((tok) => {
      if (!tok) return false;
      if (/^\d+\.+$/.test(tok)) return false;
      if (tok === '1-0' || tok === '0-1' || tok === '1/2-1/2' || tok === '*') return false;
      return true;
    });
}

test('all 8 curated mastergames parse 100% of their moves with zero truncation and valid keyPlies', () => {
  assert.equal(CURATED_MASTER_GAMES.length, 8);
  const summaries = getCuratedMasterGameSummaries();
  assert.equal(summaries.length, 8);

  for (const game of CURATED_MASTER_GAMES) {
    const rawTokens = countRawSanTokens(game.pgn);
    const parsed = parsePgnMoves(game.pgn);

    assert.equal(
      parsed.moves.length,
      rawTokens.length,
      `${game.id} parsed ${parsed.moves.length}/${rawTokens.length} moves (stopped before token "${rawTokens[parsed.moves.length] ?? ''}")`,
    );
    assert.ok(parsed.moves.length >= 60, `${game.id} should have at least 60 plies`);

    for (const kp of game.keyPlies) {
      assert.ok(
        Number.isInteger(kp) && kp >= 1 && kp <= parsed.moves.length,
        `${game.id} keyPly ${kp} out of range 1..${parsed.moves.length}`,
      );
    }
  }
});

test('parseMultiGamePgn parses clocks, evals, nested variations, and sorts by Elo descending', () => {
  const sampleMultiPgn = `[Event "Tata Steel Masters 2026"]
[Site "Wijk aan Zee"]
[Date "2026.01.20"]
[Round "7.2"]
[White "Praggnanandhaa R"]
[Black "Nodirbek Abdusattorov"]
[WhiteElo "2747"]
[BlackElo "2766"]
[Result "*"]
[ECO "C50"]
[Opening "Italian Game"]

1. e4 { [%clk 1:40:10] [%eval 0.25] } 1... e5 (1... c5 2. Nf3 (2. Nc3 Nc6)) 2. Nf3 { [%clk 1:39:42] } 2... Nc6 3. Bc4 Bc5 *

[Event "Tata Steel Masters 2026"]
[Site "Wijk aan Zee"]
[Date "2026.01.20"]
[Round "7.1"]
[White "Magnus Carlsen"]
[Black "Fabiano Caruana"]
[WhiteElo "2832"]
[BlackElo "2805"]
[Result "1-0"]
[ECO "C65"]
[Opening "Ruy Lopez: Berlin Defense"]

1. e4 { [%clk 1:40:55] [%eval 0.20] } 1... e5 2. Nf3 Nc6 3. Bb5 Nf6 1-0`;

  const games = parseMultiGamePgn(sampleMultiPgn, { roundId: 'abc12345' });
  assert.equal(games.length, 2);
  // Higher average Elo board comes first
  assert.equal(games[0].white, 'Magnus Carlsen');
  assert.equal(games[0].ongoing, false);
  assert.equal(games[1].white, 'Praggnanandhaa R');
  assert.equal(games[1].ongoing, true);

  const parsedBoard2 = parsePgnMoves(games[1].pgn);
  assert.equal(parsedBoard2.moves.length, 6);
  assert.equal(parsedBoard2.moves[0].clock, '1:40:10');
  assert.equal(parsedBoard2.moves[0].evalHint, '0.25');
  assert.equal(parsedBoard2.moves[1].san, 'e5');
});

test('fetchLichessTopBroadcasts and fetchLichessBroadcastRound normalize API responses and validate roundId', async () => {
  assert.equal(isValidRoundId('AbCd1234'), true);
  assert.equal(isValidRoundId('../etc/passwd'), false);
  assert.equal(isValidRoundId('a'), false);

  const stubFetch = async (url) => {
    if (url.includes('/api/broadcast/top')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            active: [
              {
                tour: {
                  id: 'tour1',
                  name: 'FIDE Candidates 2026',
                  tier: 5,
                  description: 'Elite candidates round-robin',
                },
                rounds: [
                  { id: 'rnd10001', name: 'Round 1', finished: true, ongoing: false },
                  { id: 'rnd10002', name: 'Round 2', finished: false, ongoing: true },
                ],
              },
            ],
            past: { currentPageResults: [] },
          }),
      };
    }
    if (url.includes('/api/broadcast/round/rnd10002.pgn')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          `[Event "FIDE Candidates 2026"]\n[White "Hikaru Nakamura"]\n[Black "Alireza Firouzja"]\n[WhiteElo "2802"]\n[BlackElo "2760"]\n[Result "*"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 *`,
      };
    }
    return { ok: false, status: 404, text: async () => '' };
  };

  const events = await fetchLichessTopBroadcasts(stubFetch, 5);
  assert.equal(events.length, 1);
  assert.equal(events[0].activeRoundId, 'rnd10002');
  assert.equal(events[0].ongoing, true);

  const boards = await fetchLichessBroadcastRound(stubFetch, 'rnd10002');
  assert.equal(boards.length, 1);
  assert.equal(boards[0].white, 'Hikaru Nakamura');
  assert.equal(boards[0].moveCount, 8);

  await assert.rejects(() => fetchLichessBroadcastRound(stubFetch, 'bad/id'), /INVALID_ROUND_ID/);
});

test('buildPositionFacts, local commentary (zh/en), and AI commentary JSON validation work accurately', async () => {
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const req = parseMasterCommentaryBody({
    gameKey: 'curated_carlsen_nepo_2021_g8',
    ply: 1,
    fenBefore: startFen,
    moveUci: 'e2e4',
    locale: 'zh',
    white: 'Magnus Carlsen',
    black: 'Ian Nepomniachtchi',
    evalBeforeCpWhite: 20,
    evalAfterCpWhite: 25,
    bestUci: 'e2e4',
    pvUci: ['e7e5', 'g1f3', 'b8c6'],
    altUci: 'd2d4',
  });
  assert.ok(req);
  assert.equal(
    buildMasterCommentaryCacheKey(req),
    'v1:curated_carlsen_nepo_2021_g8:1:e2e4:zh',
  );

  const facts = buildPositionFacts(req);
  assert.ok(facts);
  assert.equal(facts.playedSan, 'e4');
  assert.deepEqual(facts.pvSan, ['e5', 'Nf3', 'Nc6']);
  assert.equal(facts.altSan, 'd4');

  const localZh = generateLocalMasterCommentary(req);
  assert.equal(localZh.source, 'local');
  assert.ok(localZh.headline.includes('e4'));
  assert.ok(localZh.threatOrLine.includes('e5 → Nf3 → Nc6'));

  const localEn = generateLocalMasterCommentary({ ...req, locale: 'en' });
  assert.equal(localEn.source, 'local');
  assert.ok(localEn.headline.includes('e4'));
  assert.ok(localEn.intent.includes('White'));

  // Stub LLM provider
  let llmCalls = 0;
  const stubLlmFetch = async () => {
    llmCalls += 1;
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  headline: 'e4 抢占王兵中心通道',
                  intent: '卡尔森选择最直接的王前兵开局，同时解放白格象与王后的出子通道。',
                  threatOrLine: '引擎主线指向 e5 → Nf3 → Nc6 的经典开放中心对抗。',
                  alternativeNote: '相比 d4 的封闭型争夺，e4 更强调快速出子与战术弹性。',
                  moveTag: 'book',
                }),
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 80 },
        }),
    };
  };

  const aiRes = await generateAiMasterCommentary({
    fetchImpl: stubLlmFetch,
    providers: [
      {
        provider: 'openai',
        apiKey: 'test-key',
        baseUrl: 'https://api.example.test/v1',
        model: 'gpt-test',
        timeoutMs: 5000,
      },
    ],
    req,
  });
  assert.equal(llmCalls, 1);
  assert.equal(aiRes.commentary.source, 'llm');
  assert.equal(aiRes.commentary.moveTag, 'book');
  assert.equal(aiRes.commentary.headline, 'e4 抢占王兵中心通道');
});

// ---------------------------------------------------------------------------
// Express Integration Tests (events, round PGN, commentary + SQLite cache)
// ---------------------------------------------------------------------------
let server;
let baseUrl;
let d1;
let stubLichessFail = false;
let stubLlmHits = 0;

const savedEnv = {
  LLM_API_KEY: process.env.LLM_API_KEY,
  LLM_API_KEY_ZH: process.env.LLM_API_KEY_ZH,
  LLM_API_KEY_EN: process.env.LLM_API_KEY_EN,
  LLM_PROVIDER: process.env.LLM_PROVIDER,
  LLM_BASE_URL: process.env.LLM_BASE_URL,
  LLM_MODEL: process.env.LLM_MODEL,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
};

function clearLlmEnv() {
  delete process.env.LLM_API_KEY;
  delete process.env.LLM_API_KEY_ZH;
  delete process.env.LLM_API_KEY_EN;
  delete process.env.LLM_PROVIDER;
  delete process.env.LLM_BASE_URL;
  delete process.env.LLM_MODEL;
  delete process.env.OPENAI_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.GEMINI_API_KEY;
}

const serverStubFetch = async (url, init) => {
  const s = String(url);
  if (s.includes('lichess.org/api/broadcast/top')) {
    if (stubLichessFail) {
      return { ok: false, status: 503, text: async () => 'Service Unavailable' };
    }
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          active: [
            {
              tour: { id: 'supergm1', name: 'Norway Chess 2026', tier: 5 },
              rounds: [{ id: 'norw2026r1', name: 'Round 1', ongoing: true, finished: false }],
            },
          ],
        }),
    };
  }
  if (s.includes('lichess.org/api/broadcast/round/norw2026r1.pgn')) {
    return {
      ok: true,
      status: 200,
      text: async () =>
        `[Event "Norway Chess 2026"]\n[White "Magnus Carlsen"]\n[Black "Ding Liren"]\n[WhiteElo "2830"]\n[BlackElo "2780"]\n[Result "*"]\n\n1. d4 Nf6 2. c4 e6 3. Nf3 d5 *`,
    };
  }
  if (s.includes('llm.stub.local')) {
    stubLlmHits += 1;
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  headline: 'Nf3 灵活控制 e5 格',
                  intent: '白方先出王翼马控制中心 e5 格并保持 c4 与 e3 的弹性选择。',
                  threatOrLine: '后续可能转入后翼弃兵或伦敦体系结构。',
                  alternativeNote: '直接走 Nc3 会暂时堵住 c 兵推进。',
                  moveTag: 'solid',
                }),
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 60 },
        }),
    };
  }
  return fetch(url, init);
};

before(async () => {
  clearLlmEnv();
  const created = await createServerApp({
    rateLimit: { disabled: true },
    fetchImpl: serverStubFetch,
  });
  d1 = created.d1;
  const listening = await listenOnSafePort(created.app);
  server = listening.server;
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  d1?.close();
  await rm(dataDir, { recursive: true, force: true });
});

test('GET /api/masters/events returns live tournaments and 8 curated mastergames', async () => {
  stubLichessFail = false;
  const res = await fetch(`${baseUrl}/api/masters/events`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.liveAvailable, true);
  assert.equal(data.liveEvents.length, 1);
  assert.equal(data.liveEvents[0].name, 'Norway Chess 2026');
  assert.equal(data.curatedGames.length, 8);
});

test('GET /api/masters/round/:roundId parses boards and rejects invalid IDs', async () => {
  const bad = await fetch(`${baseUrl}/api/masters/round/invalid$id!`);
  assert.equal(bad.status, 400);

  const okRes = await fetch(`${baseUrl}/api/masters/round/norw2026r1`);
  assert.equal(okRes.status, 200);
  const data = await okRes.json();
  assert.equal(data.roundId, 'norw2026r1');
  assert.equal(data.games.length, 1);
  assert.equal(data.games[0].white, 'Magnus Carlsen');
  assert.equal(data.games[0].moveCount, 6);
});

test('POST /api/masters/comment falls back to local when LLM unset, then caches LLM response in SQLite', async () => {
  const csrfHeaders = {
    'content-type': 'application/json',
    'x-requested-with': 'WizardChess',
  };

  // Invalid UCI should return 400
  const badRes = await fetch(`${baseUrl}/api/masters/comment`, {
    method: 'POST',
    headers: csrfHeaders,
    body: JSON.stringify({
      gameKey: 'test_game',
      ply: 1,
      fenBefore: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      moveUci: 'e2e8', // illegal move from start pos
      locale: 'zh',
    }),
  });
  assert.equal(badRes.status, 400);

  // Without LLM env configured -> returns local fallback without failing
  clearLlmEnv();
  const payload = {
    gameKey: 'curated_ding_nepo_2023_g6',
    ply: 3,
    fenBefore: 'rnbqkb1r/pppppppp/5n2/8/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 1 2',
    moveUci: 'g1f3',
    locale: 'zh',
    white: 'Ding Liren',
    black: 'Ian Nepomniachtchi',
    evalBeforeCpWhite: 18,
    evalAfterCpWhite: 20,
    bestUci: 'g1f3',
    pvUci: ['d7d5', 'c1f4'],
  };

  const localRes = await fetch(`${baseUrl}/api/masters/comment`, {
    method: 'POST',
    headers: csrfHeaders,
    body: JSON.stringify(payload),
  });
  assert.equal(localRes.status, 200);
  const localJson = await localRes.json();
  assert.equal(localJson.commentary.source, 'local');
  assert.equal(localJson.cached, false);
  assert.equal(localJson.llmConfigured, false);
  assert.ok(localJson.commentary.headline.includes('Nf3'));

  // Now configure stub LLM provider -> 1st call invokes LLM, 2nd identical call hits SQLite cache
  stubLlmHits = 0;
  process.env.LLM_PROVIDER = 'openai';
  process.env.LLM_API_KEY = 'sk-test-stub';
  process.env.LLM_BASE_URL = 'https://llm.stub.local/v1';
  process.env.LLM_MODEL = 'stub-gm-1';

  const aiRes1 = await fetch(`${baseUrl}/api/masters/comment`, {
    method: 'POST',
    headers: csrfHeaders,
    body: JSON.stringify(payload),
  });
  assert.equal(aiRes1.status, 200);
  const aiJson1 = await aiRes1.json();
  assert.equal(aiJson1.commentary.source, 'llm');
  assert.equal(aiJson1.cached, false);
  assert.equal(aiJson1.llmConfigured, true);
  assert.equal(aiJson1.commentary.headline, 'Nf3 灵活控制 e5 格');
  assert.equal(stubLlmHits, 1);

  const aiRes2 = await fetch(`${baseUrl}/api/masters/comment`, {
    method: 'POST',
    headers: csrfHeaders,
    body: JSON.stringify(payload),
  });
  assert.equal(aiRes2.status, 200);
  const aiJson2 = await aiRes2.json();
  assert.equal(aiJson2.commentary.source, 'cache');
  assert.equal(aiJson2.cached, true);
  assert.equal(aiJson2.commentary.headline, 'Nf3 灵活控制 e5 格');
  assert.equal(stubLlmHits, 1, 'second identical call must be served from SQLite cache');

  clearLlmEnv();
});
