<script lang="ts">
  /**
   * A smaller copy of the TV finale on the phone (Tate, Nov 27), in step with the TV: same server clock
   * (the GM's step/pause included). Collapse → podium 3rd/2nd/1st → recap and award slides. The statement follows.
   */
  import { t } from '@shared/copy';
  import { goldTv } from '@shared/format';
  import { finalePhase, slideBody, slideTitle } from '@shared/recapText';
  import Avatar from '@shared/Avatar.svelte';
  import type { PlayerState } from '@shared/types';

  let { s, now }: { s: PlayerState; now: number } = $props();
  const f = $derived(s.finale!);
  const total = $derived(finalePhase(f, 0).total);
  const ctl = $derived(s.night?.finaleCtl ?? null);
  const start = $derived((s.night!.recapUntil ?? s.night!.serverTime) - total * 1000);
  const el = $derived(Math.max(0, ctl ? (ctl.pausedEl ?? (now - ctl.start) / 1000) : (now - start) / 1000));
  const at = $derived(finalePhase(f, el));
  const pl = (id: number) => s.players.find((p) => p.id === id);
  const name = (id: number) => pl(id)?.displayName ?? '?';
  const crash = $derived(Math.max(0, 1 - el / (f.timing.collapseSeconds * 0.7)));
  const shown = $derived(f.podium.filter((p) => p.rank > 3 - at.revealed).sort((a, b) => a.rank - b.rank));
  const me = $derived(s.me?.id ?? null);
</script>

<div class="pf">
  {#if at.phase === 'collapse'}
    <div class="col">
      <p class="mono rep">{t('tv.special_report')}</p>
      <div class="ticks mono">
        {#each s.market.slice(0, 8) as m (m.id)}<span>{m.ticker} <b>{(m.price * crash).toFixed(2)}</b> ▼</span>{/each}
      </div>
      {#if crash < 0.15}<h2 class="head">{t('tv.collapse')}</h2>{/if}
    </div>
  {:else if at.phase === 'podium'}
    <h2 class="ttl">{t('tv.podium')}</h2>
    {#each shown as p (p.playerId)}
      {@const q = pl(p.playerId)}
      <div class="row r{p.rank}" class:me={p.playerId === me}>
        <span class="mono place">{t(`tv.place.${p.rank}`)}</span>
        <Avatar name={q?.displayName ?? '?'} color={q?.color} src={q?.avatarPath} size={40} />
        <span class="grow">{name(p.playerId)}</span>
        <span class="mono gold">{goldTv(p.goldH)}</span>
      </div>
    {/each}
  {:else if at.phase === 'recap' && at.slide}
    {@const x = at.slide}
    {#key at.index}
      <div class="card" class:award={x.id === 'award'}>
        <h2 class="ttl">{slideTitle(x)}</h2>
        {#if 'playerId' in x}
          {@const q = pl(x.playerId)}
          <div class="hero" class:me={x.playerId === me}>
            <Avatar name={q?.displayName ?? '?'} color={q?.color} src={q?.avatarPath} size={64} />
            <b>{name(x.playerId)}</b>
          </div>
        {:else if x.id === 'hours'}
          {#each x.leaders as l (l.playerId)}<p>{name(l.playerId)} · <span class="mono">{l.hours} h</span></p>{/each}
        {:else if x.id === 'achievements'}
          {#each x.items as a, i (i)}<p class="small">{name(a.playerId)} — <strong>{t(`achievements.${a.type}.name`)}</strong></p>{/each}
        {/if}
        {#if slideBody(x, name)}<p class="body">{slideBody(x, name)}</p>{/if}
        <p class="small muted mono">{at.index + 1} / {f.slides.length}</p>
      </div>
    {/key}
  {:else}
    <h2 class="ttl">{t('phone.ended_title')}</h2>
    <p class="muted">{t('tv.statements_ready')}</p>
  {/if}
</div>

<style>
  .pf {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 1rem;
    min-height: 100%;
    justify-content: center;
    text-align: center;
  }
  .rep {
    color: var(--down, #e0524f);
    letter-spacing: 0.12em;
  }
  .ticks {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.3rem 0.8rem;
    font-size: 0.8rem;
    color: var(--down, #e0524f);
  }
  .head {
    font-size: 1.3rem;
    animation: pop 0.5s cubic-bezier(0.2, 1.6, 0.4, 1);
  }
  .ttl {
    font-size: 1.25rem;
    margin: 0 0 0.4rem;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    padding: 0.6rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--panel);
    text-align: left;
    animation: rise 0.6s cubic-bezier(0.2, 1.4, 0.4, 1) both;
  }
  .row.r1 {
    border-color: var(--accent);
    box-shadow: 0 0 18px color-mix(in srgb, var(--accent) 35%, transparent);
  }
  .row .grow {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .place {
    width: 2.2rem;
  }
  .me {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.5rem;
    padding: 1rem;
    border: 1px solid var(--line);
    border-radius: 16px;
    background: var(--panel);
    animation: rise 0.55s cubic-bezier(0.2, 1.4, 0.4, 1) both;
    overflow-wrap: anywhere;
  }
  .card.award {
    border-color: var(--accent);
  }
  .hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.35rem;
    border-radius: 12px;
    padding: 0.3rem 0.6rem;
  }
  .body {
    margin: 0;
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(18px) scale(0.96);
    }
  }
  @keyframes pop {
    from {
      opacity: 0;
      transform: scale(0.7);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .row,
    .card,
    .head {
      animation: none;
    }
  }
</style>
