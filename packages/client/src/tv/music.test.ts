import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MusicPlayer, ShuffleQueue, sane, shuffled, type AudioLike, type MusicCfg } from './music';

/** A stand-in for an <audio> element: setting src restarts it; `fire` raises an event. */
function fakeAudio(duration: number) {
  const listeners: Record<string, (() => void)[]> = {};
  let src = '';
  const el = {
    get src() {
      return src;
    },
    set src(v: string) {
      src = v;
      el.currentTime = 0;
    },
    loop: false,
    volume: 0,
    currentTime: 0,
    duration,
    paused: true,
    plays: 0,
    play() {
      el.paused = false;
      el.plays++;
      return Promise.resolve();
    },
    pause() {
      el.paused = true;
    },
    addEventListener(type: string, fn: () => void) {
      (listeners[type] ??= []).push(fn);
    },
    fire(type: string) {
      (listeners[type] ?? []).forEach((f) => f());
    },
  };
  return el;
}

const cfg = (o: Partial<MusicCfg> = {}): MusicCfg => ({
  key: 'rule|focus',
  source: 'rule',
  tag: 'focus',
  tracks: [
    { id: 1, name: 'a', url: '/a' },
    { id: 2, name: 'b', url: '/b' },
    { id: 3, name: 'c', url: '/c' },
  ],
  repeat: false,
  skip: 0,
  volume: 0.6,
  crossfadeMs: 4000,
  ...o,
});

