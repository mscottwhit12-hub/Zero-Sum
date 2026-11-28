<script lang="ts">
  /**
   * Live-update safety, on every screen (phone, GM, TV):
   *  - The server says it is restarting → a calm "updating" cover until it's back (taps can't fail half-way).
   *  - A newer version is live → reload by itself once it's safe: nothing being typed, no dialog open, no recent touch.
   *    Typed text that hasn't been sent keeps the old version running and shows an "Update ready" button instead.
   */
  import { linkUp, restarting, serverBuild, updateReady } from './socket';

  /** `onreload`: save what's on screen (e.g. the open phone app) just before an update reload. */
  let { brand = 'Compliance', onreload }: { brand?: string; onreload?: () => void } = $props();
  // Loop guard: if a reload for this server version didn't bring this screen up to it (e.g. a cached page), never
  // reload by itself again for that version; the "Update ready" button stays available.
  const KEY = 'gn_update_reload_for';
  const triedFor = (() => {
    try {
      return sessionStorage.getItem(KEY);
    } catch {
      return null;
    }
  })();
  const reload = () => {
    try {
      onreload?.();
      sessionStorage.setItem(KEY, $serverBuild ?? '');
    } catch {
      /* nothing to keep */
    }
    location.reload();
  };
  const QUIET_MS = 4000;
  let lastTouch = Date.now();
  let waiting = $state(false);
  const typed = new Set<HTMLInputElement | HTMLTextAreaElement>();

  const editable = (el: Element | null) =>
    !!el && (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && !['button', 'submit', 'checkbox', 'radio', 'range'].includes(el.type)) || (el as HTMLElement).isContentEditable);

  function unsent(): boolean {
    for (const el of typed) {
      if (!el.isConnected || !el.value.trim()) typed.delete(el);
    }
    return typed.size > 0;
  }
  const dialogOpen = () => !!document.querySelector('dialog[open], [aria-modal="true"], [role="dialog"]:not([hidden])');
  function safeNow(now = Date.now()) {
    return !editable(document.activeElement) && !dialogOpen() && !unsent() && now - lastTouch >= QUIET_MS;
  }

  $effect(() => {
    const touch = () => (lastTouch = Date.now());
    const input = (e: Event) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) typed.add(t);
    };
    const evs = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const ev of evs) addEventListener(ev, touch, { capture: true, passive: true });
    addEventListener('input', input, { capture: true });
    return () => {
      for (const ev of evs) removeEventListener(ev, touch, { capture: true });
      removeEventListener('input', input, { capture: true });
    };
  });

  // Reload when safe; after 20 s of waiting, offer a button.
  $effect(() => {
    if (!$updateReady || !$linkUp) return;
    const since = Date.now();
    const auto = triedFor !== $serverBuild;
    const h = setInterval(() => {
      if (auto && safeNow()) reload();
      else if (!auto || Date.now() - since > 20_000) waiting = true;
    }, 1000);
    return () => clearInterval(h);
  });
</script>

{#if $restarting && !$linkUp}
  <div class="ug-cover" role="status" aria-live="polite" data-update-cover>
    <div class="ug-box">
      <b>{brand} is updating the system.</b>
      <span>Back in a moment. Nothing you've done is lost.</span>
    </div>
  </div>
{:else if waiting && $updateReady}
  <button class="ug-ready" onclick={reload} data-update-ready>Update ready · tap to reload</button>
{/if}

<style>
  .ug-cover {
    position: fixed;
    inset: 0;
    z-index: 10000;
    display: grid;
    place-items: center;
    padding: 1rem;
    background: color-mix(in srgb, var(--bg, #111) 82%, transparent);
    backdrop-filter: blur(3px);
  }
  .ug-box {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    max-width: 22rem;
    padding: 1rem 1.2rem;
    border-radius: 14px;
    text-align: center;
    background: var(--panel, #222);
    color: var(--ink, var(--text, #eee));
    border: 1px solid var(--line, #444);
  }
  .ug-ready {
    position: fixed;
    left: 50%;
    bottom: calc(5.5rem + env(safe-area-inset-bottom, 0px));
    transform: translateX(-50%);
    z-index: 9999;
    min-height: 44px;
    padding: 0 1rem;
    border-radius: 999px;
    max-width: calc(100vw - 2rem);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
