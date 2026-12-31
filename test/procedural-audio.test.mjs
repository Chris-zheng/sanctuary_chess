import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CRYSTAL_PARTIAL_RATIOS,
  STONE_MODAL_RATIOS,
  buildCrystalChimeParams,
  buildStoneImpactParams,
  pieceCharToType,
  squareToPan,
  synthesizeCrystalChime,
  synthesizeCrystalShardBurst,
  synthesizeStoneImpact,
} from '../src/audio/proceduralSynth.ts';

function createMockAudioContext() {
  const events = {
    oscillators: 0,
    bufferSources: 0,
    filters: 0,
    gains: 0,
    expRamps: [],
  };

  const makeParam = () => ({
    value: 0,
    setValueAtTime(v, t) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t), 'setValueAtTime must be finite');
    },
    linearRampToValueAtTime(v, t) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t), 'linearRampToValueAtTime must be finite');
    },
    exponentialRampToValueAtTime(v, t) {
      assert.ok(v > 0 && Number.isFinite(v), `exponentialRamp target must be > 0, got ${v}`);
      assert.ok(Number.isFinite(t), 'exponentialRamp time must be finite');
      events.expRamps.push({ v, t });
    },
  });

  const ctx = {
    currentTime: 0,
    sampleRate: 44100,
    createOscillator() {
      events.oscillators += 1;
      let started = null;
      let stopped = null;
      return {
        type: 'sine',
        frequency: makeParam(),
        detune: makeParam(),
        connect() {},
        start(t) {
          started = t;
        },
        stop(t) {
          stopped = t;
          assert.ok(started !== null && stopped > started, 'oscillator stop must be > start');
        },
      };
    },
    createGain() {
      events.gains += 1;
      return {
        gain: makeParam(),
        connect() {},
      };
    },
    createBiquadFilter() {
      events.filters += 1;
      return {
        type: 'lowpass',
        frequency: makeParam(),
        Q: makeParam(),
        connect() {},
      };
    },
    createBufferSource() {
      events.bufferSources += 1;
      return {
        buffer: null,
        connect() {},
        start(t, offset, dur) {
          assert.ok(Number.isFinite(t) && offset >= 0 && dur > 0);
        },
      };
    },
  };

  const fakeCrackBuffer = { duration: 0.6 };
  const dummyOut = { connect() {} };

  return { ctx, events, fakeCrackBuffer, dummyOut };
}

test('buildStoneImpactParams produces physical modal resonances with faster upper-mode decay', () => {
  const fixedRng = () => 0.5;
  const heavyRook = buildStoneImpactParams({ weight: 1.52, timbre: 'stone', bodyFreq: 520 }, fixedRng);
  const lightPawn = buildStoneImpactParams({ weight: 0.72, timbre: 'stone', bodyFreq: 520 }, fixedRng);

  assert.equal(heavyRook.modalFreqs.length, STONE_MODAL_RATIOS.length);
  assert.ok(heavyRook.subStartHz > heavyRook.subEndHz, 'sub thud must pitch downward');
  assert.ok(heavyRook.subStartHz < lightPawn.subStartHz, 'heavier rook stone pitch should be lower than pawn');
  assert.ok(
    heavyRook.modalDecays[0] > heavyRook.modalDecays[heavyRook.modalDecays.length - 1],
    'higher stone modes must decay faster than fundamental mode'
  );
  assert.ok(heavyRook.settleDelaySec !== null && heavyRook.settleDelaySec > 0.025, 'heavy pieces micro-settle');
  assert.equal(lightPawn.settleDelaySec, null, 'light pawns should not micro-settle by default');
});

test('buildCrystalChimeParams generates glassy quartz partials with detuned shimmer twins', () => {
  const fixedRng = () => 0.5;
  const params = buildCrystalChimeParams(
    { rootHz: 587.33, durationSec: 0.8, shimmerCents: 5.0, brightness: 1.1 },
    fixedRng
  );

  // 5 base partials + 2 detuned shimmer twins (fundamental & octave)
  assert.equal(params.partials.length, CRYSTAL_PARTIAL_RATIOS.length + 2);
  const detunedCount = params.partials.filter((p) => p.detuneCents !== 0).length;
  assert.equal(detunedCount, 2, 'fundamental and octave should include detuned shimmer twins');
  assert.ok(params.pingHz >= 2200, 'crystal striker ping should sit in crisp upper glass band');
});

test('synthesizeStoneImpact, synthesizeCrystalChime, and synthesizeCrystalShardBurst schedule valid Web Audio graphs', () => {
  const { ctx, events, fakeCrackBuffer, dummyOut } = createMockAudioContext();

  synthesizeStoneImpact(ctx, dummyOut, 1.0, {
    weight: 1.45,
    gainScale: 1.0,
    timbre: 'stone',
    crackBuffer: fakeCrackBuffer,
  });
  // Primary (1 sub + 5 modes) + micro-settle (1 sub + 5 modes) = 12 oscillators
  assert.equal(events.oscillators, 12);
  assert.equal(events.bufferSources, 4);

  const oscBeforeChime = events.oscillators;
  synthesizeCrystalChime(ctx, dummyOut, 2.0, {
    rootHz: 880,
    gainScale: 0.75,
    durationSec: 0.7,
    crackBuffer: fakeCrackBuffer,
  });
  assert.equal(events.oscillators - oscBeforeChime, 7);

  const pans = [];
  synthesizeCrystalShardBurst(ctx, 3.0, {
    scale: [293.66, 369.99, 440.0, 587.33],
    count: 5,
    centerPan: 0.1,
    crackBuffer: fakeCrackBuffer,
    createPannedOut: (pan) => {
      pans.push(pan);
      return dummyOut;
    },
  });
  assert.equal(pans.length, 5);
  assert.ok(pans.some((p) => p < 0.1) && pans.some((p) => p > 0.1), 'shards should scatter across stereo field');
  assert.ok(events.expRamps.length > 20);
});

test('squareToPan and pieceCharToType map board coordinates and piece codes cleanly', () => {
  assert.ok(squareToPan('a4', false) < -0.5);
  assert.ok(squareToPan('h4', false) > 0.5);
  assert.ok(squareToPan('a4', true) > 0.5);
  assert.equal(pieceCharToType('q'), 'queen');
  assert.equal(pieceCharToType('N'), 'knight');
  assert.equal(pieceCharToType('r'), 'rook');
  assert.equal(pieceCharToType(undefined), 'pawn');
});
