<script lang="ts">
  /**
   * The TV's music, controlled from the GM console (Master only): what is playing, a seek bar the GM drags to jump
   * around (the TV follows within about a second), back / pause-play / skip, and (full view) the up-next queue.
   * The compact view is the Dashboard's now-playing bar. Position comes from the TV (`music:pos`, every ~2 s and on
   * every jump); between reports the bar runs on by itself.
   */
  import { onDestroy } from 'svelte';
  import { post } from '@shared/api';
  import { t } from '@shared/copy';
  import { run } from '@shared/ui';
  import type { GmState, MusicPos } from '@shared/types';

  let { gs, master, compact = false }: { gs: GmState | null; master: boolean; compact?: boolean } = $props();
  const music = $derived(gs?.gm?.music ?? null);
  const queue = $derived(music?.queue ?? []);

  /** The latest place in the track: from the TV's live reports, else the state's copy. `recv` is when it was true here. */
  let live = $state<(MusicPos & { recv: number }) | null>(null);
  const fromState = $derived(music?.pos ? { ...music.pos, recv: Date.now() - (music.pos.age ?? 0) } : null);
  const onPos = (e: Event) => {
    const d = (e as CustomEvent).detail as MusicPos;
    if (d && typeof d.id === 'number') live = { ...d, recv: Date.now() };
  };
  window.addEventListener('gn:music-pos', onPos);
  let now = $state(Date.now());
  const timer = setInterval(() => (now = Date.now()), 250);
  onDestroy(() => {
    clearInterval(timer);
    window.removeEventListener('gn:music-pos', onPos);
  });

  const nowId = $derived(music?.now?.id ?? null);
  const pos = $derived.by(() => {
    const p = live && live.id === nowId ? live : fromState && fromState.id === nowId ? fromState : null;
    if (!p) return null;
    const run_ = !p.paused && !music?.paused;
    const t0 = run_ ? p.t + (now - p.recv) / 1000 : p.t;
    return { t: p.d ? Math.min(p.d, t0) : t0, d: p.d };
  });
  const paused = $derived(!!music?.paused);

  // Seek: the bar shows the dragged place while the finger is down; letting go sends it.
  let drag = $state<number | null>(null);
  const shown = $derived(drag ?? pos?.t ?? 0);
  const mmss = (s: number) => {
    const v = Math.max(0, Math.floor(s));
    const h = Math.floor(v / 3600);
    const m = Math.floor((v % 3600) / 60);
    const sec = String(v % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  };
  async function seek(e: Event) {
    const v = Number((e.currentTarget as HTMLInputElement).value);
    drag = null;
    if (nowId == null || !Number.isFinite(v)) return;
    live = { id: nowId, t: v, d: pos?.d ?? null, paused, recv: Date.now() };
    await run(() => post('/api/music', { seek: { id: nowId, t: v } }));
  }
  const music$ = (body: unknown) => run(() => post('/api/music', body));
  const can = $derived(master && !!music && music.mode !== 'off');
</script>

{#snippet icon(k: 'back' | 'play' | 'pause' | 'skip')}
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="currentColor">
    {#if k === 'back'}<rect x="4" y="5" width="2.6" height="14" rx="1" /><path d="M20 5.5v13a1 1 0 0 1-1.5.86L8.2 13.3a1.5 1.5 0 0 1 0-2.6l10.3-6.06A1 1 0 0 1 20 5.5z" />
    {:else if k === 'skip'}<rect x="17.4" y="5" width="2.6" height="14" rx="1" /><path d="M4 5.5v13a1 1 0 0 0 1.5.86l10.3-6.06a1.5 1.5 0 0 0 0-2.6L5.5 4.64A1 1 0 0 0 4 5.5z" />
    {:else if k === 'play'}<path d="M7 4.8v14.4a1 1 0 0 0 1.52.85l11.3-7.2a1 1 0 0 0 0-1.7L8.52 3.95A1 1 0 0 0 7 4.8z" />
    {:else}<rect x="6" y="4.5" width="4" height="15" rx="1.2" /><rect x="14" y="4.5" width="4" height="15" rx="1.2" />{/if}
  </svg>
{/snippet}

<div class="np" class:compact role="group" aria-label={t('gm.music.player')}>
  <div class="title" role="status" aria-live="polite">
    {#if compact}<span class="muted small">{t('gm.music.now_playing')}</span>{/if}
    {#if music?.now}
      <b class="name">{music.now.name}</b>{#if paused}<span class="badge warn">{t('gm.music.paused')}</span>{/if}
    {:else}
      <span class="muted">{music?.mode === 'off' ? t('gm.music.mode_off') : t('gm.music.nothing')}</span>
    {/if}
  </div>
  <div class="seek">
    <span class="mono small tm">{mmss(shown)}</span>
    <input
      type="range"
      min="0"
      max={pos?.d ? Math.floor(pos.d) : 1}
      step="1"
      value={Math.floor(shown)}
      disabled={!master || !music?.now || !pos?.d}
      aria-label={t('gm.music.seek')}
      oninput={(e) => (drag = Number((e.currentTarget as HTMLInputElement).value))}
      onchange={seek}
    />
    <span class="mono small tm">{pos?.d ? mmss(pos.d) : '–:––'}</span>
  </div>
  <div class="ctl">
    <button aria-label={t('gm.music.back')} title={t('gm.music.back_hint')} disabled={!can} onclick={() => music$({ back: true })}>{@render icon('back')}</button>
    <button class="primary" aria-label={paused ? t('gm.music.play') : t('gm.music.pause')} disabled={!can || (!music?.now && !paused)} onclick={() => music$({ pause: !paused })}>{@render icon(paused ? 'play' : 'pause')}</button>
    <button aria-label={t('gm.music.skip')} disabled={!can || (!music?.matching && !queue.length)} onclick={() => music$({ skip: true })}>{@render icon('skip')}</button>
    {#if compact && queue.length}<span class="muted small">{t('gm.music.up_next', { n: queue.length, name: queue[0]!.name })}</span>{/if}
  </div>
  {#if !compact}
    <h3 class="small muted">{t('gm.music.queue_title')}</h3>
    {#if queue.length}
      <ol class="queue">
        {#each queue as q, i (`${i}:${q.id}`)}
          <li class="spread">
            <span class="qn">{q.name}</span>
            <span class="row">
              <button class="small" aria-label={t('gm.music.queue_up', { name: q.name })} disabled={!master || i === 0} onclick={() => music$({ queue: { move: { from: i, to: i - 1 } } })}>↑</button>
              <button class="small" aria-label={t('gm.music.queue_down', { name: q.name })} disabled={!master || i === queue.length - 1} onclick={() => music$({ queue: { move: { from: i, to: i + 1 } } })}>↓</button>
              <button class="small danger" aria-label={t('gm.music.queue_remove', { name: q.name })} disabled={!master} onclick={() => music$({ queue: { remove: i } })}>✕</button>
            </span>
          </li>
        {/each}
      </ol>
      <div class="row"><button class="small" disabled={!master} onclick={() => music$({ queue: { clear: true } })}>{t('gm.music.queue_clear')}</button></div>
    {:else}
      <p class="muted small">{t('gm.music.queue_empty')}</p>
    {/if}
  {/if}
</div>

<style>
  .np { display: grid; gap: 0.35rem; margin: 0.4rem 0; }
  .title { display: flex; gap: 0.5rem; align-items: baseline; flex-wrap: wrap; min-width: 0; font-size: 1.05rem; }
  .name { overflow-wrap: anywhere; }
  .seek { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 0.5rem; align-items: center; }
  .seek input { width: 100%; min-width: 0; }
  .tm { min-width: 2.8rem; text-align: center; }
  .ctl { display: flex; gap: 0.4rem; align-items: center; flex-wrap: wrap; }
  .ctl button { min-width: 3rem; display: inline-flex; align-items: center; justify-content: center; }
  .queue { margin: 0; padding-left: 1.4rem; display: grid; gap: 0.25rem; }
  .queue li { gap: 0.5rem; }
  .qn { min-width: 0; overflow-wrap: anywhere; }
  .compact .title { font-size: 1rem; }
</style>
