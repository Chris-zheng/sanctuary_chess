// Procedural Web Audio API soundscape engine for SurvivalOS Wizard Chess 3D
// Zero external audio files — 100% real-time Web Audio synthesis with:
//   - Procedural stereo cathedral hall convolution reverb + dynamics limiter
//   - Material-theme acoustic profiles (Wood, Marble, Sanctum, Qin Bronze, Red Cliffs, Arcane)
//   - Piece-specific acoustic signatures (Knight double-tap, Rook granite rumble, Bishop chime, etc.)
//   - Spatial stereo panning across board files + subtle organic pitch/timbre micro-variation
//   - Optional whisper-quiet cathedral ambience bed

export type SoundThemeId =
  | 'classic_marble'
  | 'classic_wood'
  | 'sanctum'
  | 'qin'
  | 'three_kingdoms'
  | 'arcane';

interface ThemeAcousticProfile {
  /** Base knock formant frequency (Hz) */
  bodyFreq: number;
  /** Secondary transient click frequency (Hz) */
  clickFreq: number;
  /** Filter Q for knock transient */
  clickQ: number;
  /** Overall pitch multiplier for piece resonance */
  pitchScale: number;
  /** Reverb wetness multiplier */
  reverbScale: number;
  /** Musical harmonic scale (Hz) for subtle chimes / selects / bells */
  scale: number[];
  /** Character of harmonic overtones */
  timbre: 'wood' | 'stone' | 'bronze' | 'steel' | 'crystal';
}

