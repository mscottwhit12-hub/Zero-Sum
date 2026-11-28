/**
 * Never zoom (Tate, Nov 28): the screens are always shown zoomed out on iPhones and iPads.
 *  - The viewport meta (maximum-scale=1, user-scalable=no) stops the zoom-in when a text box is focused and, in the
 *    home-screen app, pinch zoom.
 *  - `touch-action: manipulation` on everything (base.css) turns off double-tap zoom without slowing taps, so rapid
 *    tapping (the Minter, steppers) still counts every tap.
 *  - Safari in a normal tab ignores user-scalable=no for pinches; its own gesture events are cancelled here. Our own
 *    two-finger gestures (photo crop) use pointer events, which still arrive.
 */
export function noZoom() {
  if (typeof document === 'undefined') return;
  const stop = (e: Event) => e.preventDefault();
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, stop, { passive: false });
}
