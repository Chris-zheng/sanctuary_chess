// Pure Web Audio API procedural synthesizers for carved stone impacts
// and cathedral crystal chimes. Zero external samples — 100% real-time synthesis.

export type AcousticTimbre = 'wood' | 'stone' | 'bronze' | 'steel' | 'crystal';

/**
 * Inharmonic resonant modal frequency ratios for a struck marble/granite block.
 * Higher modes decay progressively faster, yielding an authentic solid stone knock
 * rather than a synthetic single-sine thump.
 */
export const STONE_MODAL_RATIOS = [1.0, 2.32, 3.87, 5.41, 7.12] as const;

/**
 * Inharmonic glassy overtone ratios characteristic of struck quartz crystal chimes.
 */
export const CRYSTAL_PARTIAL_RATIOS = [1.0, 2.002, 2.756, 4.07, 5.404] as const;

export interface StoneImpactOptions {
  /** Relative piece weight: ~0.65 (pawn) to ~1.6 (king/rook/capture) */
  weight?: number;
  /** Overall gain multiplier [0..1.5] */
  gainScale?: number;
  /** Active material timbre */
  timbre?: AcousticTimbre;
  /** Base body formant frequency from theme profile (Hz) */
  bodyFreq?: number;
  /** Base surface click frequency from theme profile (Hz) */
  clickFreq?: number;
  /** Surface transient filter Q */
  clickQ?: number;
  /** Whether to schedule a realistic micro-settle secondary tap (+32-44ms) */
  includeMicroSettle?: boolean;
  /** Optional precomputed granular crack AudioBuffer */
  crackBuffer?: AudioBuffer | null;
  /** Optional precomputed pink friction AudioBuffer */
  noiseBuffer?: AudioBuffer | null;
}

export interface StoneImpactParams {
  subStartHz: number;
  subEndHz: number;
  subDecaySec: number;
  modalFreqs: number[];
  modalAmps: number[];
  modalDecays: number[];
  clickHz: number;
  clickQ: number;
  settleDelaySec: number | null;
}

export interface CrystalChimeOptions {
  /** Fundamental frequency in Hz (typically from the cathedral scale) */
  rootHz: number;
  /** Overall gain multiplier [0..1.5] */
  gainScale?: number;
  /** Total ring decay duration in seconds */
  durationSec?: number;
  /** Subtle detune in cents for stereo crystal beating shimmer */
  shimmerCents?: number;
  /** Brightness [0.4..1.5] controlling upper-partial prominence and glass ping */
  brightness?: number;
  /** Optional granular crack buffer for glassy striker onset transient */
  crackBuffer?: AudioBuffer | null;
}

export interface CrystalChimeParams {
  partials: Array<{
    freq: number;
    amp: number;
    decaySec: number;
    detuneCents: number;
  }>;
  pingHz: number;
  pingGain: number;
}

