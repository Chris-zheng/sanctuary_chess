// Unit tests for the shared chess.com ingestion module (no server, no network).
import assert from 'node:assert/strict';
import test from 'node:test';

const {
  CHESSCOM_USER_AGENT,
  ChessComError,
  planMonthsToFetch,
  normalizeGame,
  fetchRecentGames,
} = await import('../shared/chesscom.ts');

const NOW = new Date('2026-11-29T10:00:00Z');

function response(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

function game(overrides = {}) {
  return {
    uuid: 'game-1',
    url: 'https://www.chess.com/game/live/1',
    rules: 'chess',
    time_class: 'blitz',
    end_time: Math.floor(Date.parse('2026-11-20T12:00:00Z') / 1000),
    pgn: '[Event "Live Chess"]\n\n1. e4 e5',
    white: { username: 'Syncer', result: 'win', rating: 1500 },
    black: { username: 'Rival', result: 'resigned', rating: 1480 },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Month planning
// ---------------------------------------------------------------------------

test('first sync looks back two months', () => {
  assert.deepEqual(planMonthsToFetch({ now: NOW, lastSyncedEndTimeMs: null }), [
    '2026-10',
    '2026-11',
  ]);
});

test('subsequent sync starts at the month of the last stored game', () => {
  const lastSynced = Date.parse('2026-11-05T00:00:00Z');
  assert.deepEqual(planMonthsToFetch({ now: NOW, lastSyncedEndTimeMs: lastSynced }), ['2026-11']);
});

test('a long gap fetches every month in between', () => {
  const lastSynced = Date.parse('2026-03-15T00:00:00Z');
  assert.deepEqual(planMonthsToFetch({ now: NOW, lastSyncedEndTimeMs: lastSynced }), [
    '2026-03',
    '2026-04',
    '2026-05',
    '2026-06',
    '2026-07',
    '2026-08',
    '2026-09',
    '2026-10',
    '2026-11',
  ]);
});

test('the window is capped so a stale timestamp cannot fan out forever', () => {
  const months = planMonthsToFetch({
    now: NOW,
    lastSyncedEndTimeMs: Date.parse('2019-01-01T00:00:00Z'),
  });
  assert.equal(months.length, 12);
  assert.equal(months.at(-1), '2026-11');
  assert.equal(months.at(0), '2025-12');
});

test('a future timestamp (clock skew) clamps to the current month', () => {
  const months = planMonthsToFetch({
    now: NOW,
    lastSyncedEndTimeMs: Date.parse('2027-02-01T00:00:00Z'),
  });
  assert.deepEqual(months, ['2026-11']);
});

// ---------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------

test('normalizes a win for the white player', () => {
  const normalized = normalizeGame(game(), 'syncer');
  assert.equal(normalized.playerColor, 'white');
  assert.equal(normalized.result, 'win');
  assert.equal(normalized.playerRating, 1500);
  assert.equal(normalized.opponentRating, 1480);
  assert.equal(normalized.timeClass, 'blitz');
});

test('derives a loss from the opponent reporting a win, whatever the result string is', () => {
  const normalized = normalizeGame(
    game({
      white: { username: 'Rival', result: 'win', rating: 1600 },
      black: { username: 'Syncer', result: 'abandoned', rating: 1550 },
    }),
    'syncer',
  );
  assert.equal(normalized.playerColor, 'black');
  assert.equal(normalized.result, 'loss');
});

test('treats every non-decisive combination as a draw', () => {
  for (const [mine, theirs] of [
    ['agreed', 'agreed'],
    ['repetition', 'repetition'],
    ['insufficient', 'insufficient'],
    ['timevsinsufficient', 'timevsinsufficient'],
  ]) {
    const normalized = normalizeGame(
      game({
        white: { username: 'Syncer', result: mine, rating: 1500 },
        black: { username: 'Rival', result: theirs, rating: 1500 },
      }),
      'syncer',
    );
    assert.equal(normalized.result, 'draw', `${mine}/${theirs} should be a draw`);
  }
});

test('skips variants, unrelated players, and unusable payloads', () => {
  assert.equal(normalizeGame(game({ rules: 'chess960' }), 'syncer'), null, 'variant');
  assert.equal(normalizeGame(game(), 'someone-else'), null, 'not this player');
  assert.equal(normalizeGame(game({ pgn: '' }), 'syncer'), null, 'no PGN');
  assert.equal(normalizeGame(game({ end_time: undefined }), 'syncer'), null, 'no end time');
  assert.equal(normalizeGame(null, 'syncer'), null, 'null payload');
});

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

test('fetches, normalizes, dedupes and sorts games; sends an identifying User-Agent', async () => {
  const seenHeaders = [];
  const fetchImpl = async (url, init) => {
    seenHeaders.push(init?.headers?.['User-Agent']);
    if (url.endsWith('/2026/11')) {
      return response(200, {
        games: [
          game({ uuid: 'b', end_time: Math.floor(Date.parse('2026-11-21T00:00:00Z') / 1000) }),
          game({ uuid: 'a', end_time: Math.floor(Date.parse('2026-11-20T00:00:00Z') / 1000) }),
          // Same game repeated inside one archive must not produce two rows.
          game({ uuid: 'a', end_time: Math.floor(Date.parse('2026-11-20T00:00:00Z') / 1000) }),
        ],
      });
    }
    return response(200, { games: [] });
  };

  const result = await fetchRecentGames(fetchImpl, 'Syncer', {
    now: NOW,
    lastSyncedEndTimeMs: null,
  });

  assert.deepEqual(result.months, ['2026-10', '2026-11']);
  assert.equal(result.requestCount, 2);
  assert.deepEqual(
    result.games.map((g) => g.externalId),
    ['a', 'b'],
  );
  assert.deepEqual([...new Set(seenHeaders)], [CHESSCOM_USER_AGENT]);
});

test('maps upstream failures to typed errors', async () => {
  const cases = [
    [404, 'not_found'],
    [429, 'rate_limited'],
    [500, 'upstream'],
  ];

  for (const [status, expectedCode] of cases) {
    await assert.rejects(
      () => fetchRecentGames(async () => response(status, {}), 'syncer', {
        now: NOW,
        lastSyncedEndTimeMs: null,
      }),
      (err) => err instanceof ChessComError && err.code === expectedCode,
      `status ${status} should map to ${expectedCode}`,
    );
  }
});

test('a network failure becomes an upstream error, not an unhandled rejection', async () => {
  await assert.rejects(
    () =>
      fetchRecentGames(
        async () => {
          throw new Error('socket hang up');
        },
        'syncer',
        { now: NOW, lastSyncedEndTimeMs: null },
      ),
    (err) => err instanceof ChessComError && err.code === 'upstream',
  );
});

test('rejects a username that could not be a chess.com handle', async () => {
  await assert.rejects(
    () => fetchRecentGames(async () => response(200, { games: [] }), '../etc/passwd', {
      now: NOW,
      lastSyncedEndTimeMs: null,
    }),
    (err) => err instanceof ChessComError && err.code === 'not_found',
  );
});
