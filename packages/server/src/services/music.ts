/**
 * Music (tag-driven background tracks on the TV). A track is a sound of kind 'ambient' with tags.
 *  - Manual: the Master picks tags; the pool is every track that has ALL of them.
 *  - Auto: a running game's library sound theme counts as a tag and wins; otherwise the night's state picks a tag
 *    through the rules in the audio settings (e.g. joins open → lobby). A track tagged only "ambient" is never
 *    auto-picked unless a rule points at that tag. No matching track = quiet.
 *  - Off: the same flag as the old "ambient off" button.
 * The TV shuffles the pool itself (no repeats until every track has played), crossfades, plays the GM's queue and
 * "Play now" picks first, follows pause / seek / back, never dips under sound effects (Tate, Nov 28) and
 * reports what it is playing back so the GM console can show it. Master-only controls; volume/fades are settings.
 */
import { EVENT_SOUND_IDS } from '@gn/engine';
import { bad, notFound, type Ctx } from '../context';
import { audit } from './audit';
import { masterOnly, type GmAuth } from './gm';
import { ambientOff, normTags, toInfo, type SoundInfo, type SoundRow } from './sounds';
import { currentNight, type NightState } from './state';

export const RULE_KEYS = ['setup', 'joins_open', 'live', 'final_round', 'paused', 'ended'] as const;
export type RuleKey = (typeof RULE_KEYS)[number];

export interface AudioSettings {
  /** Music volume on the TV, 0–100. */
  volume: number;
  /** Seconds to crossfade between tracks (0 = hard cut). */
  crossfadeSeconds: number;
  /** Auto mode: night state → the tag to play ('' = quiet). */
  rules: Record<RuleKey, string>;
  /** Event and Soundboard sounds on the TV, 0–100 (separate from the music). */
  sfxVolume: number;
  /** Event sounds switched off (ids from the engine's EVENT_SOUNDS). */
  eventsOff: string[];
}

export const AUDIO_DEFAULTS: AudioSettings = {
  volume: 60,
  crossfadeSeconds: 4,
  rules: { setup: '', joins_open: 'lobby', live: 'focus', final_round: 'tense', paused: 'intermission', ended: 'celebration' },
  sfxVolume: 80,
  eventsOff: [],
};

const RANGES = {
  volume: [0, 100],
  crossfadeSeconds: [0, 15],
  sfxVolume: [0, 100],
} as const;

const SETTINGS_KEY = 'audio_settings';

/** Never throws: anything unreadable or out of range in the stored settings falls back to its default. */
export function getAudioSettings(ctx: Ctx): AudioSettings {
  let saved: unknown = {};
  try {
    const row = ctx.db.prepare('SELECT value FROM meta WHERE key = ?').get(SETTINGS_KEY) as { value: string } | undefined;
    saved = row ? JSON.parse(row.value) : {};
  } catch {
    saved = {};
  }
  const o = saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {};
  const num = (k: keyof typeof RANGES): number => {
    const v = o[k];
    const [lo, hi] = RANGES[k];
    return typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : AUDIO_DEFAULTS[k];
  };
  const r = o.rules && typeof o.rules === 'object' && !Array.isArray(o.rules) ? (o.rules as Record<string, unknown>) : {};
  const rules = { ...AUDIO_DEFAULTS.rules };
  for (const k of RULE_KEYS) if (typeof r[k] === 'string') rules[k] = normTags(r[k])[0] ?? '';
  const eventsOff = Array.isArray(o.eventsOff) ? o.eventsOff.filter((x): x is string => typeof x === 'string' && EVENT_SOUND_IDS.includes(x)) : [];
  return { volume: num('volume'), crossfadeSeconds: num('crossfadeSeconds'), rules, sfxVolume: num('sfxVolume'), eventsOff };
}