export interface CrystalShardBurstOptions {
  /** Base harmonic scale frequencies (Hz) */
  scale: readonly number[];
  /** Theme pitch multiplier */
  pitchScale?: number;
  /** Number of tumbling crystal/stone shards to scatter */
  count?: number;
  /** Stereo center pan [-0.7..0.7] */
  centerPan?: number;
  /** Intensity multiplier */
  gainScale?: number;
  /** Optional crack noise buffer for stone rubble taps */
  crackBuffer?: AudioBuffer | null;
  /** Factory to create spatially panned voice outputs */
  createPannedOut: (pan: number, reverbSend: number) => AudioNode;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function jitter(base: number, ratio = 0.04, rng: () => number = Math.random): number {
  return base * (1 + (rng() * 2 - 1) * ratio);
}

/**
 * Converts a chess board column (0..7) or algebraic square (e.g., "e4") into
 * a subtle stereo pan [-0.65..0.65] matching the viewer's perspective.
 */
export function squareToPan(square: string, flipped = false): number {
  if (!square || square.length < 2) return 0;
  const col = square.charCodeAt(0) - 97; // 'a' = 0 .. 'h' = 7
  if (col < 0 || col > 7) return 0;
  const visualCol = flipped ? 7 - col : col;
  return clamp(((visualCol - 3.5) / 3.5) * 0.65, -0.65, 0.65);
}

/**
 * Maps chess.js 1-letter piece codes ('p','n','b','r','q','k') to full names.
 */
export function pieceCharToType(code?: string | null): string {
  switch ((code || '').toLowerCase()) {
    case 'p':
      return 'pawn';
    case 'n':
      return 'knight';
    case 'b':
      return 'bishop';
    case 'r':
      return 'rook';
    case 'q':
      return 'queen';
    case 'k':
      return 'king';
    default:
      return 'pawn';
  }
}

/**
 * Pure parameter calculator for a physical carved-stone impact.
 * Exported separately so unit tests can assert physical frequency bounds and decays.
 */
export function buildStoneImpactParams(
  opts: StoneImpactOptions = {},
  rng: () => number = Math.random
): StoneImpactParams {
  const weight = clamp(opts.weight ?? 1.0, 0.45, 2.2);
  const timbre = opts.timbre ?? 'stone';
  const bodyFreq = clamp(opts.bodyFreq ?? 520, 180, 900);
  const clickFreq = clamp(opts.clickFreq ?? 1620, 600, 3600);
  const clickQ = clamp(opts.clickQ ?? 2.2, 0.8, 6.0);

  const invWeight = clamp(1.22 / Math.sqrt(weight), 0.68, 1.38);
  const timbreFreqMult =
    timbre === 'wood'
      ? 0.78
      : timbre === 'crystal'
        ? 1.18
        : timbre === 'bronze'
          ? 0.96
          : timbre === 'steel'
            ? 1.08
            : 1.0;

  const subStartHz = clamp(jitter(bodyFreq * 0.27 * invWeight, 0.04, rng), 70, 240);
  const subEndHz = clamp(subStartHz * (timbre === 'wood' ? 0.5 : 0.34), 32, 110);
  const subDecaySec = clamp(0.095 * Math.sqrt(weight), 0.065, 0.22);

  const baseModalHz = clamp(jitter(bodyFreq * 0.68 * invWeight * timbreFreqMult, 0.045, rng), 140, 820);
  const baseModalDecay = timbre === 'wood' ? 0.055 : timbre === 'stone' ? 0.072 : 0.088;

  const modalFreqs: number[] = [];
  const modalAmps: number[] = [];
  const modalDecays: number[] = [];

  STONE_MODAL_RATIOS.forEach((ratio, idx) => {
    const hz = clamp(jitter(baseModalHz * ratio, 0.025, rng), 90, 7400);
    // Stone has strong 1st & 2nd modes with crisp upper marble clack modes
    const ampCurve = idx === 0 ? 0.145 : idx === 1 ? 0.115 : 0.085 / (idx * 0.92);
    const decay = clamp((baseModalDecay * Math.sqrt(weight)) / (1 + idx * 0.78), 0.014, 0.16);
    modalFreqs.push(hz);
    modalAmps.push(ampCurve);
    modalDecays.push(decay);
  });

  const clickHz = clamp(jitter(clickFreq * invWeight, 0.07, rng), 650, 5200);
  const shouldSettle =
    opts.includeMicroSettle !== undefined ? opts.includeMicroSettle : weight >= 1.12;
  const settleDelaySec = shouldSettle
    ? clamp(0.032 + (weight - 0.8) * 0.014 + rng() * 0.008, 0.026, 0.056)
    : null;

  return {
    subStartHz,
    subEndHz,
    subDecaySec,
    modalFreqs,
    modalAmps,
    modalDecays,
    clickHz,
    clickQ,
    settleDelaySec,
  };
}

/**
 * Schedules a physically-inspired carved stone impact onto the provided Web Audio graph.
 * Combines:
 *  1) Sub-plinth stone thump (kinetic transfer into marble board)
 *  2) 5-mode inharmonic stone resonance bank (solid carved marble/granite clack)
 *  3) Dual-band granular grit/contact transient (crisp mineral edge impact)
 *  4) Optional subtle secondary micro-settle tap for heavy pieces
 */
export function synthesizeStoneImpact(
  ctx: BaseAudioContext,
  out: AudioNode,
  time: number,
  opts: StoneImpactOptions = {}
): StoneImpactParams {
  const gainScale = clamp(opts.gainScale ?? 1.0, 0.05, 1.8);
  const timbre = opts.timbre ?? 'stone';
  const params = buildStoneImpactParams(opts);

  // 1. Sub-plinth stone thud
  const sub = ctx.createOscillator();
  const subGain = ctx.createGain();
  sub.type = timbre === 'wood' ? 'triangle' : 'sine';
  sub.frequency.setValueAtTime(params.subStartHz, time);
  sub.frequency.exponentialRampToValueAtTime(params.subEndHz, time + params.subDecaySec);

  subGain.gain.setValueAtTime(0.0001, time);
  subGain.gain.linearRampToValueAtTime(0.3 * gainScale, time + 0.004);
  subGain.gain.exponentialRampToValueAtTime(0.0001, time + params.subDecaySec * 1.28);

  sub.connect(subGain);
  subGain.connect(out);
  sub.start(time);
  sub.stop(time + params.subDecaySec * 1.35 + 0.02);

  // 2. Inharmonic stone modal resonance bank
  params.modalFreqs.forEach((hz, idx) => {
    const modeOsc = ctx.createOscillator();
    const modeGain = ctx.createGain();
    modeOsc.type = idx === 0 && timbre === 'wood' ? 'triangle' : 'sine';
    modeOsc.frequency.setValueAtTime(hz, time);
    // Slight downward pitch relax simulates rigid stone damping on impact
    modeOsc.frequency.exponentialRampToValueAtTime(
      Math.max(40, hz * (idx === 0 ? 0.88 : 0.95)),
      time + params.modalDecays[idx]
    );

    const peak = Math.max(0.0005, params.modalAmps[idx] * gainScale);
    modeGain.gain.setValueAtTime(0.0001, time);
    modeGain.gain.linearRampToValueAtTime(peak, time + 0.0018);
    modeGain.gain.exponentialRampToValueAtTime(0.0001, time + params.modalDecays[idx]);

    modeOsc.connect(modeGain);
    modeGain.connect(out);
    modeOsc.start(time);
    modeOsc.stop(time + params.modalDecays[idx] + 0.015);
  });

  // 3. Crisp mineral contact transient (dual bandpass stone click + grit crackle)
  const transientBuf = opts.crackBuffer || opts.noiseBuffer;
  if (transientBuf) {
    // 3a. Primary high-Q marble/stone surface click
    const clickSrc = ctx.createBufferSource();
    clickSrc.buffer = transientBuf;
    const clickBp = ctx.createBiquadFilter();
    clickBp.type = 'bandpass';
    clickBp.frequency.setValueAtTime(params.clickHz, time);
    clickBp.Q.value = params.clickQ;

    const clickGain = ctx.createGain();
    clickGain.gain.setValueAtTime(0.0001, time);
    clickGain.gain.linearRampToValueAtTime(0.32 * gainScale, time + 0.0015);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.042);

    clickSrc.connect(clickBp);
    clickBp.connect(clickGain);
    clickGain.connect(out);
    const maxOffset = Math.max(0, transientBuf.duration - 0.08);
    clickSrc.start(time, Math.random() * Math.min(0.04, maxOffset), 0.055);

    // 3b. Upper stone mineral "clack" shelf (2.4–4.2 kHz) for crisp board tactile presence
    const gritSrc = ctx.createBufferSource();
    gritSrc.buffer = transientBuf;
    const gritHp = ctx.createBiquadFilter();
    gritHp.type = 'bandpass';
    gritHp.frequency.setValueAtTime(clamp(params.clickHz * 1.95, 1900, 6200), time);
    gritHp.Q.value = 1.6;

    const gritGain = ctx.createGain();
    gritGain.gain.setValueAtTime(0.0001, time);
    gritGain.gain.linearRampToValueAtTime(0.15 * gainScale, time + 0.001);
    gritGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.022);

