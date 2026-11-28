/**
 * Synthesized sound effects (Web Audio, no files). Every sound in the engine's catalogue (`@gn/engine` sfx.ts) has a
 * recipe here: the TV plays event and Soundboard sounds, phones play their own, and the GM console only when the GM
 * previews one. Recipes are built from a few parts: tones with pitch glides, filtered noise, FM bells, chords.
 * `playSfx` returns how long the sound lasts (ms) so the music can dip for it.
 */

type Wave = OscillatorType;
interface Tone {
  f: number;
  /** End frequency (a glide). */
  f1?: number;
  t: number;
  d: number;
  type?: Wave;
  peak?: number;
  /** Attack (s). */
  a?: number;
  /** Lowpass cutoff (Hz). */
  lp?: number;
  /** Vibrato: [rate Hz, depth Hz]. */
  vib?: [number, number];
  glide?: 'exp' | 'lin';
  /** Hold at full level until this fraction of the duration, then decay. */
  hold?: number;
}
interface Noise {
  t: number;
  d: number;
  peak?: number;
  /** Filter: type, frequency (Hz), Q; optional sweep end frequency. */
  filter?: [BiquadFilterType, number, number, number?];
  a?: number;
}

const noiseBufs = new WeakMap<BaseAudioContext, AudioBuffer>();
function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  let b = noiseBufs.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2), ctx.sampleRate);
    const d = b.getChannelData(0);
    let seed = 22222;
    for (let i = 0; i < d.length; i++) {
      seed = (seed * 16807) % 2147483647;
      d[i] = (seed / 2147483647) * 2 - 1;
    }
    noiseBufs.set(ctx, b);
  }
  return b;
}

class Synth {
  end = 0;
  constructor(
    readonly ctx: BaseAudioContext,
    readonly out: AudioNode,
    readonly t0: number,
  ) {}

