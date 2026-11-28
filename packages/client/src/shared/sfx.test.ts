import { describe, expect, it } from 'vitest';
import { BOARD_SOUNDS, EVENT_SOUNDS, PHONE_SOUNDS } from '@gn/engine';
import { SFX_IDS, hasSfx, playSfx } from './sfx';
import { FINALE_DRUMROLL_S, finaleCues } from './recapText';

/** Just enough of Web Audio to run every recipe: records each scheduled value so we can check for bad numbers. */
function fakeCtx() {
  const values: number[] = [];
  let starts = 0;
  const param = () => ({
    value: 0,
    setValueAtTime: (v: number, t: number) => values.push(v, t),
    exponentialRampToValueAtTime: (v: number, t: number) => {
      if (!(v > 0)) throw new Error(`exponential ramp to ${v}`); // the real API throws on 0 / negative
      values.push(v, t);
    },
    linearRampToValueAtTime: (v: number, t: number) => values.push(v, t),
  });
  const node = () => {
    const n = {
      gain: param(),
      frequency: param(),
      detune: param(),
      Q: param(),
      type: '',
      buffer: null as unknown,
      loop: false,
      connect: (x: unknown) => x,
      start: () => void starts++,
      stop: () => {},
    };
    return n;
  };
  const ctx = {
    currentTime: 0,
    sampleRate: 8000,
    destination: node(),
    createGain: node,
    createOscillator: node,
    createBiquadFilter: node,
    createBufferSource: node,
    createBuffer: (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
  };
  return { ctx: ctx as unknown as BaseAudioContext, values, starts: () => starts };
}

describe('synthesized sound effects', () => {
  it('every sound in the catalogue has a recipe', () => {
    for (const s of [...EVENT_SOUNDS, ...BOARD_SOUNDS, ...PHONE_SOUNDS]) expect(hasSfx(s.id), s.id).toBe(true);
  });

  it('every recipe plays, with finite numbers only, and says how long it lasts', () => {
    for (const id of SFX_IDS) {
      const f = fakeCtx();
      const ms = playSfx(f.ctx, id, 0.8);
      expect(ms, id).toBeGreaterThan(100);
      expect(ms, id).toBeLessThan(8000);
      expect(f.starts(), id).toBeGreaterThan(0);
      expect(f.values.every((v) => Number.isFinite(v)), id).toBe(true);
    }
  });

  it('an unknown sound or no audio context plays nothing and never throws', () => {
    expect(playSfx(fakeCtx().ctx, 'nope')).toBe(0);
    expect(playSfx(null, 'ding')).toBe(0);
    const broken = { currentTime: 0, createGain: () => { throw new Error('closed'); } } as unknown as BaseAudioContext;
    expect(playSfx(broken, 'ding')).toBe(0);
  });
});

describe('finale sounds', () => {
  const f = { slides: [1, 2, 3], timing: { collapseSeconds: 10, podiumStepSeconds: 5, recapSlideSeconds: 8 } };
  const walk = (from: number, to: number, step = 0.25) => {
    const out: string[] = [];
    for (let t = from; t < to; t += step) out.push(...finaleCues(f, t, t + step));
    return out;
  };
  it('plays 3rd, 2nd, the drumroll, 1st, then one per slide, in order', () => {
    expect(walk(0, 60)).toEqual(['finale_place', 'finale_place', 'finale_drumroll', 'finale_reveal', 'finale_slide', 'finale_slide', 'finale_slide']);
  });
  it('the drumroll ends as 1st is revealed', () => {
    const at = walk(0, 20 - FINALE_DRUMROLL_S + 0.01);
    expect(at.at(-1)).toBe('finale_drumroll');
  });
  it('a GM jump or a paused clock plays nothing', () => {
    expect(finaleCues(f, 0, 30)).toEqual([]);
    expect(finaleCues(f, 30, 12)).toEqual([]);
    expect(finaleCues(f, 15, 15)).toEqual([]);
  });
});