    gritSrc.connect(gritHp);
    gritHp.connect(gritGain);
    gritGain.connect(out);
    gritSrc.start(time, Math.random() * Math.min(0.03, maxOffset), 0.03);
  }

  // 4. Subtle realistic micro-settle bounce on heavy stone pieces
  if (params.settleDelaySec !== null && gainScale >= 0.35) {
    const tSettle = time + params.settleDelaySec;
    synthesizeStoneImpact(ctx, out, tSettle, {
      ...opts,
      weight: (opts.weight ?? 1.0) * 0.68,
      gainScale: gainScale * 0.24,
      bodyFreq: (opts.bodyFreq ?? 520) * 1.14,
      includeMicroSettle: false,
    });
  }

  return params;
}

/**
 * Pure parameter calculator for a shimmering cathedral crystal chime.
 */
export function buildCrystalChimeParams(
  opts: CrystalChimeOptions,
  rng: () => number = Math.random
): CrystalChimeParams {
  const rootHz = clamp(opts.rootHz || 587.33, 180, 3200);
  const durationSec = clamp(opts.durationSec ?? 0.72, 0.16, 2.4);
  const shimmerCents = clamp(opts.shimmerCents ?? 4.2, 0, 18);
  const brightness = clamp(opts.brightness ?? 1.0, 0.35, 1.6);

  const partials: CrystalChimeParams['partials'] = [];

  CRYSTAL_PARTIAL_RATIOS.forEach((ratio, idx) => {
    const freq = clamp(jitter(rootHz * ratio, 0.006, rng), 180, 11500);
    // Fundamental & 2nd/3rd glassy partials carry crystalline shimmer
    const baseAmp =
      idx === 0
        ? 0.12
        : idx === 1
          ? 0.068 * brightness
          : idx === 2
            ? 0.044 * brightness
            : (0.026 * brightness) / (idx - 1.5);
    const decaySec = clamp(durationSec / (1 + idx * 0.58), 0.09, durationSec);

    partials.push({
      freq,
      amp: baseAmp,
      decaySec,
      detuneCents: 0,
    });

    // Add gently detuned twin on fundamental & octave for delicate quartz beating shimmer
    if (idx <= 1 && shimmerCents > 0.5) {
      partials.push({
        freq,
        amp: baseAmp * 0.52,
        decaySec: decaySec * 0.92,
        detuneCents: idx === 0 ? shimmerCents : -shimmerCents * 0.85,
      });
    }
  });

  const pingHz = clamp(rootHz * 4.5, 2200, 7800);
  const pingGain = clamp(0.055 * brightness, 0.015, 0.12);

  return { partials, pingHz, pingGain };
}