const THEME_PROFILES: Record<SoundThemeId, ThemeAcousticProfile> = {
  classic_wood: {
    bodyFreq: 380,
    clickFreq: 1120,
    clickQ: 1.5,
    pitchScale: 0.94,
    reverbScale: 0.65,
    scale: [293.66, 329.63, 392.0, 440.0, 523.25, 587.33],
    timbre: 'wood',
  },
  classic_marble: {
    bodyFreq: 520,
    clickFreq: 1620,
    clickQ: 2.1,
    pitchScale: 1.0,
    reverbScale: 0.88,
    scale: [293.66, 369.99, 440.0, 554.37, 587.33, 739.99],
    timbre: 'stone',
  },
  sanctum: {
    bodyFreq: 310,
    clickFreq: 1380,
    clickQ: 2.3,
    pitchScale: 0.88,
    reverbScale: 1.18,
    scale: [220.0, 293.66, 329.63, 440.0, 523.25, 659.25],
    timbre: 'stone',
  },
  qin: {
    bodyFreq: 410,
    clickFreq: 1480,
    clickQ: 2.9,
    pitchScale: 0.96,
    reverbScale: 1.05,
    // Ancient Chinese D-pentatonic bronze bell intervals (宫商角徵羽)
    scale: [293.66, 329.63, 369.99, 440.0, 493.88, 587.33],
    timbre: 'bronze',
  },
  three_kingdoms: {
    bodyFreq: 350,
    clickFreq: 1840,
    clickQ: 2.6,
    pitchScale: 0.92,
    reverbScale: 0.95,
    scale: [261.63, 293.66, 349.23, 392.0, 440.0, 523.25],
    timbre: 'steel',
  },
  arcane: {
    bodyFreq: 560,
    clickFreq: 2150,
    clickQ: 3.1,
    pitchScale: 1.08,
    reverbScale: 1.25,
    scale: [329.63, 392.0, 493.88, 587.33, 739.99, 880.0],
    timbre: 'crystal',
  },
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function jitter(base: number, ratio = 0.045): number {
  return base * (1 + (Math.random() * 2 - 1) * ratio);
}

class WizardAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private dryBus: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbWetGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private crackBuffer: AudioBuffer | null = null;

  // Cathedral ambient bed nodes
  private ambienceGain: GainNode | null = null;
  private ambienceNodesStarted = false;
  private ambienceEnabled = false;

  private enabled = true;
  private volume = 0.7;
  private themeId: SoundThemeId = 'classic_marble';
  private moveToneStep = 0;
  private lowTimeTickToggle = false;

  constructor() {
    try {
      const savedEnabled = localStorage.getItem('wizard_chess_audio_enabled');
      if (savedEnabled !== null) this.enabled = savedEnabled === 'true';
      // Ambience is a background bed, not feedback: opt-in rather than opt-out.
    const savedAmb = localStorage.getItem('wizard_chess_audio_ambience');
      if (savedAmb !== null) this.ambienceEnabled = savedAmb === 'true';
      const savedVol = localStorage.getItem('wizard_chess_audio_volume');
      if (savedVol !== null) {
        const parsed = parseFloat(savedVol);
        if (!Number.isNaN(parsed)) this.volume = clamp(parsed, 0, 1);
      }
    } catch {
      // ignore storage errors
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        this.syncAmbienceLevel();
      });
    }
  }

  private getProfile(): ThemeAcousticProfile {
    return THEME_PROFILES[this.themeId] || THEME_PROFILES.classic_marble;
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Master dynamics compressor keeps intense capture/checkmate layers rich without clipping
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 4.5;
      comp.attack.value = 0.005;
      comp.release.value = 0.16;

      const master = ctx.createGain();
      master.gain.value = this.volume;

      const dry = ctx.createGain();
      dry.gain.value = 1.0;

      const revSend = ctx.createGain();
      revSend.gain.value = 1.0;

      const convolver = ctx.createConvolver();
      convolver.buffer = this.createCathedralImpulse(ctx, 1.85);

      // Warm lowpass on reverb return so reflections feel like stone & wood, not metallic hiss
      const revTone = ctx.createBiquadFilter();
      revTone.type = 'lowpass';
      revTone.frequency.value = 3400;

      const revWet = ctx.createGain();
      revWet.gain.value = 0.34;

      dry.connect(comp);
      revSend.connect(convolver);
      convolver.connect(revTone);
      revTone.connect(revWet);
      revWet.connect(comp);

      comp.connect(master);
      master.connect(ctx.destination);

      this.compressor = comp;
      this.masterGain = master;
      this.dryBus = dry;
      this.reverbSend = revSend;
      this.reverbNode = convolver;
      this.reverbWetGain = revWet;

      this.createNoiseBuffers(ctx);
      this.startAmbienceBed(ctx);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.syncAmbienceLevel();
    return this.ctx;
  }

  private createCathedralImpulse(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const impulse = ctx.createBuffer(2, length, sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / sampleRate;
        const progress = i / length;
        // Early stone reflections (12ms–65ms) + smooth exponential hall tail
        const env = Math.pow(1 - progress, 2.75);
        const earlyBoost = t < 0.065 && (i % (ch === 0 ? 521 : 613) < 18) ? 1.8 : 1.0;
        const raw = (Math.random() * 2 - 1) * env * earlyBoost;
        // Progressive high-frequency air absorption
        const alpha = clamp(0.42 - progress * 0.3, 0.08, 0.45);
        lp += alpha * (raw - lp);
        data[i] = lp * 0.55;
      }
    }
    return impulse;
  }

  private createNoiseBuffers(ctx: AudioContext) {
    const sampleRate = ctx.sampleRate;

    // 1. Warm pink stone/wood friction buffer (2.4s)
    const length = Math.floor(sampleRate * 2.4);
    const pink = ctx.createBuffer(1, length, sampleRate);
    const pData = pink.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      pData[i] = (b0 + b1 + b2 + white * 0.1848) * 0.16;
    }
    this.noiseBuffer = pink;

    // 2. Crisp granular impact/crack transient buffer (0.6s)
    const cLen = Math.floor(sampleRate * 0.6);
    const crack = ctx.createBuffer(1, cLen, sampleRate);
    const cData = crack.getChannelData(0);
    for (let i = 0; i < cLen; i++) {
      const env = Math.exp(-i / (sampleRate * 0.12));
      const spike = Math.random() < 0.03 ? 1.8 : 1.0;
      cData[i] = (Math.random() * 2 - 1) * env * spike * 0.45;
    }
    this.crackBuffer = crack;
  }

  private startAmbienceBed(ctx: AudioContext) {
    if (this.ambienceNodesStarted || !this.dryBus || !this.noiseBuffer) return;
    this.ambienceNodesStarted = true;

    const ambGain = ctx.createGain();
    ambGain.gain.value = 0.0001;
    this.ambienceGain = ambGain;

    // Soft cathedral air breeze (looping pink noise heavily low-passed)
    const air = ctx.createBufferSource();
    air.buffer = this.noiseBuffer;
    air.loop = true;

    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'bandpass';
    airFilter.frequency.value = 210;
    airFilter.Q.value = 0.7;

    const airLevel = ctx.createGain();
    airLevel.gain.value = 0.095;

    // Ultra-subtle breathing cathedral harmonic pad (D2 + A2 warm low sine/triangle)
    const drone1 = ctx.createOscillator();
    const drone2 = ctx.createOscillator();
    drone1.type = 'sine';
    drone2.type = 'triangle';
    drone1.frequency.value = 73.42; // D2
    drone2.frequency.value = 110.0; // A2

    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 220;

    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.022;

    // Slow LFO gently modulates filter cutoff so the cathedral feels alive, never static
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = 0.085;
    lfoGain.gain.value = 55;
    lfo.connect(lfoGain);
    lfoGain.connect(droneFilter.frequency);

    air.connect(airFilter);
    airFilter.connect(airLevel);
    airLevel.connect(ambGain);

    drone1.connect(droneFilter);
    drone2.connect(droneFilter);
    droneFilter.connect(droneGain);
    droneGain.connect(ambGain);

    ambGain.connect(this.dryBus);

    air.start();
    drone1.start();
    drone2.start();
    lfo.start();
  }

  private syncAmbienceLevel() {
    if (!this.ambienceGain || !this.ctx) return;
    const hidden = typeof document !== 'undefined' && document.hidden;
    const target = this.enabled && this.ambienceEnabled && !hidden ? 0.55 : 0.0001;
    this.ambienceGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.35);
  }

  /**
   * Creates a routed voice output node with optional stereo pan [-1..1] and
   * cathedral reverb send amount [0..1], automatically scaled by active theme.
   */
  private createVoiceOut(ctx: AudioContext, pan = 0, reverbSendAmount = 0.25): GainNode {
    const input = ctx.createGain();
    input.gain.value = 1.0;

    const safePan = clamp(pan, -0.75, 0.75);
    let spatialOut: AudioNode = input;
    if (typeof ctx.createStereoPanner === 'function' && Math.abs(safePan) > 0.005) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = safePan;
      input.connect(panner);
      spatialOut = panner;
    }

    if (this.dryBus) {
      spatialOut.connect(this.dryBus);
    }
    if (this.reverbSend && reverbSendAmount > 0.001) {
      const sendGain = ctx.createGain();
      sendGain.gain.value = clamp(reverbSendAmount * this.getProfile().reverbScale, 0, 1.2);
      spatialOut.connect(sendGain);
      sendGain.connect(this.reverbSend);
    }
    return input;
  }

  public unlock() {
    if (this.enabled) {
      this.ensureContext();
    }
  }

  /**
   * Unlocks Web Audio on the first user gesture anywhere in the window so
   * AudioContext never remains suspended.
   */
  public unlockOnFirstGesture() {
    if (typeof window === 'undefined') return;

    const handler = () => {
      this.unlock();
      window.removeEventListener('pointerdown', handler, true);
      window.removeEventListener('keydown', handler, true);
    };

    window.addEventListener('pointerdown', handler, true);
    window.addEventListener('keydown', handler, true);
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public isAmbienceEnabled(): boolean {
    return this.ambienceEnabled;
  }

  public getVolume(): number {
    return this.volume;
  }

  public setTheme(themeId: string) {
    if (themeId in THEME_PROFILES) {
      this.themeId = themeId as SoundThemeId;
    } else {
      this.themeId = 'classic_marble';
    }
  }

  public setEnabled(val: boolean) {
    this.enabled = Boolean(val);
    try {
      localStorage.setItem('wizard_chess_audio_enabled', String(this.enabled));
    } catch {
      // ignore
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.enabled ? this.volume : 0,
        this.ctx.currentTime,
        0.025
      );
    }
    if (this.enabled) {
      this.ensureContext();
    }
    this.syncAmbienceLevel();
  }

  public setAmbienceEnabled(val: boolean) {
    this.ambienceEnabled = Boolean(val);
    try {
      localStorage.setItem('wizard_chess_audio_ambience', String(this.ambienceEnabled));
    } catch {
      // ignore
    }
    if (this.enabled && this.ambienceEnabled) {
      this.ensureContext();
    }
    this.syncAmbienceLevel();
  }

  public setVolume(vol: number) {
    this.volume = clamp(vol, 0, 1);
    try {
      localStorage.setItem('wizard_chess_audio_volume', String(this.volume));
    } catch {
      // ignore
    }
    if (this.masterGain && this.ctx && this.enabled) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  /** Helper: plays a short tactile material knock (wood / stone / bronze / crystal) */
  private scheduleMaterialKnock(
    ctx: AudioContext,
    out: AudioNode,
    time: number,
    weight = 1.0,
    gainScale = 1.0
  ) {
    const prof = this.getProfile();
    const invWeight = clamp(1.25 / Math.sqrt(Math.max(0.4, weight)), 0.72, 1.35);

    // 1. Resonant body thump (wood hollow or marble sub-impact)
    const body = ctx.createOscillator();
    const bGain = ctx.createGain();
    body.type = prof.timbre === 'wood' ? 'triangle' : 'sine';
    const startHz = jitter(prof.bodyFreq * 0.36 * invWeight, 0.05);
    const endHz = Math.max(36, startHz * (prof.timbre === 'wood' ? 0.52 : 0.35));
    body.frequency.setValueAtTime(startHz, time);
    body.frequency.exponentialRampToValueAtTime(endHz, time + 0.11 * Math.sqrt(weight));

    bGain.gain.setValueAtTime(0.0001, time);
    bGain.gain.linearRampToValueAtTime(0.28 * gainScale, time + 0.006);
    bGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.14 * Math.sqrt(weight));

    body.connect(bGain);
    bGain.connect(out);
    body.start(time);
    body.stop(time + 0.18 * Math.sqrt(weight));

    // 2. Mid-body wooden/stone formant knock
    const formant = ctx.createOscillator();
    const fGain = ctx.createGain();
    formant.type = 'sine';
    const fHz = jitter(prof.bodyFreq * invWeight, 0.06);
    formant.frequency.setValueAtTime(fHz, time);
    formant.frequency.exponentialRampToValueAtTime(fHz * 0.76, time + 0.055);
    fGain.gain.setValueAtTime(0.0001, time);
    fGain.gain.linearRampToValueAtTime(
      (prof.timbre === 'wood' ? 0.16 : 0.1) * gainScale,
      time + 0.003
    );
    fGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.068);
    formant.connect(fGain);
    fGain.connect(out);
    formant.start(time);
    formant.stop(time + 0.08);

    // 3. Crisp surface contact transient click
    if (this.crackBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.crackBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = jitter(prof.clickFreq * invWeight, 0.08);
      bp.Q.value = prof.clickQ;

      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.0001, time);
      cGain.gain.linearRampToValueAtTime(0.26 * gainScale, time + 0.002);
      cGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.048);

      src.connect(bp);
      bp.connect(cGain);
      cGain.connect(out);
      src.start(time, Math.random() * 0.04, 0.06);
    }

    // 4. Theme-distinct harmonic shimmer (bronze bell / crystal ping / steel ring)
    if (prof.timbre === 'bronze' || prof.timbre === 'crystal' || prof.timbre === 'steel') {
      const ring = ctx.createOscillator();
      const rGain = ctx.createGain();
      ring.type = prof.timbre === 'bronze' ? 'triangle' : 'sine';
      const note = prof.scale[(this.moveToneStep++) % prof.scale.length];
      const mult = prof.timbre === 'crystal' ? 2.0 : prof.timbre === 'bronze' ? 1.5 : 1.25;
      ring.frequency.setValueAtTime(jitter(note * mult, 0.02), time);
      rGain.gain.setValueAtTime(0.0001, time);
      rGain.gain.linearRampToValueAtTime(0.042 * gainScale, time + 0.008);
      rGain.gain.exponentialRampToValueAtTime(0.0001, time + (prof.timbre === 'bronze' ? 0.34 : 0.24));
      ring.connect(rGain);
      rGain.connect(out);
      ring.start(time);
      ring.stop(time + 0.38);
    }
  }

  // Piece-aware crystalline / tactile pick-up when selecting a piece
  public playSelect(pieceType = 'pawn', pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const prof = this.getProfile();
    const out = this.createVoiceOut(ctx, pan, 0.28);

    const degreeByPiece: Record<string, number> = {
      pawn: 2,
      knight: 3,
      bishop: 4,
      rook: 0,
      queen: 5,
      king: 1,
    };
    const baseIdx = degreeByPiece[pieceType] ?? 2;
    const root = jitter(prof.scale[baseIdx % prof.scale.length] * prof.pitchScale, 0.02);

    // Subtle physical fingertip lift click
    this.scheduleMaterialKnock(ctx, out, now, 0.55, 0.32);

    // Warm harmonic pick-up duo
    const ratios = pieceType === 'queen' || pieceType === 'bishop' ? [1, 1.5, 2] : [1, 1.5];
    ratios.forEach((ratio, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = prof.timbre === 'wood' ? 'triangle' : 'sine';
      const t0 = now + idx * 0.022;
      osc.frequency.setValueAtTime(root * ratio, t0);
      osc.frequency.exponentialRampToValueAtTime(root * ratio * 1.012, t0 + 0.22);

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(0.055 / (idx + 1), t0 + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.24);

      osc.connect(gain);
      gain.connect(out);
      osc.start(t0);
      osc.stop(t0 + 0.26);
    });
  }

  // Soft muted double-tap for illegal/blocked square clicks (never harsh)
  public playInvalidMove(pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createVoiceOut(ctx, pan, 0.14);

    [0, 0.075].forEach((offset, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 0 ? 185 : 148, now + offset);
      osc.frequency.exponentialRampToValueAtTime(92, now + offset + 0.06);
      g.gain.setValueAtTime(0.0001, now + offset);
      g.gain.linearRampToValueAtTime(0.09, now + offset + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.065);
      osc.connect(g);
      g.connect(out);
      osc.start(now + offset);
      osc.stop(now + offset + 0.075);
    });
  }

  // Piece-distinct motion audio (Knight leap, Rook stone rumble, Bishop airy glide, Queen sweep, etc.)
  public playMoveStart(pieceType = 'pawn', durationSec = 0.7, pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const prof = this.getProfile();
    const dur = clamp(durationSec * 0.86, 0.28, 1.05);
    const out = this.createVoiceOut(ctx, pan, 0.34);

    if (pieceType === 'knight') {
      // Knight: agile upward leap whoosh + brief air swoosh instead of dragging stone
      const air = ctx.createBufferSource();
      air.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(340, now);
      bp.frequency.exponentialRampToValueAtTime(1180, now + dur * 0.45);
      bp.frequency.exponentialRampToValueAtTime(420, now + dur);
      bp.Q.value = 2.6;

      const aGain = ctx.createGain();
      aGain.gain.setValueAtTime(0.0001, now);
      aGain.gain.linearRampToValueAtTime(0.18, now + dur * 0.22);
      aGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      air.connect(bp);
      bp.connect(aGain);
      aGain.connect(out);
      air.start(now, Math.random() * 0.8, dur + 0.04);

      // Subtle spring launch knock
      this.scheduleMaterialKnock(ctx, out, now, 0.65, 0.45);
      return;
    }

    // Ground slide friction tailored by piece mass & theme material
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';

    const baseSlideFreq =
      pieceType === 'rook'
        ? 175
        : pieceType === 'king'
        ? 215
        : pieceType === 'queen'
        ? 290
        : pieceType === 'bishop'
        ? 440
        : 330;
    const themeFreqMult = prof.timbre === 'wood' ? 0.82 : prof.timbre === 'crystal' ? 1.25 : 1.0;
    const f0 = jitter(baseSlideFreq * themeFreqMult, 0.06);
    filter.frequency.setValueAtTime(f0, now);
    filter.frequency.linearRampToValueAtTime(f0 * 1.48, now + dur * 0.48);
    filter.frequency.linearRampToValueAtTime(f0 * 0.78, now + dur);
    filter.Q.value = pieceType === 'rook' ? 1.2 : pieceType === 'bishop' ? 2.8 : 1.8;

    const slideAmp =
      pieceType === 'rook' ? 0.26 : pieceType === 'king' ? 0.22 : pieceType === 'pawn' ? 0.14 : 0.19;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(slideAmp, now + 0.07);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(out);
    noise.start(now, Math.random() * 1.1, dur + 0.05);

    // Extra deep sub-rumble for Rook's heavy stone chariot
    if (pieceType === 'rook') {
      const sub = ctx.createOscillator();
      const sGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(72, now);
      sub.frequency.linearRampToValueAtTime(54, now + dur);
      sGain.gain.setValueAtTime(0.0001, now);
      sGain.gain.linearRampToValueAtTime(0.11, now + 0.08);
      sGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      sub.connect(sGain);
      sGain.connect(out);
      sub.start(now);
      sub.stop(now + dur + 0.04);
    }

    // Subtle piece-specific harmonic glide (very restrained so it enhances, never annoys)
    const rootByPiece: Record<string, number> = {
      pawn: prof.scale[1],
      bishop: prof.scale[3],
      rook: prof.scale[0] * 0.75,
      queen: prof.scale[4],
      king: prof.scale[0],
    };
    const root = jitter((rootByPiece[pieceType] || prof.scale[2]) * prof.pitchScale, 0.025);

    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc.type = prof.timbre === 'wood' ? 'sine' : 'triangle';
    osc2.type = 'sine';
    osc.frequency.setValueAtTime(root, now);
    osc.frequency.exponentialRampToValueAtTime(root * 1.14, now + dur * 0.65);
    osc2.frequency.setValueAtTime(root * 1.5, now);
    osc2.frequency.exponentialRampToValueAtTime(root * 1.68, now + dur * 0.65);

    const mFilter = ctx.createBiquadFilter();
    mFilter.type = 'lowpass';
    mFilter.frequency.setValueAtTime(750, now);
    mFilter.frequency.exponentialRampToValueAtTime(1900, now + dur * 0.42);
    mFilter.frequency.exponentialRampToValueAtTime(520, now + dur);

    const mGain = ctx.createGain();
    const shimmerLevel =
      pieceType === 'queen' || pieceType === 'bishop' ? 0.045 : pieceType === 'pawn' ? 0.024 : 0.032;
    mGain.gain.setValueAtTime(0.0001, now);
    mGain.gain.linearRampToValueAtTime(shimmerLevel, now + 0.08);
    mGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(mFilter);
    osc2.connect(mFilter);
    mFilter.connect(mGain);
    mGain.connect(out);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + dur + 0.04);
    osc2.stop(now + dur + 0.04);
  }

  // Tactile landing signature: Knight double-tap hoof, Rook heavy drop, Pawn crisp clack
  public playMoveLand(pieceType = 'pawn', pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createVoiceOut(ctx, pan, pieceType === 'rook' || pieceType === 'queen' ? 0.34 : 0.24);

    if (pieceType === 'knight') {
      // Iconic two-beat hoof-step landing
      this.scheduleMaterialKnock(ctx, out, now, 0.78, 0.65);
      this.scheduleMaterialKnock(ctx, out, now + 0.062, 1.18, 1.05);
      return;
    }

    const weightMap: Record<string, number> = {
      pawn: 0.72,
      bishop: 0.95,
      knight: 1.05,
      rook: 1.48,
      queen: 1.32,
      king: 1.55,
    };
    const weight = weightMap[pieceType] ?? 0.9;
    this.scheduleMaterialKnock(ctx, out, now, weight, 1.0);

    // Extra dignified resonant overtone for Queen / King / Rook landings
    if (pieceType === 'queen' || pieceType === 'king' || pieceType === 'rook') {
      const prof = this.getProfile();
      const bell = ctx.createOscillator();
      const bGain = ctx.createGain();
      bell.type = 'sine';
      const f =
        pieceType === 'queen'
          ? prof.scale[4]
          : pieceType === 'king'
          ? prof.scale[0]
          : prof.scale[0] * 0.75;
      bell.frequency.setValueAtTime(jitter(f * prof.pitchScale, 0.02), now);
      bGain.gain.setValueAtTime(0.0001, now);
      bGain.gain.linearRampToValueAtTime(0.036, now + 0.01);
      bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
      bell.connect(bGain);
      bGain.connect(out);
      bell.start(now);
      bell.stop(now + 0.35);
    }
  }

  // Piece-aware weapon swing before capture contact
  public playAttackSwing(attackerType = 'pawn', pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const prof = this.getProfile();
    const out = this.createVoiceOut(ctx, pan, 0.35);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    const isHeavy = attackerType === 'rook' || attackerType === 'king';
    const isArcane = attackerType === 'bishop' || attackerType === 'queen';

    bp.frequency.setValueAtTime(isHeavy ? 220 : 380, now);
    bp.frequency.exponentialRampToValueAtTime(isHeavy ? 960 : isArcane ? 2250 : 1750, now + 0.16);
    bp.frequency.exponentialRampToValueAtTime(360, now + 0.32);
    bp.Q.value = isArcane ? 3.2 : 2.1;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.3, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(out);
    src.start(now, Math.random() * 0.6, 0.38);

    // Metallic/arcane draw-ring accent
    if (isArcane || prof.timbre === 'steel' || prof.timbre === 'bronze') {
      const zing = ctx.createOscillator();
      const zGain = ctx.createGain();
      zing.type = isArcane ? 'sine' : 'triangle';
      const f = isArcane ? 680 : 1240;
      zing.frequency.setValueAtTime(jitter(f, 0.05), now + 0.04);
      zing.frequency.exponentialRampToValueAtTime(f * 1.45, now + 0.22);
      zGain.gain.setValueAtTime(0.0001, now + 0.04);
      zGain.gain.linearRampToValueAtTime(0.048, now + 0.11);
      zGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
      zing.connect(zGain);
      zGain.connect(out);
      zing.start(now + 0.04);
      zing.stop(now + 0.28);
    }
  }

  // Stage 1 capture strike (hit-stop contact crack & blade clash)
  public playCaptureContact(attackerType = 'pawn', victimType = 'pawn', pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createVoiceOut(ctx, pan, 0.38);
    const isMajor = victimType === 'queen' || victimType === 'rook';

    // Crisp impact snap
    this.scheduleMaterialKnock(ctx, out, now, isMajor ? 1.5 : 1.05, 1.15);

    // High steel/crystal clash overtones
    const clashFreqs =
      attackerType === 'queen' || attackerType === 'bishop'
        ? [1046.5, 1568, 2349]
        : [920, 1410, 2120];
    clashFreqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const hz = jitter(f, 0.05);
      osc.frequency.setValueAtTime(hz, now);
      osc.frequency.exponentialRampToValueAtTime(hz * 0.91, now + 0.15);
      g.gain.setValueAtTime(0.075 / (idx + 1), now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.18);
    });
  }

  // Stage 2 dramatic shatter scaled to captured piece rank
  public playCaptureImpact(victimType = 'pawn', pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const prof = this.getProfile();
    const isQueen = victimType === 'queen';
    const isHeavy = isQueen || victimType === 'rook';
    const out = this.createVoiceOut(ctx, pan, isQueen ? 0.65 : isHeavy ? 0.5 : 0.38);

    // 1. Sub-bass shockwave boom (dramatically deeper for Queen/Rook captures)
    const boom = ctx.createOscillator();
    const bGain = ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(isQueen ? 150 : isHeavy ? 132 : 122, now);
    boom.frequency.exponentialRampToValueAtTime(isQueen ? 24 : 32, now + (isQueen ? 0.56 : 0.36));
    bGain.gain.setValueAtTime(isQueen ? 0.52 : isHeavy ? 0.42 : 0.34, now);
    bGain.gain.exponentialRampToValueAtTime(0.0001, now + (isQueen ? 0.62 : 0.42));
    boom.connect(bGain);
    bGain.connect(out);
    boom.start(now);
    boom.stop(now + 0.66);

    // 2. Material shatter crackle burst
    if (this.noiseBuffer) {
      const burst = ctx.createBufferSource();
      burst.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(prof.timbre === 'wood' ? 2200 : 3600, now);
      lp.frequency.exponentialRampToValueAtTime(360, now + (isQueen ? 0.68 : 0.46));

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(isQueen ? 0.54 : 0.44, now);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + (isQueen ? 0.72 : 0.5));

      burst.connect(lp);
      lp.connect(nGain);
      nGain.connect(out);
      burst.start(now, Math.random() * 0.4, 0.76);

      // Stereo-scattered falling rubble/wood/crystal shards
      const shardOffsets = isQueen
        ? [0.1, 0.17, 0.25, 0.34, 0.44, 0.56]
        : [0.11, 0.21, 0.32, 0.43];
      shardOffsets.forEach((offset, i) => {
        const shardPan = clamp(pan + (i % 2 === 0 ? -0.22 : 0.22), -0.7, 0.7);
        const shardOut = this.createVoiceOut(ctx, shardPan, 0.3);
        const shard = ctx.createBufferSource();
        shard.buffer = this.crackBuffer || this.noiseBuffer!;
        const sBp = ctx.createBiquadFilter();
        sBp.type = 'bandpass';
        sBp.frequency.value = jitter(
          (prof.timbre === 'wood' ? 980 : 1480) + i * 360,
          0.12
        );
        sBp.Q.value = prof.timbre === 'crystal' ? 5.0 : 3.0;
        const sGain = ctx.createGain();
        sGain.gain.setValueAtTime(0.16 / (1 + i * 0.32), now + offset);
        sGain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.085);
        shard.connect(sBp);
        sBp.connect(sGain);
        sGain.connect(shardOut);
        shard.start(now + offset, Math.random() * 0.12, 0.1);
      });
    }

    // 3. Dramatic harmonic resonance burst on major captures
    const chord = isQueen
      ? [220, 329.63, 440, 659.25, 880]
      : [prof.scale[0] * 2, prof.scale[2] * 2, prof.scale[4] * 2];
    chord.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = isQueen && i < 2 ? 'sawtooth' : 'triangle';
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = isQueen ? 1900 : 1500;
      const hz = jitter(freq, 0.03);
      osc.frequency.setValueAtTime(hz, now);
      osc.frequency.exponentialRampToValueAtTime(hz * 0.93, now + (isQueen ? 0.55 : 0.26));
      g.gain.setValueAtTime((isQueen ? 0.08 : 0.065) / (1 + i * 0.45), now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + (isQueen ? 0.62 : 0.3));
      osc.connect(lp);
      lp.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + (isQueen ? 0.66 : 0.34));
    });
  }

  // Coordinated dual-piece stone fortress shift + noble fifth cadence on Castling
  public playCastle(pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createVoiceOut(ctx, pan, 0.48);

    // Dual staggered tactile landings (King + Rook)
    this.scheduleMaterialKnock(ctx, out, now + 0.12, 1.35, 0.85);
    this.scheduleMaterialKnock(ctx, out, now + 0.3, 1.5, 1.0);

    // Regal ascending fifth resonance
    const notes = [196.0, 293.66, 392.0, 587.33];
    notes.forEach((f, idx) => {
      const t = now + idx * 0.07;
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'triangle';
      lp.type = 'lowpass';
      lp.frequency.value = 1600;
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.085, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.65);
      osc.connect(lp);
      lp.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.7);
    });
  }

  // Cathedral bronze bell on Check — tense undertone if player's king is threatened
  public playCheck(isPlayerInCheck = true) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createVoiceOut(ctx, 0, 0.62);

    // Authentic bronze bell inharmonic partials + subtle beating pair
    const partials = isPlayerInCheck
      ? [
          { f: 220.0, a: 0.16, d: 1.15 },
          { f: 221.6, a: 0.1, d: 1.05 }, // warm cathedral beating
          { f: 311.13, a: 0.09, d: 0.85 }, // tense minor-3rd / tritone color
          { f: 440.0, a: 0.09, d: 0.72 },
          { f: 622.25, a: 0.06, d: 0.52 },
          { f: 880.0, a: 0.045, d: 0.4 },
        ]
      : [
          { f: 246.94, a: 0.15, d: 1.05 },
          { f: 369.99, a: 0.1, d: 0.82 }, // heroic fifth
          { f: 493.88, a: 0.09, d: 0.68 },
          { f: 739.99, a: 0.06, d: 0.48 },
        ];

    // Bronze striker knock transient
    this.scheduleMaterialKnock(ctx, out, now, 1.3, 0.55);

    partials.forEach((p) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.f, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(p.a, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + p.d);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + p.d + 0.06);
    });
  }

  // Radiant celestial harp arpeggio + choir pad bloom on Pawn Promotion
  public playPromotion(pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createVoiceOut(ctx, pan, 0.65);

    const harp = [293.66, 369.99, 440.0, 587.33, 739.99, 880.0, 1174.66];
    harp.forEach((f, idx) => {
      const t = now + idx * 0.055;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx < 3 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.11, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.92);
      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.96);
    });

    // Warm harmonic pad swell underneath
    [293.66, 440.0, 587.33].forEach((f) => {
      const pad = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const pg = ctx.createGain();
      pad.type = 'sawtooth';
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(420, now);
      lp.frequency.exponentialRampToValueAtTime(1400, now + 0.45);
      lp.frequency.exponentialRampToValueAtTime(600, now + 1.3);
      pad.frequency.setValueAtTime(f, now);
      pg.gain.setValueAtTime(0.0001, now);
      pg.gain.linearRampToValueAtTime(0.032, now + 0.22);
      pg.gain.exponentialRampToValueAtTime(0.0001, now + 1.35);
      pad.connect(lp);
      lp.connect(pg);
      pg.connect(out);
      pad.start(now);
      pad.stop(now + 1.4);
    });
  }

  // Ceremonial match-start resonance (warm gong + soft cathedral fifth)
  public playMatchStart() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createVoiceOut(ctx, 0, 0.58);

    const notes = [
      { f: 146.83, a: 0.12, d: 1.35, t: 0 },
      { f: 220.0, a: 0.085, d: 1.15, t: 0.04 },
      { f: 293.66, a: 0.075, d: 1.05, t: 0.09 },
      { f: 440.0, a: 0.045, d: 0.9, t: 0.14 },
    ];
    notes.forEach((n) => {
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = n.f < 200 ? 'triangle' : 'sine';
      lp.type = 'lowpass';
      lp.frequency.value = 1200;
      osc.frequency.setValueAtTime(n.f, now + n.t);
      g.gain.setValueAtTime(0.0001, now + n.t);
      g.gain.linearRampToValueAtTime(n.a, now + n.t + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
      osc.connect(lp);
      lp.connect(g);
      g.connect(out);
      osc.start(now + n.t);
      osc.stop(now + n.t + n.d + 0.06);
    });
  }

  // Calm suspended cathedral resolution for Stalemate / Draw
  public playDraw() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createVoiceOut(ctx, 0, 0.62);
    const notes = [
      { f: 146.83, t: 0.0 },
      { f: 220.0, t: 0.08 },
      { f: 293.66, t: 0.16 },
      { f: 392.0, t: 0.24 }, // G4 sus4 -> calm neutral poise
      { f: 440.0, t: 0.34 },
    ];
    notes.forEach((n) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n.f, now + n.t);
      g.gain.setValueAtTime(0.0001, now + n.t);
      g.gain.linearRampToValueAtTime(0.07, now + n.t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, now + n.t + 1.75);
      osc.connect(g);
      g.connect(out);
      osc.start(now + n.t);
      osc.stop(now + n.t + 1.82);
    });
  }

  // Multi-voiced Gothic organ + timpani + bell resolution on Checkmate
  public playCheckmate(playerWon: boolean) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createVoiceOut(ctx, 0, 0.72);

    // Timpani roll/boom accent
    const timpani = ctx.createOscillator();
    const tGain = ctx.createGain();
    timpani.type = 'sine';
    timpani.frequency.setValueAtTime(playerWon ? 110 : 88, now);
    timpani.frequency.exponentialRampToValueAtTime(playerWon ? 55 : 41.2, now + 0.55);
    tGain.gain.setValueAtTime(0.0001, now);
    tGain.gain.linearRampToValueAtTime(0.32, now + 0.015);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.75);
    timpani.connect(tGain);
    tGain.connect(out);
    timpani.start(now);
    timpani.stop(now + 0.8);

    const freqs = playerWon
      ? [146.83, 220.0, 293.66, 369.99, 440.0, 587.33, 739.99] // D Major triumph
      : [146.83, 220.0, 293.66, 349.23, 440.0, 523.25]; // D Minor solemn requiem

    freqs.forEach((f, idx) => {
      const t = now + idx * (playerWon ? 0.065 : 0.095);
      const osc = ctx.createOscillator();
      const detuneOsc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const g = ctx.createGain();

      osc.type = idx < 2 ? 'sawtooth' : 'triangle';
      detuneOsc.type = 'sine';
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(playerWon ? 1550 : 980, t);
      lp.frequency.exponentialRampToValueAtTime(520, t + 2.3);

      osc.frequency.setValueAtTime(f, t);
      detuneOsc.frequency.setValueAtTime(f * 1.003, t); // rich pipe-organ chorus warmth

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(idx < 2 ? 0.075 : 0.065, t + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.45);

      osc.connect(lp);
      detuneOsc.connect(lp);
      lp.connect(g);
      g.connect(out);
      osc.start(t);
      detuneOsc.start(t);
      osc.stop(t + 2.55);
      detuneOsc.stop(t + 2.55);
    });
  }

  // Alternating mechanical bronze escapement tick-tock for low-time warning (< 10s)
  public playLowTimeTick(secondsLeft = 8) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createVoiceOut(ctx, 0, 0.16);
    this.lowTimeTickToggle = !this.lowTimeTickToggle;
    const urgent = secondsLeft <= 5;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    const baseHz = this.lowTimeTickToggle ? (urgent ? 1320 : 1140) : urgent ? 1040 : 920;
    osc.frequency.setValueAtTime(baseHz, now);
    osc.frequency.exponentialRampToValueAtTime(baseHz * 0.48, now + 0.042);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(urgent ? 0.13 : 0.095, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  // Heraldic brass + bell fanfare when hanging a new crest on the Cathedral Trophy Wall
  public playBadgeUnlock() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createVoiceOut(ctx, 0, 0.64);

    const fanfare = [
      { f: 392.0, t: 0.0, d: 0.44 },
      { f: 493.88, t: 0.1, d: 0.44 },
      { f: 587.33, t: 0.2, d: 0.52 },
      { f: 783.99, t: 0.32, d: 1.25 },
      { f: 1174.66, t: 0.42, d: 1.05 },
    ];
    fanfare.forEach((n, idx) => {
      const osc = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const g = ctx.createGain();
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = idx >= 3 ? 2800 : 1850;

      osc.type = idx < 3 ? 'sawtooth' : 'triangle';
      harmonic.type = 'sine';
      osc.frequency.setValueAtTime(n.f, now + n.t);
      harmonic.frequency.setValueAtTime(n.f * 2, now + n.t);

      g.gain.setValueAtTime(0.0001, now + n.t);
      g.gain.linearRampToValueAtTime(idx === 3 ? 0.12 : 0.08, now + n.t + 0.024);
      g.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);

      osc.connect(lp);
      harmonic.connect(lp);
      lp.connect(g);
      g.connect(out);
      osc.start(now + n.t);
      harmonic.start(now + n.t);
      osc.stop(now + n.t + n.d + 0.06);
      harmonic.stop(now + n.t + n.d + 0.06);
    });
  }
}

export const wizardAudio = new WizardAudioEngine();