/** Master changes the audio settings. Only the fields sent change; every number is range-checked. */
export function setAudioSettings(ctx: Ctx, actor: GmAuth, input: Partial<Record<keyof typeof RANGES, unknown>> & { rules?: unknown; eventsOff?: unknown }): AudioSettings {
  masterOnly(actor);
  const cur = getAudioSettings(ctx);
  const next: AudioSettings = { ...cur, rules: { ...cur.rules }, eventsOff: [...cur.eventsOff] };
  if (input.eventsOff !== undefined) {
    if (!Array.isArray(input.eventsOff) || input.eventsOff.some((x) => typeof x !== 'string' || !EVENT_SOUND_IDS.includes(x))) throw bad('bad_audio_setting', 'eventsOff must be a list of event sounds.');
    next.eventsOff = [...new Set(input.eventsOff as string[])];
  }
  for (const k of Object.keys(RANGES) as (keyof typeof RANGES)[]) {
    if (input[k] === undefined) continue;
    const v = Number(input[k]);
    const [lo, hi] = RANGES[k];
    if (!Number.isFinite(v) || v < lo || v > hi) throw bad('bad_audio_setting', `${k} must be ${lo}–${hi}.`);
    next[k] = Math.round(v * 10) / 10;
  }
  if (input.rules !== undefined) {
    if (typeof input.rules !== 'object' || input.rules === null) throw bad('bad_audio_setting', 'rules must be an object.');
    for (const k of RULE_KEYS) {
      const v = (input.rules as Record<string, unknown>)[k];
      if (v === undefined) continue;
      if (typeof v !== 'string') throw bad('bad_audio_setting', `The rule for ${k} must be a tag.`);
      const tags = normTags(v);
      if (tags.length > 1) throw bad('bad_audio_setting', `The rule for ${k} takes one tag, not a list.`);
      next.rules[k] = tags[0] ?? '';
    }
  }
  ctx.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(SETTINGS_KEY, JSON.stringify(next));
  audit(ctx, { nightId: null, gmId: actor.gmId, action: 'audio.settings', entity: 'audio', entityId: null, before: cur, after: next });
  const n = currentNight(ctx);
  if (n) ctx.bus.refresh(n.id);
  return next;
}

interface MusicState {
  /** null = Auto. */
  tags: string[] | null;
  repeat: boolean;
  /** Bumped by Skip; the TV moves to the next track when it changes. */
  skip: number;
  /** Up next (track ids), played before the tag pool; the TV takes the head and reports it, then it is dropped. */
  queue: number[];
  /** Queue version: bumped on every queue change, so a stale (or second) TV report can't drop the wrong track. */
  qv: number;
  /** The last "Play now": the TV crossfades to it when `seq` changes. */
  play: { id: number; seq: number } | null;
  /** GM pause (separate from the night's pause). */
  paused: boolean;
  /** The last seek on a track: the TV jumps there when `seq` changes. */
  seek: { id: number; t: number; seq: number } | null;
  /** Bumped by Back: the TV restarts the track (or goes to the previous one near its start). */
  back: number;
  /** Command counter for play and seek. */
  seq: number;
}
const stateKey = (nightId: number) => `music_state:${nightId}`;
export const QUEUE_MAX = 50;
/** Longest seek target the server accepts (seconds); music files can be long mixes. */
const SEEK_MAX_S = 12 * 3600;

const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)).slice(0, QUEUE_MAX) : []);
function getState(ctx: Ctx, nightId: number): MusicState {
  const row = ctx.db.prepare('SELECT value FROM meta WHERE key = ?').get(stateKey(nightId)) as { value: string } | undefined;
  const empty: MusicState = { tags: null, repeat: false, skip: 0, queue: [], qv: 0, play: null, paused: false, seek: null, back: 0, seq: 0 };
  try {
    const v = row ? (JSON.parse(row.value) as Partial<MusicState>) : {};
    const n = (x: unknown) => (Number.isFinite(Number(x)) ? Number(x) : 0);
    const play = v.play && Number.isInteger(v.play.id) ? { id: v.play.id, seq: n(v.play.seq) } : null;
    const seek = v.seek && Number.isInteger(v.seek.id) && Number.isFinite(v.seek.t) ? { id: v.seek.id, t: v.seek.t, seq: n(v.seek.seq) } : null;
    return {
      tags: Array.isArray(v.tags) ? v.tags.filter((x): x is string => typeof x === 'string') : null,
      repeat: !!v.repeat,
      skip: n(v.skip),
      queue: ids(v.queue),
      qv: n(v.qv),
      play,
      paused: !!v.paused,
      seek,
      back: n(v.back),
      seq: n(v.seq),
    };
  } catch {
    return empty;
  }
}
const putState = (ctx: Ctx, nightId: number, s: MusicState) => ctx.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(stateKey(nightId), JSON.stringify(s));