  private env(g: GainNode, t: number, d: number, peak: number, a: number, hold = 0) {
    const p = g.gain;
    p.setValueAtTime(0.0001, t);
    p.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + Math.max(0.003, a));
    if (hold > 0) p.setValueAtTime(Math.max(0.0002, peak), t + Math.max(a, d * hold));
    p.exponentialRampToValueAtTime(0.0001, t + d);
    this.end = Math.max(this.end, t - this.t0 + d);
  }

  tone(o: Tone) {
    const t = this.t0 + o.t;
    const osc = this.ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.f1 != null) {
      if (o.glide === 'lin') osc.frequency.linearRampToValueAtTime(o.f1, t + o.d);
      else osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1), t + o.d);
    }
    if (o.vib) {
      const lfo = this.ctx.createOscillator();
      const lg = this.ctx.createGain();
      lfo.frequency.value = o.vib[0];
      lg.gain.value = o.vib[1];
      lfo.connect(lg).connect(osc.frequency);
      lfo.start(t);
      lfo.stop(t + o.d + 0.05);
    }
    const g = this.ctx.createGain();
    this.env(g, t, o.d, o.peak ?? 0.3, o.a ?? 0.01, o.hold);
    let node: AudioNode = osc;
    if (o.lp) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.lp;
      node = node.connect(f);
    }
    node.connect(g).connect(this.out);
    osc.start(t);
    osc.stop(t + o.d + 0.05);
  }

  noise(o: Noise) {
    const t = this.t0 + o.t;
    const src = this.ctx.createBufferSource();
    src.buffer = noiseBuffer(this.ctx);
    src.loop = true;
    const g = this.ctx.createGain();
    this.env(g, t, o.d, o.peak ?? 0.3, o.a ?? 0.003);
    let node: AudioNode = src;
    if (o.filter) {
      const f = this.ctx.createBiquadFilter();
      f.type = o.filter[0];
      f.frequency.setValueAtTime(o.filter[1], t);
      if (o.filter[3] != null) f.frequency.exponentialRampToValueAtTime(o.filter[3], t + o.d);
      f.Q.value = o.filter[2];
      node = node.connect(f);
    }
    node.connect(g).connect(this.out);
    src.start(t, Math.random());
    src.stop(t + o.d + 0.05);
  }

  /** FM bell / gong: carrier f, modulator at f × ratio, the brightness fading with the sound. */
  bell(f: number, t: number, d: number, peak = 0.25, ratio = 3.5, index = 2.5) {
    const at = this.t0 + t;
    const car = this.ctx.createOscillator();
    const mod = this.ctx.createOscillator();
    const mg = this.ctx.createGain();
    car.frequency.value = f;
    mod.frequency.value = f * ratio;
    mg.gain.setValueAtTime(f * index, at);
    mg.gain.exponentialRampToValueAtTime(Math.max(1, f * 0.05), at + d);
    mod.connect(mg).connect(car.frequency);
    const g = this.ctx.createGain();
    this.env(g, at, d, peak, 0.004);
    car.connect(g).connect(this.out);
    car.start(at);
    mod.start(at);
    car.stop(at + d + 0.05);
    mod.stop(at + d + 0.05);
  }

  /** Brass-ish note: two detuned saws through a lowpass that opens on the attack. */
  brass(f: number, t: number, d: number, peak = 0.16, vib?: [number, number]) {
    const at = this.t0 + t;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.Q.value = 1.2;
    flt.frequency.setValueAtTime(f * 1.5, at);
    flt.frequency.exponentialRampToValueAtTime(f * 6, at + 0.06);
    flt.frequency.exponentialRampToValueAtTime(f * 3, at + d);
    const g = this.ctx.createGain();
    this.env(g, at, d, peak, 0.03, 0.7);
    for (const det of [-6, 6]) {
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = det;
      if (vib) {
        const lfo = this.ctx.createOscillator();
        const lg = this.ctx.createGain();
        lfo.frequency.value = vib[0];
        lg.gain.value = vib[1];
        lfo.connect(lg).connect(o.frequency);
        lfo.start(at);
        lfo.stop(at + d + 0.05);
      }
      o.connect(flt);
      o.start(at);
      o.stop(at + d + 0.05);
    }
    flt.connect(g).connect(this.out);
  }

  /** A drum hit: a pitch-dropping sine plus a click of noise. */
  drum(f: number, t: number, d = 0.35, peak = 0.5) {
    this.tone({ f, f1: f * 0.45, t, d, peak, a: 0.002 });
    this.noise({ t, d: 0.04, peak: peak * 0.3, filter: ['bandpass', 1800, 1] });
  }

  /** Cymbal / crash. */
  crash(t: number, d = 1.4, peak = 0.22) {
    this.noise({ t, d, peak, filter: ['highpass', 5000, 0.7] });
    this.noise({ t, d: d * 0.6, peak: peak * 0.6, filter: ['bandpass', 9000, 1.5] });
  }
}

const N = { C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392, A4: 440, B4: 493.88, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880, B5: 987.77, C6: 1046.5, E6: 1318.5, G6: 1568 };

function drumroll(s: Synth, t0: number, len: number, peak = 0.16) {
  for (let t = 0; t < len; t += 0.045) {
    const k = 0.35 + 0.65 * (t / len);
    s.noise({ t: t0 + t, d: 0.06, peak: peak * k * (0.85 + Math.random() * 0.3), filter: ['bandpass', 2600, 0.9] });
  }
}
function ring(s: Synth, t0: number) {
  // Telephone ring: 440 + 480 Hz, warbled at 20 Hz, 2 s on.
  for (let t = 0; t < 1.6; t += 0.05) {
    const on = Math.floor(t / 0.05) % 2 === 0;
    if (!on) continue;
    s.tone({ f: 440, t: t0 + t, d: 0.05, peak: 0.12, a: 0.004 });
    s.tone({ f: 480, t: t0 + t, d: 0.05, peak: 0.12, a: 0.004 });
  }
}
function coin(s: Synth, t: number, peak = 0.16) {
  s.tone({ f: N.B5, t, d: 0.09, type: 'square', peak, a: 0.002, lp: 6000 });
  s.tone({ f: N.E6, t: t + 0.08, d: 0.45, type: 'square', peak, a: 0.002, lp: 6000 });
}
function arp(s: Synth, notes: number[], t: number, step: number, d: number, type: Wave = 'square', peak = 0.12) {
  notes.forEach((f, i) => s.tone({ f, t: t + i * step, d: i === notes.length - 1 ? d : step * 1.6, type, peak, a: 0.004, lp: 5000 }));
}
function fanfare(s: Synth, t: number, big = true) {
  const notes = big ? [N.G4, N.C5, N.E5, N.G5] : [N.C5, N.E5, N.G5];
  notes.forEach((f, i) => s.brass(f, t + i * 0.13, i === notes.length - 1 ? 1.1 : 0.16));
  if (big) {
    s.brass(N.E5, t + notes.length * 0.13 - 0.13, 1.1, 0.1);
    s.brass(N.C5, t + notes.length * 0.13 - 0.13, 1.1, 0.1);
    s.crash(t + notes.length * 0.13 - 0.13, 1.2, 0.12);
  }
}