/**
 * Schedules a procedural crystal chime voice with glassy striker transient,
 * inharmonic quartz partials, and delicate stereo beating shimmer.
 */
export function synthesizeCrystalChime(
  ctx: BaseAudioContext,
  out: AudioNode,
  time: number,
  opts: CrystalChimeOptions
): CrystalChimeParams {
  const gainScale = clamp(opts.gainScale ?? 1.0, 0.05, 1.6);
  const params = buildCrystalChimeParams(opts);

  // Subtle high-pass keeps crystal chimes pristine and prevents low-mid mud
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.setValueAtTime(240, time);
  hp.connect(out);

  // 1. Glassy crystal striker ping transient
  if (opts.crackBuffer) {
    const pingSrc = ctx.createBufferSource();
    pingSrc.buffer = opts.crackBuffer;
    const pingBp = ctx.createBiquadFilter();
    pingBp.type = 'bandpass';
    pingBp.frequency.setValueAtTime(params.pingHz, time);
    pingBp.Q.value = 6.5;

    const pingGain = ctx.createGain();
    pingGain.gain.setValueAtTime(0.0001, time);
    pingGain.gain.linearRampToValueAtTime(params.pingGain * gainScale, time + 0.002);
    pingGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.022);

    pingSrc.connect(pingBp);
    pingBp.connect(pingGain);
    pingGain.connect(hp);
    const maxOffset = Math.max(0, opts.crackBuffer.duration - 0.05);
    pingSrc.start(time, Math.random() * Math.min(0.02, maxOffset), 0.032);
  }

  // 2. Shimmering crystal partials
  params.partials.forEach((p, idx) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(p.freq, time);
    if (p.detuneCents !== 0 && osc.detune) {
      osc.detune.setValueAtTime(p.detuneCents, time);
    }

    const attack = idx < 2 ? 0.0045 : 0.0025;
    const peak = Math.max(0.0004, p.amp * gainScale);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(peak, time + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, time + p.decaySec);

    osc.connect(g);
    g.connect(hp);
    osc.start(time);
    osc.stop(time + p.decaySec + 0.025);
  });

  return params;
}