function setOff(ctx: Ctx, nightId: number, off: boolean) {
  const key = `ambient_off:${nightId}`;
  if (off) ctx.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, '1');
  else ctx.db.prepare('DELETE FROM meta WHERE key = ?').run(key);
}

/** Tracks that have ALL of the wanted tags. No tags wanted = nothing. */
export function matchTracks<T extends { tags: string[] }>(tracks: T[], wanted: string[]): T[] {
  if (!wanted.length) return [];
  return tracks.filter((t) => wanted.every((w) => t.tags.includes(w)));
}

export function musicTracks(ctx: Ctx): SoundInfo[] {
  return (ctx.db.prepare("SELECT * FROM sound WHERE kind = 'ambient' ORDER BY name COLLATE NOCASE").all() as SoundRow[]).map(toInfo);
}

/** Which rule applies to the night right now (the final quarter of a live night is its own state). */
export function ruleKeyFor(st: Pick<NightState, 'night' | 'quarters'>): RuleKey | null {
  switch (st.night.status) {
    case 'setup':
      return 'setup';
    case 'joins_open':
      return 'joins_open';
    case 'paused':
      return 'paused';
    case 'ended':
    case 'archived':
      return 'ended';
    case 'live': {
      const last = st.quarters[st.quarters.length - 1];
      return last && st.night.current_quarter === last.n ? 'final_round' : 'live';
    }
    default:
      return null;
  }
}

/** Sound themes of the games running now, newest first, as tags. */
function activeGameTags(ctx: Ctx, nightId: number): string[] {
  const rows = ctx.db
    .prepare(
      `SELECT l.sound_theme AS t FROM game g JOIN library_game l ON l.id = g.library_game_id
       WHERE g.night_id = ? AND g.status = 'active' AND l.sound_theme IS NOT NULL AND l.sound_theme <> ''
       ORDER BY g.started_at DESC, g.id DESC`,
    )
    .all(nightId) as { t: string }[];
  const out: string[] = [];
  for (const r of rows) for (const t of normTags([r.t])) if (!out.includes(t)) out.push(t);
  return out;
}

export interface ResolvedMusic {
  mode: 'off' | 'auto' | 'manual';
  source: 'off' | 'manual' | 'game' | 'rule' | 'none';
  /** The tag (or "a + b" for several) being played, for display. */
  tag: string | null;
  tags: string[];
  tracks: SoundInfo[];
}

export function resolveMusic(ctx: Ctx, st: Pick<NightState, 'night' | 'quarters'>): ResolvedMusic {
  const nightId = st.night.id;
  if (ambientOff(ctx, nightId)) return { mode: 'off', source: 'off', tag: null, tags: [], tracks: [] };
  const all = musicTracks(ctx);
  const ms = getState(ctx, nightId);
  if (ms.tags && ms.tags.length) {
    const tracks = matchTracks(all, ms.tags);
    return { mode: 'manual', source: tracks.length ? 'manual' : 'none', tag: ms.tags.join(' + '), tags: ms.tags, tracks };
  }
  if (st.night.status === 'live') {
    for (const tag of activeGameTags(ctx, nightId)) {
      const tracks = matchTracks(all, [tag]);
      if (tracks.length) return { mode: 'auto', source: 'game', tag, tags: [tag], tracks };
    }
  }
  const rk = ruleKeyFor(st);
  const tag = rk ? getAudioSettings(ctx).rules[rk] : '';
  if (!tag) return { mode: 'auto', source: 'none', tag: null, tags: [], tracks: [] };
  const tracks = matchTracks(all, [tag]);
  return { mode: 'auto', source: tracks.length ? 'rule' : 'none', tag, tags: [tag], tracks };
}

const reported = new Set<string>();
/** Music is optional: if building its payload ever fails, log it once and send a quiet default instead of breaking the broadcast (market, scores...). */
function safely<T>(what: string, build: () => T, fallback: () => T): T {
  try {
    return build();
  } catch (e) {
    const msg = `${what}: ${(e as Error).message}`;
    if (!reported.has(msg)) {
      reported.add(msg);
      console.error(`[music] ${msg}`);
    }
    return fallback();
  }
}