/** Every recipe. The key is the catalogue id. */
const RECIPES: Record<string, (s: Synth) => void> = {
  // ---------------- Soundboard
  ding: (s) => s.bell(N.E6, 0, 1.6, 0.25, 3.01, 1.2),
  buzzer: (s) => {
    s.tone({ f: 110, t: 0, d: 0.75, type: 'square', peak: 0.14, lp: 1400, hold: 0.85 });
    s.tone({ f: 117, t: 0, d: 0.75, type: 'sawtooth', peak: 0.1, lp: 1400, hold: 0.85 });
  },
  drumroll: (s) => {
    drumroll(s, 0, 2.2);
    s.drum(70, 2.2, 0.6, 0.55);
    s.crash(2.2, 1.6, 0.25);
  },
  rimshot: (s) => {
    s.drum(190, 0, 0.18, 0.45);
    s.drum(140, 0.17, 0.22, 0.45);
    s.noise({ t: 0.42, d: 0.05, peak: 0.3, filter: ['bandpass', 3200, 2] });
    s.crash(0.42, 0.9, 0.2);
  },
  gong: (s) => {
    s.bell(98, 0, 5, 0.32, 1.41, 3);
    s.bell(147, 0.02, 4.2, 0.12, 1.73, 2);
    s.tone({ f: 49, t: 0, d: 3.5, peak: 0.25 });
  },
  sad_trombone: (s) => {
    const notes = [N.D4 * 0.5 * 2, 277.18, N.C4, 246.94];
    notes.forEach((f, i) => s.brass(f * 0.5, i * 0.55, i === 3 ? 1.6 : 0.5, 0.18, i === 3 ? [5, 4] : undefined));
  },
  slide_up: (s) => s.tone({ f: 420, f1: 1700, t: 0, d: 0.75, type: 'sine', peak: 0.28, vib: [7, 12], a: 0.03, hold: 0.8 }),
  slide_down: (s) => s.tone({ f: 1700, f1: 380, t: 0, d: 0.75, type: 'sine', peak: 0.28, vib: [7, 12], a: 0.03, hold: 0.8 }),
  boing: (s) => {
    s.tone({ f: 160, f1: 520, t: 0, d: 0.7, type: 'triangle', peak: 0.32, vib: [16, 60], a: 0.005 });
    s.tone({ f: 80, f1: 260, t: 0, d: 0.45, type: 'sine', peak: 0.2, vib: [16, 30], a: 0.005 });
  },
  countdown: (s) => {
    for (let i = 0; i < 3; i++) s.tone({ f: N.A5, t: i, d: 0.18, type: 'square', peak: 0.12, lp: 4000, a: 0.003, hold: 0.7 });
    s.tone({ f: N.A5 * 2, t: 3, d: 0.8, type: 'square', peak: 0.12, lp: 5000, a: 0.003, hold: 0.6 });
  },
  ticktock: (s) => {
    for (let i = 0; i < 8; i++) s.noise({ t: i * 0.5, d: 0.04, peak: 0.45, filter: ['bandpass', i % 2 ? 1700 : 2600, 6] });
  },
  heartbeat: (s) => {
    for (let i = 0; i < 4; i++) {
      s.tone({ f: 62, f1: 40, t: i * 0.9, d: 0.18, peak: 0.6, a: 0.008 });
      s.tone({ f: 56, f1: 36, t: i * 0.9 + 0.24, d: 0.2, peak: 0.45, a: 0.008 });
    }
  },
  siren: (s) => {
    for (let i = 0; i < 2; i++) {
      s.tone({ f: 620, f1: 1250, t: i * 1.4, d: 0.7, type: 'triangle', peak: 0.2, glide: 'lin', a: 0.02, hold: 0.95 });
      s.tone({ f: 1250, f1: 620, t: i * 1.4 + 0.7, d: 0.7, type: 'triangle', peak: 0.2, glide: 'lin', a: 0.01, hold: 0.95 });
    }
  },
  sting: (s) => {
    // Dun, dun, duuun: low minor chord hits with a timpani thud.
    const hits: [number, number][] = [[0, 0.3], [0.38, 0.3], [0.76, 2]];
    const chords = [[130.81, 155.56, 196], [123.47, 146.83, 185], [110, 130.81, 164.81]];
    hits.forEach(([t, d], i) => {
      for (const f of chords[i]!) s.brass(f, t, d, 0.1);
      s.drum(60, t, 0.8, 0.5);
    });
  },
  fanfare: (s) => fanfare(s, 0, true),
  levelup: (s) => {
    arp(s, [N.C5, N.E5, N.G5, N.C6, N.E6, N.G6], 0, 0.065, 0.5);
    s.bell(N.G6, 0.39, 0.8, 0.08, 2.01, 1);
  },
  coin: (s) => coin(s, 0),
  crickets: (s) => {
    for (let g = 0; g < 4; g++)
      for (let c = 0; c < 3; c++) {
        const t = g * 0.8 + c * 0.075 + (g % 2) * 0.1;
        s.tone({ f: 4400 + (g % 2) * 300, t, d: 0.05, peak: 0.08, a: 0.004 });
      }
  },
  laser: (s) => {
    s.tone({ f: 1800, f1: 160, t: 0, d: 0.32, type: 'square', peak: 0.12, lp: 6000, a: 0.002 });
    s.tone({ f: 1500, f1: 130, t: 0.05, d: 0.3, type: 'sawtooth', peak: 0.06, lp: 5000, a: 0.002 });
  },
  whoosh: (s) => s.noise({ t: 0, d: 0.7, peak: 0.35, a: 0.25, filter: ['bandpass', 350, 1.4, 3200] }),

  // ---------------- TV events
  joins_open: (s) => {
    s.bell(N.E5, 0, 1.2, 0.22, 2.01, 1.4);
    s.bell(N.C5, 0.45, 1.6, 0.22, 2.01, 1.4);
  },
  night_start: (s) => {
    drumroll(s, 0, 0.9, 0.12);
    fanfare(s, 0.9, true);
  },
  intermission: (s) => {
    s.bell(N.G5, 0, 1.2, 0.18, 2, 1);
    s.bell(N.E5, 0.3, 1.2, 0.18, 2, 1);
    s.bell(N.C5, 0.6, 1.8, 0.18, 2, 1);
  },
  resume: (s) => {
    s.bell(N.C5, 0, 0.9, 0.18, 2, 1);
    s.bell(N.E5, 0.18, 0.9, 0.18, 2, 1);
    s.bell(N.G5, 0.36, 1.4, 0.2, 2, 1);
  },
  final_round: (s) => {
    for (let i = 0; i < 3; i++) s.brass([N.C4, N.D4 * 1.06, N.E4 * 1.06][i]!, i * 0.32, i === 2 ? 1.2 : 0.26, 0.14);
    s.drum(55, 0, 0.9, 0.4);
    s.drum(55, 0.64, 1.2, 0.5);
  },
  trading_closed: (s) => {
    // The exchange's closing bell: one bell struck fast, then left to ring.
    for (let i = 0; i < 7; i++) s.bell(1180, i * 0.11, i === 6 ? 2.2 : 0.4, 0.14, 1.52, 1.6);
  },
  collapse: (s) => {
    s.tone({ f: 220, f1: 40, t: 0, d: 2.2, type: 'sawtooth', peak: 0.16, lp: 900, a: 0.02 });
    s.drum(45, 0.6, 1.5, 0.6);
    s.noise({ t: 0.6, d: 1.6, peak: 0.12, filter: ['lowpass', 500, 0.7] });
  },
  night_end: (s) => fanfare(s, 0, true),
  game_start: (s) => {
    // Referee whistle: two blasts with a fast trill.
    s.tone({ f: 2900, t: 0, d: 0.28, peak: 0.16, vib: [38, 140], a: 0.01, hold: 0.85 });
    s.tone({ f: 2900, t: 0.36, d: 0.55, peak: 0.16, vib: [38, 140], a: 0.01, hold: 0.85 });
  },
  game_result: (s) => fanfare(s, 0, false),
  crown_change: (s) => {
    arp(s, [N.G4, N.C5, N.E5, N.G5], 0, 0.07, 0.3, 'triangle', 0.16);
    s.bell(N.C6, 0.28, 1.2, 0.16, 3.01, 1.2);
  },
  kingfall: (s) => {
    s.tone({ f: 700, f1: 70, t: 0, d: 1.1, type: 'sawtooth', peak: 0.14, lp: 1800 });
    s.drum(50, 1.0, 1.2, 0.6);
  },
  reroll: (s) => {
    let t = 0;
    for (let i = 0; i < 9; i++) {
      s.noise({ t, d: 0.03, peak: 0.35, filter: ['bandpass', 2400 + Math.random() * 1600, 4] });
      t += 0.04 + Math.random() * 0.07;
    }
    s.drum(220, t + 0.05, 0.12, 0.3);
    s.drum(200, t + 0.2, 0.12, 0.25);
  },
  achievement: (s) => {
    arp(s, [N.G5, N.B5, N.E6, N.G6], 0, 0.08, 0.6, 'square', 0.1);
    s.bell(N.G6, 0.24, 0.9, 0.08, 2.01, 1);
  },
  stock_halted: (s) => {
    for (let i = 0; i < 6; i++) s.tone({ f: i % 2 ? 770 : 960, t: i * 0.19, d: 0.18, type: 'square', peak: 0.1, lp: 3500, a: 0.004, hold: 0.85 });
  },
  stock_relisted: (s) => {
    s.bell(N.C5, 0, 0.9, 0.16, 2, 1);
    s.bell(N.G5, 0.15, 1.3, 0.18, 2, 1);
  },
  vote_open: (s) => {
    ring(s, 0);
    ring(s, 2.0);
  },
  vote_resolved: (s) => {
    for (const f of [N.C5, N.E5, N.G5, N.C6]) s.brass(f, 0, 0.9, 0.08);
    s.crash(0, 0.9, 0.12);
  },
  awards_open: (s) => {
    drumroll(s, 0, 1, 0.1);
    s.bell(N.E6, 1, 1.4, 0.16, 3.01, 1.2);
  },
  awards_closed: (s) => {
    for (const f of [N.C5, N.F5, N.A5]) s.brass(f, 0, 1, 0.08);
    s.bell(N.C6, 0, 1.4, 0.12, 2.01, 1);
  },
  challenge_sent: (s) => {
    // Something secret is going on: a low spy pulse and a minor figure.
    for (let i = 0; i < 4; i++) s.tone({ f: 82.41, t: i * 0.22, d: 0.2, type: 'triangle', peak: 0.3, a: 0.004 });
    [N.E4, N.G4, N.B4 * 0.97].forEach((f, i) => s.tone({ f, t: 0.9 + i * 0.16, d: i === 2 ? 0.9 : 0.15, type: 'triangle', peak: 0.16, vib: i === 2 ? [6, 5] : undefined }));
  },
  challenge_accepted: (s) => {
    s.bell(N.G5, 0, 0.6, 0.16, 2, 1);
    s.bell(N.C6, 0.12, 1, 0.18, 2, 1);
  },
  challenge_declined: (s) => {
    s.tone({ f: N.E5, t: 0, d: 0.22, type: 'triangle', peak: 0.2 });
    s.tone({ f: N.C5, f1: N.A4, t: 0.22, d: 0.5, type: 'triangle', peak: 0.2 });
  },
  spy_caught: (s) => {
    RECIPES.buzzer!(s);
    for (let i = 0; i < 3; i++) s.tone({ f: 900, f1: 1300, t: 0.8 + i * 0.4, d: 0.4, type: 'triangle', peak: 0.14, glide: 'lin', hold: 0.9 });
  },
  bet_accepted: (s) => coin(s, 0, 0.12),
  bet_settled: (s) => {
    for (let i = 0; i < 4; i++) coin(s, i * 0.12, 0.08);
  },
  player_joined: (s) => s.tone({ f: 620, f1: 980, t: 0, d: 0.14, type: 'sine', peak: 0.25, a: 0.004 }),
  player_left: (s) => s.tone({ f: 700, f1: 330, t: 0, d: 0.2, type: 'sine', peak: 0.2, a: 0.004 }),
  finale_place: (s) => {
    s.noise({ t: 0, d: 0.35, peak: 0.18, a: 0.15, filter: ['bandpass', 500, 1.4, 2600] });
    s.bell(N.G5, 0.3, 1, 0.16, 2, 1);
  },
  finale_drumroll: (s) => drumroll(s, 0, 2.5, 0.16),
  finale_reveal: (s) => {
    s.drum(70, 0, 0.6, 0.55);
    fanfare(s, 0, true);
  },
  finale_slide: (s) => s.noise({ t: 0, d: 0.45, peak: 0.16, a: 0.15, filter: ['bandpass', 400, 1.4, 2400] }),

  // ---------------- Phones (quieter, short)
  phone_trade: (s) => coin(s, 0, 0.1),
  phone_message: (s) => {
    s.tone({ f: N.G5, t: 0, d: 0.1, type: 'sine', peak: 0.22, a: 0.004 });
    s.tone({ f: N.C6, t: 0.09, d: 0.2, type: 'sine', peak: 0.22, a: 0.004 });
  },
  phone_tip: (s) => {
    [N.E5, N.G5, N.B5].forEach((f, i) => s.tone({ f, t: i * 0.11, d: i === 2 ? 0.6 : 0.12, type: 'triangle', peak: 0.16, vib: i === 2 ? [6, 6] : undefined }));
  },
  phone_gift: (s) => {
    arp(s, [N.C6, N.E6, N.G6], 0, 0.06, 0.4, 'sine', 0.16);
    s.bell(N.G6, 0.18, 0.6, 0.06, 2.01, 0.8);
  },
  phone_challenge: (s) => {
    for (let i = 0; i < 2; i++) s.tone({ f: 110, t: i * 0.18, d: 0.15, type: 'triangle', peak: 0.3 });
    s.tone({ f: N.B4, t: 0.4, d: 0.5, type: 'triangle', peak: 0.16, vib: [6, 5] });
  },
  phone_reward: (s) => arp(s, [N.C5, N.E5, N.G5, N.C6], 0, 0.07, 0.4, 'square', 0.08),
  phone_ring: (s) => ring(s, 0),
};

