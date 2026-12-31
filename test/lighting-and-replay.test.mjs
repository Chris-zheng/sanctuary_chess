import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LIGHTING_CONFIG,
  LIGHTING_PRESETS,
  applyLightingPresetToConfig,
  getLightingPresetSpec,
  normalizeLightingConfig,
} from '../src/vfx/lightingConfig.ts';
import {
  buildPgnFromMatch,
  buildReplayFilename,
  parseImportedReplay,
  serializeReplayJson,
} from '../src/data/replayCodec.ts';
import { computeStreakStats } from '../src/data/matchRecords.ts';

const SAMPLE_MATCH = {
  id: 'm_test_1',
  timestamp: Date.UTC(2026, 2, 15, 14, 30, 0),
  playerColor: 'w',
  aiElo: 1400,
  aiEloLabel: '1400',
  trainingMode: 'balanced',
  trainingModeName: '均衡实战',
  timeControlId: '10+0',
  timeControlLabel: '10+0',
  result: 'win',
  winnerColor: 'w',
  termination: 'checkmate',
  movesCount: 7,
  uciMoves: ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'],
  displayMoves: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'],
  startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  openingName: "Scholar's Mate",
  themeId: 'marble',
  newBadges: [],
};

test('lightingConfig normalizes bounds and applies presets while preserving shadow toggle', () => {
  assert.equal(LIGHTING_PRESETS.length, 4);
  const clamped = normalizeLightingConfig({
    preset: 'invalid_preset',
    brightness: 99,
    torchIntensity: -4,
    godRays: 12,
    shadowsEnabled: false,
  });
  assert.equal(clamped.preset, 'cathedral');
  assert.equal(clamped.brightness, 1.65);
  assert.equal(clamped.torchIntensity, 0);
  assert.equal(clamped.godRays, 1.5);
  assert.equal(clamped.shadowsEnabled, false);

  const moonlight = applyLightingPresetToConfig(clamped, 'moonlight');
  assert.equal(moonlight.preset, 'moonlight');
  assert.equal(moonlight.shadowsEnabled, false);
  assert.equal(moonlight.godRays, getLightingPresetSpec('moonlight').defaults.godRays);
  assert.equal(DEFAULT_LIGHTING_CONFIG.preset, 'cathedral');
});

test('replayCodec builds valid PGN and round-trips through parseImportedReplay', () => {
  const pgn = buildPgnFromMatch(SAMPLE_MATCH);
  assert.match(pgn, /\[Result "1-0"\]/);
  assert.match(pgn, /1\. e4 e5 2\. Bc4 Nc6 3\. Qh5 Nf6 4\. Qxf7# 1-0/);

  const imported = parseImportedReplay(pgn, 'scholars-mate.pgn');
  assert.equal(imported.ok, true);
  if (!imported.ok) return;
  assert.deepEqual(imported.record.uciMoves, SAMPLE_MATCH.uciMoves);
  assert.equal(imported.record.result, 'win');
  assert.equal(imported.record.termination, 'checkmate');
  assert.equal(imported.record.aiElo, 1400);
});

test('replayCodec serializes and re-imports JSON replay files accurately', () => {
  const json = serializeReplayJson(SAMPLE_MATCH);
  const imported = parseImportedReplay(json, 'backup.json');
  assert.equal(imported.ok, true);
  if (!imported.ok) return;
  assert.deepEqual(imported.record.uciMoves, SAMPLE_MATCH.uciMoves);
  assert.equal(imported.record.openingName, SAMPLE_MATCH.openingName);
  assert.equal(imported.record.themeId, 'marble');

  const bad = parseImportedReplay('not valid pgn or json 99999');
  assert.equal(bad.ok, false);

  const filename = buildReplayFilename(SAMPLE_MATCH, 'pgn');
  assert.match(filename, /^wizard-chess-2026-03-15-scholar-s-mate\.pgn$/);
});

test('computeStreakStats ignores saved in-progress replay snapshots', () => {
  const savedSnap = {
    ...SAMPLE_MATCH,
    id: 'rep_saved_1',
    result: 'draw',
    winnerColor: null,
    termination: 'saved',
  };
  const win1 = { ...SAMPLE_MATCH, id: 'm_w1', result: 'win' };
  const win2 = { ...SAMPLE_MATCH, id: 'm_w2', result: 'win' };
  const stats = computeStreakStats([savedSnap, win1, win2]);
  assert.equal(stats.currentType, 'win');
  assert.equal(stats.currentCount, 2);
  assert.equal(stats.bestWinStreak, 2);
});