/** What the TV plays. `key` changes when the pool changes (the TV crossfades); `skip` changes on Skip. */
export function musicForTv(ctx: Ctx, st: NightState) {
  return safely(
    'tv payload',
    () => buildTv(ctx, st),
    () => ({ key: 'error|', source: 'none' as const, tag: null as string | null, tracks: [] as TrackRef[], repeat: false, skip: 0, queue: [] as TrackRef[], qv: 0, play: null as (TrackRef & { seq: number }) | null, paused: false, seek: null as { id: number; t: number; seq: number } | null, back: 0, volume: AUDIO_DEFAULTS.volume / 100, crossfadeMs: AUDIO_DEFAULTS.crossfadeSeconds * 1000, sfxVolume: AUDIO_DEFAULTS.sfxVolume / 100, eventsOff: [] as string[], cueUrls: {} as Record<string, string> }),
  );
}

type TrackRef = { id: number; name: string; url: string };
const ref = (t: SoundInfo): TrackRef => ({ id: t.id, name: t.name, url: t.url });

function buildTv(ctx: Ctx, st: NightState) {
  const r = resolveMusic(ctx, st);
  const a = getAudioSettings(ctx);
  const ms = getState(ctx, st.night.id);
  const off = r.mode === 'off';
  const byId = new Map(musicTracks(ctx).map((t) => [t.id, t]));
  const queue = off ? [] : ms.queue.map((id) => byId.get(id)).filter((t): t is SoundInfo => !!t).map(ref);
  const pt = ms.play ? byId.get(ms.play.id) : undefined;
  return {
    key: `${r.source}|${r.tags.join('+')}`,
    source: r.source,
    tag: r.tag,
    tracks: r.tracks.map(ref),
    repeat: ms.repeat,
    skip: ms.skip,
    queue,
    qv: ms.qv,
    play: !off && ms.play && pt ? { ...ref(pt), seq: ms.play.seq } : null,
    paused: ms.paused,
    seek: ms.seek,
    back: ms.back,
    volume: a.volume / 100,
    crossfadeMs: Math.round(a.crossfadeSeconds * 1000),
    sfxVolume: a.sfxVolume / 100,
    eventsOff: a.eventsOff,
    cueUrls: cueUrls(ctx),
  };
}

/** Uploaded replacements for event sounds (newest per event), for the sounds the TV starts itself (the finale's). */
function cueUrls(ctx: Ctx): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of ctx.db.prepare("SELECT * FROM sound WHERE kind = 'cue' AND theme IS NOT NULL ORDER BY id").all() as SoundRow[]) out[r.theme!] = toInfo(r).url;
  return out;
}

// What the TV last said it is playing, per night (memory only; the TV re-reports on load). Keyed by db so tests stay isolated.
const NOW = new WeakMap<object, Map<number, number | null>>();
/** Where the TV is in the track (memory only): seconds in, length, paused, and when it said so (wall clock ms). */
export interface MusicPos {
  id: number;
  t: number;
  d: number | null;
  paused: boolean;
  at: number;
}
const POS = new WeakMap<object, Map<number, MusicPos | null>>();

/**
 * The TV reports the track it just started (or null when it stopped). A track it took from the head of the queue comes
 * with the queue version it saw: the head is dropped only if nothing changed since (two TVs, or a GM edit in between).
 */
export function setNowPlaying(ctx: Ctx, trackId: unknown, from?: unknown, qv?: unknown): void {
  const n = currentNight(ctx);
  if (!n) return;
  const id = typeof trackId === 'number' && Number.isInteger(trackId) ? trackId : null;
  if (id !== null && !ctx.db.prepare("SELECT 1 FROM sound WHERE id = ? AND kind = 'ambient'").get(id)) return;
  let changed = false;
  if (id !== null && from === 'queue') {
    const ms = getState(ctx, n.id);
    // A deleted track still in the stored queue is skipped by the TV; drop it here too so the heads line up.
    const have = new Set(musicTracks(ctx).map((t) => t.id));
    ms.queue = ms.queue.filter((x) => have.has(x));
    if (ms.queue[0] === id && ms.qv === qv) {
      ms.queue.shift();
      ms.qv++;
      putState(ctx, n.id, ms);
      changed = true;
    }
  }
  let m = NOW.get(ctx.db);
  if (!m) NOW.set(ctx.db, (m = new Map()));
  if (m.get(n.id) !== id) {
    m.set(n.id, id);
    changed = true;
  }
  if (id === null) POS.get(ctx.db)?.set(n.id, null);
  if (changed) ctx.bus.refresh(n.id);
}