export const SFX_IDS = Object.keys(RECIPES);
export const hasSfx = (id: string) => Object.prototype.hasOwnProperty.call(RECIPES, id);

/**
 * Play a synthesized sound now. Returns its length in ms (0 if unknown id or no audio).
 * `volume` 0–1 scales the whole sound. Never throws.
 */
export function playSfx(ctx: BaseAudioContext | null | undefined, id: string, volume = 0.8, dest?: AudioNode): number {
  if (!ctx || !hasSfx(id)) return 0;
  try {
    const master = ctx.createGain();
    master.gain.value = Math.max(0, Math.min(1, volume));
    master.connect(dest ?? ctx.destination);
    const s = new Synth(ctx, master, ctx.currentTime + 0.02);
    RECIPES[id]!(s);
    return Math.round(s.end * 1000) + 100;
  } catch {
    return 0;
  }
}

/** The length of a sound in ms, without playing it (renders into a silent offline context). */
export function sfxLength(id: string): number {
  if (!hasSfx(id)) return 0;
  type OfflineCtor = new (channels: number, length: number, rate: number) => BaseAudioContext;
  const Off = (globalThis as { OfflineAudioContext?: OfflineCtor }).OfflineAudioContext;
  if (!Off) return 0;
  const ctx = new Off(1, 44100 * 8, 44100);
  const s = new Synth(ctx, ctx.destination, 0);
  RECIPES[id]!(s);
  return Math.round(s.end * 1000);
}