/**
 * Schedules a stereo-scattered cascade of shattered crystal sparkles and tiny
 * tumbling stone rubble impacts after a dramatic piece capture.
 */
export function synthesizeCrystalShardBurst(
  ctx: BaseAudioContext,
  time: number,
  opts: CrystalShardBurstOptions
): void {
  const count = clamp(opts.count ?? 5, 2, 9);
  const scale = opts.scale.length > 0 ? opts.scale : [293.66, 369.99, 440.0, 587.33];
  const pitchScale = opts.pitchScale ?? 1.0;
  const centerPan = clamp(opts.centerPan ?? 0, -0.65, 0.65);
  const gainScale = clamp(opts.gainScale ?? 1.0, 0.1, 1.6);

  let offset = 0.055;
  for (let i = 0; i < count; i++) {
    const tShard = time + offset;
    const spread = (i % 2 === 0 ? -1 : 1) * (0.16 + Math.min(0.28, i * 0.055));
    const shardPan = clamp(centerPan + spread, -0.75, 0.75);
    const shardOut = opts.createPannedOut(shardPan, 0.42);
    const fade = 1 / (1 + i * 0.28);

    // 1. Tumbling stone pebble clack
    synthesizeStoneImpact(ctx, shardOut, tShard, {
      weight: 0.48 + (i % 3) * 0.08,
      gainScale: 0.42 * gainScale * fade,
      timbre: 'stone',
      bodyFreq: 680 + i * 115,
      clickFreq: 1950 + i * 320,
      clickQ: 3.4,
      includeMicroSettle: false,
      crackBuffer: opts.crackBuffer,
    });

    // 2. High crystalline shard chime twinkle
    const scaleNote = scale[(i * 2 + 1) % scale.length];
    const octaveMult = i >= 2 ? 4.0 : 2.0;
    synthesizeCrystalChime(ctx, shardOut, tShard + 0.006, {
      rootHz: clamp(scaleNote * octaveMult * pitchScale, 520, 3100),
      gainScale: 0.34 * gainScale * fade,
      durationSec: clamp(0.46 - i * 0.04, 0.2, 0.5),
      shimmerCents: 5.5,
      brightness: 1.15,
      crackBuffer: opts.crackBuffer,
    });

    // Decelerating physical scatter spacing (55ms -> 72ms -> 95ms...)
    offset += 0.058 + i * 0.022;
  }
}