/** The TV reports its place in the track (every few seconds and on every jump); sent straight to the GM consoles, no full refresh. */
export function setMusicPos(ctx: Ctx, d: unknown): void {
  const n = currentNight(ctx);
  if (!n || !d || typeof d !== 'object') return;
  const o = d as Record<string, unknown>;
  if (!Number.isInteger(o.id) || typeof o.t !== 'number' || !Number.isFinite(o.t) || o.t < 0) return;
  const dur = typeof o.d === 'number' && Number.isFinite(o.d) && o.d > 0 ? o.d : null;
  const pos: MusicPos = { id: o.id as number, t: Math.min(o.t, dur ?? SEEK_MAX_S), d: dur, paused: !!o.paused, at: Date.now() };
  let m = POS.get(ctx.db);
  if (!m) POS.set(ctx.db, (m = new Map()));
  m.set(n.id, pos);
  ctx.bus.gm('music:pos', pos);
}

/** GM console: the mode, the manual tags, what is resolved and what the TV says is playing. */
export function musicForGm(ctx: Ctx, st: NightState) {
  return safely(
    'gm payload',
    () => buildGm(ctx, st),
    () => ({ mode: 'auto' as 'off' | 'auto' | 'manual', tags: [] as string[], repeat: false, source: 'none' as ResolvedMusic['source'], tag: null as string | null, matching: 0, now: null as { id: number; name: string; tags: string[] } | null, queue: [] as { id: number; name: string }[], paused: false, pos: null as (MusicPos & { age: number }) | null }),
  );
}

function buildGm(ctx: Ctx, st: NightState) {
  const r = resolveMusic(ctx, st);
  const ms = getState(ctx, st.night.id);
  const nowId = NOW.get(ctx.db)?.get(st.night.id) ?? null;
  const byId = new Map(musicTracks(ctx).map((t) => [t.id, t]));
  const now = nowId !== null && r.mode !== 'off' ? byId.get(nowId) : undefined;
  const p = POS.get(ctx.db)?.get(st.night.id) ?? null;
  return {
    mode: r.mode,
    tags: ms.tags ?? [],
    repeat: ms.repeat,
    source: r.source,
    tag: r.tag,
    matching: r.tracks.length,
    now: now ? { id: now.id, name: now.name, tags: now.tags } : null,
    queue: ms.queue.map((id) => byId.get(id)).filter((t): t is SoundInfo => !!t).map((t) => ({ id: t.id, name: t.name })),
    paused: ms.paused,
    pos: p && now && p.id === now.id ? { ...p, age: Math.max(0, Date.now() - p.at) } : null,
  };
}

function ambientTrack(ctx: Ctx, v: unknown): SoundInfo {
  const id = Number(v);
  const t = Number.isInteger(id) ? musicTracks(ctx).find((x) => x.id === id) : undefined;
  if (!t) throw bad('track_not_found', 'That track is not in the music library.');
  return t;
}

export interface MusicInput {
  mode?: unknown;
  tags?: unknown;
  repeat?: unknown;
  skip?: unknown;
  /** Play this track now (crossfades in over whatever is playing; turns music back on). */
  play?: unknown;
  /** Edit the up-next list: { add: id } | { remove: index } | { move: { from, to } } | { clear: true }. */
  queue?: unknown;
  pause?: unknown;
  /** Jump within the track that is playing: { id, t } (seconds). */
  seek?: unknown;
  back?: unknown;
}

