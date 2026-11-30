// Procedural Web Audio API synthesizer for Wizard Chess 3D
// Zero external audio files — 100% Web Audio synthesis (stone slides, impacts, arcane chimes, bells)

class WizardAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = true;
  private volume = 0.7;

  constructor() {
    try {
      const savedEnabled = localStorage.getItem('wizard_chess_audio_enabled');
      if (savedEnabled !== null) this.enabled = savedEnabled === 'true';
      const savedVol = localStorage.getItem('wizard_chess_audio_volume');
      if (savedVol !== null) {
        const parsed = parseFloat(savedVol);
        if (!Number.isNaN(parsed)) this.volume = Math.max(0, Math.min(1, parsed));
      }
    } catch {
      // ignore storage errors
    }
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.ctx.destination);
      this.createNoiseBuffer();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private createNoiseBuffer() {
    if (!this.ctx) return;
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    // Pink-ish warm stone noise via simple leaky integrator
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.96300 * b1 + white * 0.2965164;
      b2 = 0.57000 * b2 + white * 1.0526913;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.14;
    }
    this.noiseBuffer = buffer;
  }

  public unlock() {
    if (this.enabled) {
      this.ensureContext();
    }
  }

  /**
   * Browsers only allow audio to start after a user gesture. The canvas has its own
   * pointerdown handler, but a player can also reach the sound by pressing a HUD
   * button first, so this unlocks on the first gesture anywhere in the window.
   *
   * Without this, a context created during page load stays suspended and every
   * later sound is scheduled into a silent graph.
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

  public getVolume(): number {
    return this.volume;
  }

  public setEnabled(val: boolean) {
    this.enabled = Boolean(val);
    try {
      localStorage.setItem('wizard_chess_audio_enabled', String(this.enabled));
    } catch {
      // ignore
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime, 0.02);
    }
    if (this.enabled) {
      this.ensureContext();
    }
  }

  public setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    try {
      localStorage.setItem('wizard_chess_audio_volume', String(this.volume));
    } catch {
      // ignore
    }
    if (this.masterGain && this.ctx && this.enabled) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  // Subtle crystalline rune hum when selecting a piece
  public playSelect() {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const freqs = [523.25, 783.99];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.025);
      osc.frequency.exponentialRampToValueAtTime(f * 1.02, now + 0.22);

      gain.gain.setValueAtTime(0.0001, now + idx * 0.025);
      gain.gain.linearRampToValueAtTime(0.065 / (idx + 1), now + idx * 0.025 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(now + idx * 0.025);
      osc.stop(now + 0.28);
    });
  }

  // Stone slide + arcane whoosh at start of a move
  public playMoveStart(pieceType = 'pawn', durationSec = 0.7) {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const dur = Math.max(0.32, Math.min(1.1, durationSec * 0.88));

    // 1. Stone friction grind along marble surface
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const baseFreq = pieceType === 'king' || pieceType === 'queen' || pieceType === 'rook' ? 240 : 340;
    filter.frequency.setValueAtTime(baseFreq, now);
    filter.frequency.linearRampToValueAtTime(baseFreq * 1.45, now + dur * 0.5);
    filter.frequency.linearRampToValueAtTime(baseFreq * 0.85, now + dur);
    filter.Q.value = 1.8;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(pieceType === 'knight' ? 0.14 : 0.22, now + 0.08);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now, Math.random() * 0.5, dur + 0.05);

    // 2. Subtle arcane shimmer sweep
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const mGain = ctx.createGain();
    osc.type = 'triangle';
    osc2.type = 'sine';
    const pitchMap: Record<string, number> = {
      pawn: 310,
      knight: 392,
      bishop: 440,
      rook: 220,
      queen: 523.25,
      king: 261.63,
    };
    const rootFreq = pitchMap[pieceType] || 330;
    osc.frequency.setValueAtTime(rootFreq, now);
    osc.frequency.exponentialRampToValueAtTime(rootFreq * 1.28, now + dur * 0.65);
    osc2.frequency.setValueAtTime(rootFreq * 1.5, now);
    osc2.frequency.exponentialRampToValueAtTime(rootFreq * 1.92, now + dur * 0.65);

    const mFilter = ctx.createBiquadFilter();
    mFilter.type = 'lowpass';
    mFilter.frequency.setValueAtTime(900, now);
    mFilter.frequency.exponentialRampToValueAtTime(2200, now + dur * 0.4);
    mFilter.frequency.exponentialRampToValueAtTime(600, now + dur);

    mGain.gain.setValueAtTime(0.0001, now);
    mGain.gain.linearRampToValueAtTime(0.055, now + 0.09);
    mGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(mFilter);
    osc2.connect(mFilter);
    mFilter.connect(mGain);
    mGain.connect(this.masterGain);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + dur + 0.04);
    osc2.stop(now + dur + 0.04);
  }

  // Heavy marble landing thud
  public playMoveLand(pieceType = 'pawn') {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const isHeavy = pieceType === 'king' || pieceType === 'queen' || pieceType === 'rook';
    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(isHeavy ? 115 : 148, now);
    subOsc.frequency.exponentialRampToValueAtTime(isHeavy ? 38 : 52, now + 0.16);

    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(isHeavy ? 0.34 : 0.24, now + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    subOsc.connect(subGain);
    subGain.connect(this.masterGain);
    subOsc.start(now);
    subOsc.stop(now + 0.21);

    // Crisp marble click transient
    if (this.noiseBuffer) {
      const click = ctx.createBufferSource();
      click.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = isHeavy ? 900 : 1350;
      hp.Q.value = 1.4;
      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.22, now);
      cGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
      click.connect(hp);
      hp.connect(cGain);
      cGain.connect(this.masterGain);
      click.start(now, 0.1, 0.07);
    }

    // Extra subtle chime resonance
    const chime = ctx.createOscillator();
    const chGain = ctx.createGain();
    chime.type = 'sine';
    chime.frequency.setValueAtTime(isHeavy ? 440 : 587.33, now);
    chGain.gain.setValueAtTime(0.032, now);
    chGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    chime.connect(chGain);
    chGain.connect(this.masterGain);
    chime.start(now);
    chime.stop(now + 0.24);
  }

  // Weapon swing before capture impact
  public playAttackSwing() {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(320, now);
    bp.frequency.exponentialRampToValueAtTime(1650, now + 0.18);
    bp.frequency.exponentialRampToValueAtTime(420, now + 0.34);
    bp.Q.value = 2.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.16);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, 0.2, 0.4);
  }

  // Dramatic stone shatter + arcane burst on capture
  public playCaptureImpact() {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    // 1. Sub-bass shockwave boom
    const boom = ctx.createOscillator();
    const bGain = ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(135, now);
    boom.frequency.exponentialRampToValueAtTime(28, now + 0.42);
    bGain.gain.setValueAtTime(0.45, now);
    bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
    boom.connect(bGain);
    bGain.connect(this.masterGain);
    boom.start(now);
    boom.stop(now + 0.5);

    // 2. Stone shattering crackle burst
    if (this.noiseBuffer) {
      const burst = ctx.createBufferSource();
      burst.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3200, now);
      lp.frequency.exponentialRampToValueAtTime(420, now + 0.55);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.55, now);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);

      burst.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.masterGain);
      burst.start(now, 0, 0.65);

      // Secondary falling rubble clicks
      [0.14, 0.24, 0.35, 0.47].forEach((offset, i) => {
        const shard = ctx.createBufferSource();
        shard.buffer = this.noiseBuffer!;
        const sBp = ctx.createBiquadFilter();
        sBp.type = 'bandpass';
        sBp.frequency.value = 1400 + i * 420;
        sBp.Q.value = 3.2;
        const sGain = ctx.createGain();
        sGain.gain.setValueAtTime(0.14 / (1 + i * 0.35), now + offset);
        sGain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.08);
        shard.connect(sBp);
        sBp.connect(sGain);
        sGain.connect(this.masterGain!);
        shard.start(now + offset, 0.3 + i * 0.1, 0.1);
      });
    }

    // 3. Metallic steel clash harmonic
    [880, 1318.5, 1975.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.94, now + 0.26);
      g.gain.setValueAtTime(0.09 / (i + 1), now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now);
      osc.stop(now + 0.3);
    });
  }

  // Castling twin resonance
  public playCastle() {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const notes = [196.0, 293.66, 392.0, 587.33];
    notes.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + idx * 0.06);
      g.gain.setValueAtTime(0.0001, now + idx * 0.06);
      g.gain.linearRampToValueAtTime(0.09, now + idx * 0.06 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.06 + 0.55);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + idx * 0.06);
      osc.stop(now + idx * 0.06 + 0.58);
    });
  }

  // Ominous cathedral bell on Check
  public playCheck() {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const partials = [
      { f: 220, a: 0.16, d: 0.95 },
      { f: 440, a: 0.10, d: 0.72 },
      { f: 528, a: 0.08, d: 0.58 },
      { f: 830.6, a: 0.06, d: 0.45 },
    ];
    partials.forEach((p) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.f, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(p.a, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + p.d);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now);
      osc.stop(now + p.d + 0.05);
    });
  }

  // Radiant ascending chime on Pawn Promotion
  public playPromotion() {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const chord = [392.0, 493.88, 587.33, 783.99, 987.77];
    chord.forEach((f, idx) => {
      const t = now + idx * 0.065;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.11, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.74);
    });
  }

  // Solemn Gothic organ & bell chord on Checkmate
  public playCheckmate(playerWon: boolean) {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const freqs = playerWon
      ? [146.83, 220.0, 293.66, 369.99, 440.0, 587.33] // D Major triumph
      : [146.83, 220.0, 293.66, 349.23, 440.0]; // D Minor solemn
    freqs.forEach((f, idx) => {
      const t = now + idx * 0.07;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx < 2 ? 'sawtooth' : 'triangle';
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1100;
      osc.frequency.setValueAtTime(f, t);

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.085, t + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.1);

      osc.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 2.2);
    });
  }

  // Crisp mechanical/bronze clock tick for low-time warning (< 10s)
  public playLowTimeTick() {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1120, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.045);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  // Heraldic brass + bell fanfare when hanging a new crest on the Cathedral Trophy Wall
  public playBadgeUnlock() {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const fanfare = [
      { f: 392.0, t: 0.0, d: 0.42 },
      { f: 493.88, t: 0.11, d: 0.42 },
      { f: 587.33, t: 0.22, d: 0.48 },
      { f: 783.99, t: 0.34, d: 1.15 },
      { f: 1174.66, t: 0.44, d: 0.95 },
    ];
    fanfare.forEach((n, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = idx >= 3 ? 2600 : 1700;

      osc.type = idx < 3 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(n.f, now + n.t);
      g.gain.setValueAtTime(0.0001, now + n.t);
      g.gain.linearRampToValueAtTime(idx === 3 ? 0.14 : 0.095, now + n.t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);

      osc.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + n.t);
      osc.stop(now + n.t + n.d + 0.05);
    });
  }
}

export const wizardAudio = new WizardAudioEngine();
