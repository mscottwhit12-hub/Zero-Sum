/**
 * Event sounds on the TV (see engine `sfx.ts` for the catalogue). The server decides WHEN (a public feed entry, a
 * quarter change, a pause...); the TV plays the GM's uploaded file for that event if there is one, else its own
 * synthesized sound. The Master can switch each event off (audio settings `eventsOff`). Only public events make a
 * sound, so a sound never gives away anything the room can't already see.
 */
import { BOARD_SOUND_IDS, EVENT_SOUND_IDS, FEED_SOUND } from '@gn/engine';
import { bad, type Ctx } from '../context';
import { getAudioSettings } from './music';
import { toInfo, type SoundRow } from './sounds';

/** Burst guard: the same event at most once per this many ms (e.g. several players joining at once). */
const SAME_EVENT_MS = 700;
const last = new WeakMap<object, Map<string, number>>();

export function playEvent(ctx: Ctx, id: string): void {
  try {
    if (!EVENT_SOUND_IDS.includes(id)) return;
    if (getAudioSettings(ctx).eventsOff.includes(id)) return;
    let m = last.get(ctx.db);
    if (!m) last.set(ctx.db, (m = new Map()));
    const now = Date.now();
    if (now - (m.get(id) ?? 0) < SAME_EVENT_MS) return;
    m.set(id, now);
    const r = ctx.db.prepare("SELECT * FROM sound WHERE kind = 'cue' AND theme = ? ORDER BY id DESC LIMIT 1").get(id) as SoundRow | undefined;
    ctx.bus.tv('sound:play', { cue: id, url: r ? toInfo(r).url : null });
  } catch {
    /* a sound must never break what caused it */
  }
}

/** A public feed entry was written: play its event sound, if it has one. */
export function playFeedSound(ctx: Ctx, message: string): void {
  const id = FEED_SOUND[message];
  if (id) playEvent(ctx, id);
}

/** A built-in Soundboard button (synthesized on the TV). */
export function playBoardSound(ctx: Ctx, id: unknown): void {
  if (typeof id !== 'string' || !BOARD_SOUND_IDS.includes(id)) throw bad('bad_sound', 'That sound is not on the built-in Soundboard.');
  ctx.bus.tv('sound:play', { synth: id });
}