function setup(duration = 30) {
  const els: ReturnType<typeof fakeAudio>[] = [];
  const reports: (number | null)[] = [];
  const p = new MusicPlayer(
    (id) => reports.push(id),
    () => {
      const e = fakeAudio(duration);
      els.push(e);
      return e as unknown as AudioLike;
    },
    () => 0.5,
  );
  /** Run `sec` seconds of music: time passes in 100 ms steps and playing elements advance. */
  const run = (sec: number) => {
    for (let i = 0; i < sec * 10; i++) {
      p.tick(100);
      for (const e of els) if (!e.paused) e.currentTime += 0.1;
    }
  };
  return { p, els, reports, run, plays: () => els.reduce((n, e) => n + e.plays, 0) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('shuffle', () => {
  it('shuffled keeps every item and avoids starting with the one just played', () => {
    for (let i = 0; i < 50; i++) {
      const out = shuffled([1, 2, 3, 4], 2);
      expect([...out].sort()).toEqual([1, 2, 3, 4]);
      expect(out[0]).not.toBe(2);
    }
    expect(shuffled([7], 7)).toEqual([7]);
    expect(shuffled([])).toEqual([]);
  });
  it('ShuffleQueue deals every track once per round, never repeating across the seam', () => {
    const q = new ShuffleQueue();
    q.reset([1, 2, 3, 4]);
    const seen = Array.from({ length: 40 }, () => q.next()!);
    for (let r = 0; r < 10; r++) expect(new Set(seen.slice(r * 4, r * 4 + 4)).size).toBe(4);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).not.toBe(seen[i - 1]);
    expect(new ShuffleQueue().next()).toBeNull();
  });
  it('a track added or removed mid-round fits in without repeats', () => {
    const q = new ShuffleQueue();
    q.reset([1, 2, 3]);
    q.next();
    q.setIds([1, 2, 3, 4]);
    const rest = [q.next(), q.next(), q.next()];
    expect(new Set(rest).size).toBe(3);
    q.setIds([1]);
    expect(q.next()).toBe(1);
  });
});

describe('MusicPlayer', () => {
  it('is silent until Enable audio, then starts a track, fades it in and reports it', () => {
    const s = setup();
    s.p.update(cfg());
    expect(s.reports).toEqual([]);
    expect(s.els.every((e) => e.paused)).toBe(true);
    s.p.enable();
    expect(s.reports.length).toBe(1);
    s.run(2);
    expect(s.els[0]!.volume).toBeCloseTo(0.3, 1); // halfway through a 4 s fade-in at volume 0.6
    s.run(3);
    expect(s.els[0]!.volume).toBeCloseTo(0.6, 2);
  });

  it('starts the next track before the end, overlapping, then pauses the old one', () => {
    const s = setup(30);
    s.p.enable();
    s.p.update(cfg());
    s.run(22);
    expect(s.reports.length).toBe(1); // 8 s left of 30: not yet
    s.run(5); // inside the last 4 s: the next track has started under it
    expect(s.reports.length).toBe(2);
    expect(s.els.every((e) => !e.paused)).toBe(true);
    s.run(6); // the old one has faded out and stopped
    expect(s.els.some((e) => e.paused)).toBe(true);
  });

  it('plays every track before any repeats, round after round', () => {
    const s = setup(30);
    s.p.enable();
    s.p.update(cfg());
    s.run(400);
    const r = s.reports as number[];
    expect(new Set(r.slice(0, 3)).size).toBe(3);
    expect(new Set(r.slice(3, 6)).size).toBe(3);
    expect(r[3]).not.toBe(r[2]);
  });

  it('Skip moves to the next track once; the same skip value again does nothing', () => {
    const s = setup(300);
    s.p.enable();
    s.p.update(cfg());
    s.run(5);
    const n = s.reports.length;
    s.p.update(cfg({ skip: 1 }));
    expect(s.reports.length).toBe(n + 1);
    s.p.update(cfg({ skip: 1 }));
    expect(s.reports.length).toBe(n + 1);
  });

  it('Repeat holds the current track (loop on), and turning it off lets the music move on', () => {
    const s = setup(30);
    s.p.enable();
    s.p.update(cfg({ repeat: true }));
    expect(s.reports.length).toBe(1);
    expect(s.els.some((e) => !e.paused && e.loop)).toBe(true);
    s.run(120);
    expect(s.reports.length).toBe(1);
    s.p.update(cfg({ repeat: false }));
    s.run(40);
    expect(s.reports.length).toBeGreaterThan(1);
  });

  it('a one-track pool keeps playing itself with a crossfade', () => {
    const s = setup(20);
    s.p.enable();
    s.p.update(cfg({ tracks: [{ id: 7, name: 'only', url: '/o' }] }));
    s.run(60);
    expect(s.plays()).toBeGreaterThanOrEqual(3);
  });

  it('a new pool crossfades in; a null config fades the music out and reports it stopped', () => {
    const s = setup(300);
    s.p.enable();
    s.p.update(cfg());
    s.run(8);
    s.p.update(cfg({ key: 'manual|ambient', tracks: [{ id: 9, name: 'z', url: '/z' }] }));
    expect(s.reports.at(-1)).toBe(9);
    s.run(10);
    s.p.update(null);
    expect(s.reports.at(-1)).toBeNull();
    s.run(1);
    expect(s.els.some((e) => e.volume > 0)).toBe(true); // fading, not cut
    s.run(6);
    expect(s.els.every((e) => e.paused && e.volume === 0)).toBe(true);
  });

  it('enabling audio with nothing configured plays and reports nothing', () => {
    const s = setup();
    s.p.enable();
    expect(s.reports).toEqual([]);
    expect(s.els.every((e) => e.paused)).toBe(true);
  });

  it('a malformed payload cannot throw or set an invalid volume', () => {
    const s = setup(300);
    s.p.enable();
    const bad = { ...cfg(), volume: NaN, crossfadeMs: -5, sfxVolume: 7, tracks: [...cfg().tracks, { id: 'x', url: 5 }, null] } as unknown as MusicCfg;
    expect(() => s.p.update(bad)).not.toThrow();
    s.run(5);
    for (const e of s.els) expect(e.volume >= 0 && e.volume <= 1).toBe(true);
    expect(sane({ tracks: 'nope' } as unknown as MusicCfg)).toBeNull();
    expect(sane(null)).toBeNull();
    expect(sane(bad)!.tracks.length).toBe(3);
    expect(sane(bad)!.volume).toBe(0.6);
    expect(() => s.p.update(undefined as unknown as MusicCfg)).not.toThrow();
  });

  it('a failing report callback does not stop the music', () => {
    const els: ReturnType<typeof fakeAudio>[] = [];
    const p = new MusicPlayer(
      () => {
        throw new Error('socket gone');
      },
      () => {
        const e = fakeAudio(30);
        els.push(e);
        return e as unknown as AudioLike;
      },
      () => 0.5,
    );
    p.enable();
    expect(() => p.update(cfg())).not.toThrow();
    expect(els.some((e) => !e.paused)).toBe(true);
  });

  it('an empty pool is quiet', () => {
    const s = setup();
    s.p.enable();
    s.p.update(cfg({ key: 'none|focus', tracks: [] }));
    expect(s.els.every((e) => e.paused)).toBe(true);
  });

  it('a track shorter than the crossfade does not chain-start the whole pool at once', () => {
    const s = setup(3);
    s.p.enable();
    s.p.update(cfg());
    s.run(12);
    expect(s.plays()).toBeLessThanOrEqual(10);
  });

  it('gives up after several broken tracks in a row instead of looping on errors', () => {
    const s = setup(30);
    s.p.enable();
    s.p.update(cfg());
    for (let i = 0; i < 6; i++) {
      for (const e of s.els) e.fire('error');
      vi.advanceTimersByTime(600);
    }
    expect(s.reports.at(-1)).toBeNull();
    // Later state updates don't hammer the broken pool again...
    const plays = s.plays();
    for (let i = 0; i < 5; i++) s.p.update(cfg());
    expect(s.plays()).toBe(plays);
    // ...but a Skip tries again.
    s.p.update(cfg({ skip: 1 }));
    expect(s.plays()).toBe(plays + 1);
  });
});

describe('GM controls (queue, Play now, pause, seek, back)', () => {
  type R = { id: number | null; from?: string; qv?: number };
  function setup2(duration = 60, persist?: { load(): { id: number; t: number; at: number } | null; save(v: unknown): void }) {
    const els: ReturnType<typeof fakeAudio>[] = [];
    const reports: R[] = [];
    const pos: { id: number; t: number; paused: boolean }[] = [];
    const p = new MusicPlayer(
      (id, from, qv) => reports.push({ id, from, qv }),
      () => {
        const e = fakeAudio(duration);
        els.push(e);
        return e as unknown as AudioLike;
      },
      () => 0.5,
      { pos: (x) => pos.push(x), persist: persist as never },
    );
    const run = (sec: number) => {
      for (let i = 0; i < sec * 10; i++) {
        p.tick(100);
        for (const e of els) if (!e.paused) e.currentTime += 0.1;
      }
    };
    const playing = () => els.find((e) => !e.paused && e.volume > 0) ?? els.find((e) => !e.paused);
    return { p, els, reports, pos, run, playing };
  }
  const q = (...ids: number[]) => ids.map((id) => ({ id, name: `q${id}`, url: `/q${id}` }));

  it('the queue plays before the tag pool, in order, and each head is reported with its queue version', () => {
    const s = setup2(10);
    s.p.enable();
    s.p.update(cfg({ queue: q(7, 8), qv: 3 }));
    expect(s.reports.at(-1)).toEqual({ id: 7, from: 'queue', qv: 3 });
    // The server drops the head and bumps the version.
    s.p.update(cfg({ queue: q(8), qv: 4 }));
    s.run(10);
    expect(s.reports.at(-1)).toEqual({ id: 8, from: 'queue', qv: 4 });
    s.p.update(cfg({ queue: [], qv: 5 }));
    s.run(10);
    expect(s.reports.at(-1)!.from).toBe('pool');
  });

  it('a head already taken is not played twice while the server catches up', () => {
    const s = setup2(10);
    s.p.enable();
    s.p.update(cfg({ queue: q(7, 8), qv: 3 }));
    s.run(10); // 7 ends before the server's update arrives
    expect(s.reports.at(-1)).toEqual({ id: 8, from: 'queue', qv: 3 });
  });

  it('a track added to the queue waits for the current one to finish', () => {
    const s = setup2(30);
    s.p.enable();
    s.p.update(cfg());
    const first = s.reports.at(-1)!.id;
    s.p.update(cfg({ queue: q(9), qv: 1 }));
    expect(s.reports.at(-1)!.id).toBe(first);
    s.run(30);
    expect(s.reports.some((r) => r.id === 9 && r.from === 'queue')).toBe(true);
  });

  it('Play now crossfades in at once; a new pool does not cut it off', () => {
    const s = setup2(120);
    s.p.enable();
    s.p.update(cfg());
    s.p.update(cfg({ play: { id: 42, name: 'x', url: '/x', seq: 1 } }));
    expect(s.reports.at(-1)).toMatchObject({ id: 42, from: 'play' });
    s.p.update(cfg({ key: 'rule|intermission', play: { id: 42, name: 'x', url: '/x', seq: 1 }, tracks: [{ id: 5, name: 'i', url: '/i' }] }));
    expect(s.reports.at(-1)!.id).toBe(42);
    s.run(120);
    expect(s.reports.at(-1)).toMatchObject({ id: 5, from: 'pool' });
  });

  it('commands from before the screen loaded are not replayed', () => {
    const s = setup2(120);
    s.p.update(cfg({ play: { id: 42, name: 'x', url: '/x', seq: 9 }, seek: { id: 1, t: 50, seq: 10 }, back: 4 }));
    s.p.enable();
    expect(s.reports.at(-1)!.from).toBe('pool');
    expect(s.playing()!.currentTime).toBe(0);
  });

  it('Play now sent while audio was still locked plays once audio is enabled', () => {
    const s = setup2(120);
    s.p.update(cfg());
    s.p.update(cfg({ play: { id: 42, name: 'x', url: '/x', seq: 1 } }));
    s.p.enable();
    expect(s.reports.at(-1)).toMatchObject({ id: 42, from: 'play' });
  });

  it('pause stops the track where it is and play carries on from there', () => {
    const s = setup2(120);
    s.p.enable();
    s.p.update(cfg());
    s.run(10);
    const el = s.playing()!;
    const at = el.currentTime;
    s.p.update(cfg({ paused: true }));
    s.run(5);
    expect(el.paused).toBe(true);
    expect(el.currentTime).toBeCloseTo(at, 5);
    expect(s.pos.at(-1)!.paused).toBe(true);
    s.p.update(cfg({ paused: false }));
    expect(el.paused).toBe(false);
  });

  it('seek jumps within the playing track only', () => {
    const s = setup2(300);
    s.p.enable();
    s.p.update(cfg());
    const id = s.reports.at(-1)!.id!;
    s.p.update(cfg({ seek: { id, t: 120, seq: 1 } }));
    expect(s.playing()!.currentTime).toBe(120);
    expect(s.pos.at(-1)).toMatchObject({ id, t: 120 });
    s.p.update(cfg({ seek: { id: 999, t: 10, seq: 2 } }));
    expect(s.playing()!.currentTime).toBe(120);
    s.p.update(cfg({ seek: { id, t: 9999, seq: 3 } }));
    expect(s.playing()!.currentTime).toBeLessThan(300);
  });

  it('Back restarts the track; near its start it goes to the previous one', () => {
    const s = setup2(300);
    s.p.enable();
    s.p.update(cfg());
    const first = s.reports.at(-1)!.id;
    s.p.update(cfg({ skip: 1 }));
    const second = s.reports.at(-1)!.id;
    expect(second).not.toBe(first);
    s.run(10);
    s.p.update(cfg({ skip: 1, back: 1 }));
    expect(s.reports.at(-1)!.id).toBe(second);
    expect(s.playing()!.currentTime).toBe(0);
    s.run(1);
    s.p.update(cfg({ skip: 1, back: 2 }));
    expect(s.reports.at(-1)!.id).toBe(first);
  });

  it('Off stops even a track the GM chose', () => {
    const s = setup2(120);
    s.p.enable();
    s.p.update(cfg({ play: { id: 42, name: 'x', url: '/x', seq: 1 } }));
    s.p.update(cfg({ key: 'off|', source: 'off', tracks: [], play: null }));
    expect(s.reports.at(-1)!.id).toBeNull();
  });

  it('after a reload it picks up the same track where it was', () => {
    let saved: { id: number; t: number; at: number } | null = null;
    const store = { load: () => saved, save: (v: unknown) => (saved = v as typeof saved) };
    const a = setup2(300, store);
    a.p.enable();
    a.p.update(cfg());
    const id = a.reports.at(-1)!.id!;
    a.run(42);
    a.p.destroy();
    const b = setup2(300, store);
    b.p.update(cfg());
    b.p.enable();
    expect(b.reports.at(-1)!.id).toBe(id);
    expect(b.playing()!.currentTime).toBeGreaterThan(38);
  });

  it('a saved place that is too old is ignored', () => {
    const store = { load: () => ({ id: 3, t: 100, at: Date.now() - 3_600_000 }), save: () => {} };
    const s = setup2(300, store);
    s.p.update(cfg());
    s.p.enable();
    expect(s.playing()!.currentTime).toBe(0);
  });
});
