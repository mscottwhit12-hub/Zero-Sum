/**
 * Phone sounds (Tate, Nov 28): each phone plays its own events (trade done, message, tip, gift, challenge, challenge
 * won, the incoming call) only while the app is open on screen, and only while the player's Sound switch (Profile) is
 * on (default on). Browsers need a tap before audio can start, so the audio wakes on the first touch. An iPhone on
 * silent may stay quiet.
 */
import { playSfx } from '@shared/sfx';

const KEY = 'gn_sound';
const VOLUME = 0.7;
let ctx: AudioContext | null = null;

export function soundOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}
export function setSoundOn(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    /* the switch then only lasts this visit */
  }
  if (on) wake();
}

/** Create / resume the audio context (must happen inside a tap the first time). */
function wake() {
  try {
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!C) return;
    ctx = ctx ?? new C();
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  } catch {
    ctx = null;
  }
}

let armed = false;
/** Call once at start: the first tap anywhere unlocks audio for the rest of the visit. */
export function armPhoneSound() {
  if (armed || typeof window === 'undefined') return;
  armed = true;
  const unlock = () => {
    if (soundOn()) wake();
  };
  for (const ev of ['pointerdown', 'touchend', 'keydown']) window.addEventListener(ev, unlock, { passive: true });
}

/** Play one of the phone's sounds, if the app is on screen and the switch is on. */
export function phoneSound(id: string) {
  if (!soundOn() || typeof document === 'undefined' || document.visibilityState !== 'visible') return;
  if (!ctx || ctx.state !== 'running') return;
  playSfx(ctx, id, VOLUME);
}
