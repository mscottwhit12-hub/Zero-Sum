/**
 * TV music player: plays the tag pool the server picked. The server decides WHAT (the pool, volume, fade, Repeat,
 * Skip, the GM's queue, Play now, pause, seek, back); this decides the order and does the audio:
 *  - shuffles the pool with no repeats until every track has played (a one-track pool just loops),
 *  - crossfades into the next track before the current one ends,
 *  - never dips under sound effects: both play at full volume (Tate, Nov 28),
 *  - tells the server which track it started, so the GM console can show it.
 * Kept out of App.svelte on purpose. `tick()` is public and the clock/audio are injectable so it can be tested.
 */
import type { TvMusic } from '../shared/types';

export type MusicCfg = TvMusic;

const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** The server's payload is trusted, but a bad number must never reach `audio.volume` (it throws) or stop the TV: clamp and default. */
export function sane(cfg: MusicCfg | null | undefined): MusicCfg | null {
  if (!cfg || typeof cfg !== 'object' || !Array.isArray(cfg.tracks)) return null;
  return {
    key: String(cfg.key ?? ''),
    source: cfg.source,
    tag: cfg.tag ?? null,
    tracks: cfg.tracks.filter((t) => t && typeof t.id === 'number' && typeof t.url === 'string' && t.url),
    repeat: !!cfg.repeat,
    skip: num(cfg.skip, 0, 0, 1e9),
    queue: (Array.isArray(cfg.queue) ? cfg.queue : []).filter((t) => t && typeof t.id === 'number' && typeof t.url === 'string' && t.url),
    qv: num(cfg.qv, 0, 0, 1e12),
    play: cfg.play && typeof cfg.play.id === 'number' && typeof cfg.play.url === 'string' && cfg.play.url ? { ...cfg.play, seq: num(cfg.play.seq, 0, 0, 1e12) } : null,
    paused: !!cfg.paused,
    seek: cfg.seek && typeof cfg.seek.id === 'number' && Number.isFinite(cfg.seek.t) ? { id: cfg.seek.id, t: Math.max(0, cfg.seek.t), seq: num(cfg.seek.seq, 0, 0, 1e12) } : null,
    back: num(cfg.back, 0, 0, 1e12),
    volume: num(cfg.volume, 0.6, 0, 1),
    crossfadeMs: num(cfg.crossfadeMs, 4000, 0, 15_000),
    sfxVolume: num(cfg.sfxVolume, 0.8, 0, 1),
    eventsOff: Array.isArray(cfg.eventsOff) ? cfg.eventsOff.filter((x): x is string => typeof x === 'string') : [],
    cueUrls: cfg.cueUrls && typeof cfg.cueUrls === 'object' ? cfg.cueUrls : {},
  };
}

/** Fisher–Yates. The first item is never `avoidFirst` when there is a choice, so a reshuffle doesn't replay the last track. */
export function shuffled<T>(items: readonly T[], avoidFirst?: T, rnd: () => number = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  if (a.length > 1 && avoidFirst !== undefined && a[0] === avoidFirst) {
    const k = 1 + Math.floor(rnd() * (a.length - 1));
    [a[0], a[k]] = [a[k]!, a[0]!];
  }
  return a;
}

/** Endless shuffle: every track once, then a fresh shuffle. */
export class ShuffleQueue {
  private ids: number[] = [];
  private order: number[] = [];
  private pos = -1;
  private last: number | undefined;
  constructor(private rnd: () => number = Math.random) {}

  /** Start over with a new pool. */
  reset(ids: number[]) {
    this.ids = [...ids];
    this.order = [];
    this.pos = -1;
    this.last = undefined;
  }

  /** The pool changed under us (a track was added or removed): keep the order, fit the changes in. */
  setIds(ids: number[]) {
    this.ids = [...ids];
    const have = new Set(ids);
    const played = this.order.slice(0, this.pos + 1).filter((i) => have.has(i));
    const upcoming = this.order.slice(this.pos + 1).filter((i) => have.has(i));
    const known = new Set([...played, ...upcoming]);
    for (const id of ids) if (!known.has(id)) upcoming.splice(Math.floor(this.rnd() * (upcoming.length + 1)), 0, id);
    this.order = [...played, ...upcoming];
    this.pos = played.length - 1;
  }