/** Master: Auto, Manual (tags), Off, Repeat, Skip, Play now, the queue, pause, seek, back. Any of them can be sent alone. */
export function musicAction(ctx: Ctx, actor: GmAuth, input: MusicInput) {
  masterOnly(actor);
  const n = currentNight(ctx);
  if (!n) throw notFound('no_night');
  const ms = getState(ctx, n.id);
  const before = { off: ambientOff(ctx, n.id), tags: ms.tags, repeat: ms.repeat, queue: [...ms.queue], paused: ms.paused };
  if (input.mode !== undefined) {
    if (input.mode === 'off') setOff(ctx, n.id, true);
    else if (input.mode === 'auto') {
      setOff(ctx, n.id, false);
      ms.tags = null;
    } else if (input.mode === 'manual') {
      const tags = normTags(input.tags);
      if (!tags.length) throw bad('bad_tags', 'Pick at least one tag.');
      if (!matchTracks(musicTracks(ctx), tags).length) throw bad('no_tracks_match', 'No track has all of those tags.');
      setOff(ctx, n.id, false);
      ms.tags = tags;
    } else throw bad('bad_music_mode', 'Music mode must be auto, manual or off.');
  }
  if (input.repeat !== undefined) {
    if (typeof input.repeat !== 'boolean') throw bad('bad_music_repeat', 'Repeat must be on or off.');
    ms.repeat = input.repeat;
  }
  if (input.play !== undefined) {
    const t = ambientTrack(ctx, input.play);
    setOff(ctx, n.id, false);
    ms.play = { id: t.id, seq: ++ms.seq };
    ms.paused = false;
  }
  if (input.queue !== undefined) {
    const q = input.queue && typeof input.queue === 'object' ? (input.queue as Record<string, unknown>) : null;
    if (!q) throw bad('bad_queue', 'Say what to do with the queue.');
    if (q.add !== undefined) {
      if (ms.queue.length >= QUEUE_MAX) throw bad('queue_full', `The queue holds up to ${QUEUE_MAX} tracks.`);
      ms.queue.push(ambientTrack(ctx, q.add).id);
    } else if (q.remove !== undefined) {
      const i = Number(q.remove);
      if (!Number.isInteger(i) || i < 0 || i >= ms.queue.length) throw bad('bad_queue', 'That track is no longer in the queue.');
      ms.queue.splice(i, 1);
    } else if (q.move !== undefined) {
      const m = q.move && typeof q.move === 'object' ? (q.move as Record<string, unknown>) : {};
      const from = Number(m.from);
      const to = Number(m.to);
      if (![from, to].every((x) => Number.isInteger(x) && x >= 0 && x < ms.queue.length)) throw bad('bad_queue', 'That track is no longer in the queue.');
      const [id] = ms.queue.splice(from, 1);
      ms.queue.splice(to, 0, id!);
    } else if (q.clear === true) ms.queue = [];
    else throw bad('bad_queue', 'Say what to do with the queue.');
    ms.qv++;
  }
  if (input.pause !== undefined) {
    if (typeof input.pause !== 'boolean') throw bad('bad_music_pause', 'Pause must be on or off.');
    ms.paused = input.pause;
  }
  if (input.seek !== undefined) {
    const sk = input.seek && typeof input.seek === 'object' ? (input.seek as Record<string, unknown>) : {};
    const t = Number(sk.t);
    if (!Number.isFinite(t) || t < 0 || t > SEEK_MAX_S) throw bad('bad_seek', 'That is not a place in the track.');
    const tr = ambientTrack(ctx, sk.id);
    ms.seek = { id: tr.id, t: Math.round(t * 10) / 10, seq: ++ms.seq };
  }
  if (input.back === true) {
    ms.back += 1;
    ms.paused = false;
  }
  if (input.skip === true) {
    ms.skip += 1;
    ms.paused = false;
  }
  putState(ctx, n.id, ms);
  // Seeks and pauses are frequent and harmless; keep the audit log for the changes that matter.
  if (input.seek === undefined)
    audit(ctx, {
      nightId: n.id,
      gmId: actor.gmId,
      action: 'music.set',
      entity: 'music',
      entityId: null,
      before,
      after: { off: ambientOff(ctx, n.id), tags: ms.tags, repeat: ms.repeat, queue: ms.queue, paused: ms.paused, skip: input.skip === true, play: input.play ?? null, back: input.back === true },
    });
  ctx.bus.refresh(n.id);
  return { ok: true };
}