  next(): number | null {
    if (!this.ids.length) return null;
    if (this.pos + 1 >= this.order.length) {
      this.order = shuffled(this.ids, this.last, this.rnd);
      this.pos = -1;
    }
    this.pos++;
    this.last = this.order[this.pos]!;
    return this.last;
  }
}

/** The bits of HTMLAudioElement the player uses (so tests can fake it). */
export interface AudioLike {
  src: string;
  loop: boolean;
  volume: number;
  currentTime: number;
  readonly duration: number;
  play(): Promise<void>;
  pause(): void;
  addEventListener(type: string, fn: () => void): void;
  removeEventListener?(type: string, fn: () => void): void;
}

const TICK_MS = 100;
/** Give up on a pool after this many failed tracks in a row (missing or broken files). */
const MAX_ERRORS = 4;
/** Back within this many seconds of a track's start goes to the previous track; later, it restarts the track. */
export const BACK_RESTART_S = 3;
/** How often the TV tells the GM console where it is in the track. */
const POS_EVERY_MS = 2000;
/** A saved place (for a TV reload, e.g. a live update) is used only if this recent. */
const RESUME_MAX_AGE_MS = 10 * 60_000;

type Track = { id: number; name: string; url: string };
/** Where the track came from: the tag pool, the GM's queue, or "Play now" (also Back to an earlier track). */
export type TrackSource = 'pool' | 'queue' | 'play';
export interface PlayerPos {
  id: number;
  t: number;
  d: number | null;
  paused: boolean;
}
export interface PlayerOptions {
  /** Where the TV is in the track (for the GM's seek bar). */
  pos?: (p: PlayerPos) => void;
  /** Keep the place across a reload (a live update reloads the TV mid-song). */
  persist?: { load(): { id: number; t: number; at: number } | null; save(v: { id: number; t: number; at: number }): void };
}

export class MusicPlayer {
  private els: [AudioLike, AudioLike];
  private gain: [number, number] = [0, 0];
  private target: [number, number] = [0, 0];
  private cur = -1;
  private cfg: MusicCfg | null = null;
  private key = '';
  private lastSkip = 0;
  private queue: ShuffleQueue;
  private enabled = false;
  private nextStarted = false;
  private errors = 0;
  /** Gave up on this pool after repeated errors; wakes on a new pool, a Skip or a changed track list. */
  private halted = false;
  private ids = '';
  private nowId: number | null | undefined;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTick = 0;
  /** Last known settings, so stopping fades out at the same volume instead of cutting. */
  private xf = 0;
  private vol = 0;
  /** The GM's commands are acted on when their counters move; the first config only sets the baseline. */
  private baseline = false;
  private lastPlaySeq = 0;
  private lastSeekSeq = 0;
  private lastBack = 0;
  /** The queue version whose head this TV already took (until the server drops it). */
  private takenQv = -1;
  private paused = false;
  private curTrack: Track | null = null;
  private curSrc: TrackSource = 'pool';
  /** Tracks started, newest last (for Back). */
  private history: Track[] = [];
  private posLeftMs = 0;
  private resume: { id: number; t: number } | null = null;

  constructor(
    private report: (trackId: number | null, from?: TrackSource, qv?: number) => void,
    mk: () => AudioLike = () => new Audio(),
    rnd: () => number = Math.random,
    private opts: PlayerOptions = {},
  ) {
    this.queue = new ShuffleQueue(rnd);
    this.els = [mk(), mk()];
    this.els.forEach((el, i) => {
      el.addEventListener('ended', () => i === this.cur && !this.nextStarted && this.advance());
      el.addEventListener('error', () => i === this.cur && this.failed());
      el.addEventListener('playing', () => i === this.cur && (this.errors = 0));
    });
    try {
      const r = opts.persist?.load();
      if (r && Number.isInteger(r.id) && Number.isFinite(r.t) && Date.now() - r.at < RESUME_MAX_AGE_MS) this.resume = { id: r.id, t: Math.max(0, r.t) };
    } catch {
      /* a lost place just means the music starts fresh */
    }
  }

  /** Browsers need one click before audio can play (the TV's "Enable audio" button). */
  enable() {
    if (this.enabled) return;
    this.enabled = true;
    this.lastTick = Date.now();
    this.timer = setInterval(() => {
      const now = Date.now();
      this.tick(now - this.lastTick);
      this.lastTick = now;
    }, TICK_MS);
    this.update(this.cfg);
  }

  destroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const el of this.els) el.pause();
  }

  /** Feed the latest server config (or null for none). Safe to call on every state update. */
  update(raw: MusicCfg | null) {
    const cfg = sane(raw);
    this.cfg = cfg;
    if (cfg) {
      this.xf = cfg.crossfadeMs;
      this.vol = cfg.volume;
      if (!this.baseline) {
        // Commands sent before this screen loaded are history, not orders.
        this.baseline = true;
        this.lastPlaySeq = cfg.play?.seq ?? 0;
        this.lastSeekSeq = cfg.seek?.seq ?? 0;
        this.lastBack = cfg.back ?? 0;
      }
    }
    if (!cfg || cfg.source === 'off' || (!cfg.tracks.length && !cfg.queue?.length && !cfg.play && (this.cur < 0 || this.curSrc === 'pool'))) {
      this.key = cfg?.key ?? '';
      this.stopAll();
      if (cfg) this.setPaused(!!cfg.paused);
      return;
    }
    if (!this.enabled) return;
    this.setPaused(!!cfg.paused);
    const ids = cfg.tracks.map((t) => t.id);
    const idsKey = ids.join(',');
    let moved = false;
    if (cfg.play && cfg.play.seq !== this.lastPlaySeq) {
      this.lastPlaySeq = cfg.play.seq;
      this.errors = 0;
      this.halted = false;
      this.start(cfg.play, 'play');
      moved = true;
    }
    if (cfg.key !== this.key) {
      this.key = cfg.key;
      this.lastSkip = cfg.skip;
      this.errors = 0;
      this.halted = false;
      this.ids = idsKey;
      this.queue.reset(ids);
      // A new pool takes over at once, unless the GM chose what is playing (queue / Play now): that plays out first.
      if (!moved && (this.cur < 0 || this.curSrc === 'pool')) {
        this.advance();
        moved = true;
      }
    } else {
      this.queue.setIds(ids);
      if (idsKey !== this.ids) {
        this.ids = idsKey;
        this.errors = 0;
        this.halted = false;
      }
      if (cfg.skip !== this.lastSkip) {
        this.lastSkip = cfg.skip;
        this.errors = 0;
        this.halted = false;
        if (!moved) this.advance();
        moved = true;
      }
    }
    if ((cfg.back ?? 0) !== this.lastBack) {
      this.lastBack = cfg.back ?? 0;
      if (!moved) this.goBack();
      moved = true;
    }
    if (!moved && this.cur < 0 && !this.halted) this.advance();
    if (cfg.seek && cfg.seek.seq !== this.lastSeekSeq) {
      this.lastSeekSeq = cfg.seek.seq;
      if (this.cur >= 0 && this.curTrack?.id === cfg.seek.id) {
        const el = this.els[this.cur]!;
        const d = el.duration;
        el.currentTime = Number.isFinite(d) && d > 0 ? Math.min(cfg.seek.t, Math.max(0, d - 0.25)) : cfg.seek.t;
        this.nextStarted = false;
        this.sendPos();
      }
    }
    if (this.cur >= 0) this.els[this.cur]!.loop = cfg.repeat;
  }

  /** One step of fades; `dtMs` since the last step. */
  tick(dtMs: number) {
    const cfg = this.cfg;
    const xf = this.xf;
    for (const i of [0, 1] as const) {
      const diff = this.target[i] - this.gain[i];
      const step = xf > 0 ? dtMs / xf : 1;
      this.gain[i] = Math.abs(diff) <= step ? this.target[i] : this.gain[i] + Math.sign(diff) * step;
      if (this.target[i] === 0 && this.gain[i] <= 0.001 && i !== this.cur) this.els[i].pause();
    }
    for (const i of [0, 1] as const) this.els[i].volume = Math.min(1, Math.max(0, this.vol * this.gain[i]));
    if (this.paused) return;
    // Start the next track so it overlaps the end of this one (never longer than half of a short track).
    if (cfg && this.cur >= 0 && !cfg.repeat && !this.nextStarted) {
      const el = this.els[this.cur]!;
      const d = el.duration;
      if (Number.isFinite(d) && d > 0 && d - el.currentTime <= Math.min(xf / 1000, d / 2) + 0.15) this.advance();
    }
    if (this.cur >= 0) {
      this.posLeftMs -= dtMs;
      if (this.posLeftMs <= 0) this.sendPos();
    }
  }

  /** The next track: the head of the GM's queue first, then the tag pool. Nothing left = quiet. */
  private advance() {
    const cfg = this.cfg;
    if (!cfg || !this.enabled) return;
    const rt = this.resumeTrack();
    if (rt) return this.start(rt, 'play');
    const q = cfg.queue ?? [];
    const head = cfg.qv === this.takenQv ? q[1] : q[0];
    if (head) {
      this.takenQv = cfg.qv ?? 0;
      this.start(head, 'queue');
      return;
    }
    if (!cfg.tracks.length) {
      this.stopAll();
      return;
    }
    const id = this.queue.next();
    const track = cfg.tracks.find((t) => t.id === id);
    if (track) this.start(track, 'pool');
  }

  /** Back: restart the track, or (near its start) go to the one before it. */
  private goBack() {
    if (this.cur < 0) return this.advance();
    const el = this.els[this.cur]!;
    const prev = this.history.length >= 2 ? this.history[this.history.length - 2]! : null;
    if (el.currentTime > BACK_RESTART_S || !prev) {
      el.currentTime = 0;
      this.nextStarted = false;
      this.sendPos();
      return;
    }
    this.history.splice(-2, 2);
    this.start(prev, 'play');
  }

  /** Crossfade into `track` (from the pool, the queue or Play now). */
  private start(track: Track, src: TrackSource) {
    const cfg = this.cfg;
    if (!cfg || !this.enabled) return;
    const to = this.cur < 0 ? 0 : (1 - this.cur) as 0 | 1;
    const el = this.els[to];
    el.loop = false;
    el.src = track.url;
    this.gain[to] = cfg.crossfadeMs > 0 ? 0 : 1;
    this.target[to] = 1;
    if (this.cur >= 0) this.target[this.cur] = 0;
    this.cur = to;
    this.curTrack = track;
    this.curSrc = src;
    this.nextStarted = false;
    el.loop = cfg.repeat;
    // After a reload (live update), pick up where this track was.
    if (this.resume) {
      if (this.resume.id === track.id) el.currentTime = this.resume.t;
      this.resume = null;
    }
    if (!this.paused) void el.play().catch(() => this.failed());
    this.history.push(track);
    if (this.history.length > 50) this.history.shift();
    this.setNow(track.id, src);
    this.sendPos();
  }

  /** The resume place, if its track is one the server offers now (pool, queue or Play now): play that first. */
  private resumeTrack(): Track | null {
    const r = this.resume;
    const c = this.cfg;
    if (!r || !c) return null;
    return c.tracks.find((t) => t.id === r.id) ?? c.queue?.find((t) => t.id === r.id) ?? (c.play?.id === r.id ? c.play : null) ?? null;
  }

  private setPaused(p: boolean) {
    if (p === this.paused) return;
    this.paused = p;
    if (this.cur < 0) return;
    const el = this.els[this.cur]!;
    if (p) for (const e of this.els) e.pause();
    else void el.play().catch(() => this.failed());
    this.sendPos();
  }

  /** A track failed to load or play: try the next one, but stop after a few misses in a row. */
  private failed() {
    if (++this.errors >= MAX_ERRORS) {
      this.halted = true;
      this.stopAll();
      return;
    }
    this.nextStarted = true;
    setTimeout(() => {
      this.nextStarted = false;
      this.advance();
    }, 500);
  }

  private stopAll() {
    this.target = [0, 0];
    this.cur = -1;
    this.curTrack = null;
    this.curSrc = 'pool';
    this.nextStarted = false;
    this.setNow(null);
  }

  private sendPos() {
    this.posLeftMs = POS_EVERY_MS;
    if (this.cur < 0 || !this.curTrack) return;
    const el = this.els[this.cur]!;
    const d = el.duration;
    const p = { id: this.curTrack.id, t: Math.max(0, el.currentTime || 0), d: Number.isFinite(d) && d > 0 ? d : null, paused: this.paused };
    try {
      this.opts.pos?.(p);
      this.opts.persist?.save({ id: p.id, t: p.t, at: Date.now() });
    } catch {
      /* display/convenience only */
    }
  }

  private setNow(id: number | null, src?: TrackSource) {
    const same = (this.nowId ?? null) === id && src !== 'queue'; // nothing reported yet counts as "nothing playing": no need to say so
    this.nowId = id;
    if (same) return;
    try {
      this.report(id, src, src === 'queue' ? this.takenQv : undefined);
    } catch {
      /* the report is only a display hint for the GM; music must carry on */
    }
  }
}
