<script lang="ts">
  /**
   * The sub-GM's Desk (simplified console, Tate Nov 27): night status without money, everything waiting on a GM
   * (join requests, challenge claims, players' board-app entries) and the games to run.
   */
  import { get, post } from '@shared/api';
  import { nightNow } from '@shared/socket';
  import { run } from '@shared/ui';
  import type { GameInfo, GmState } from '@shared/types';
  import { confirmStart, playerName } from '../lib';

  let { gs, onboard, onresult }: { gs: GmState | null; onboard: (gameId: number) => void; onresult: (g: GameInfo) => void } = $props();
  let now = $state(Date.now());
  $effect(() => {
    const h = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(h);
  });
  const night = $derived(gs?.night ?? null);
  const clock = (ms: number) => `${Math.floor(ms / 3_600_000)}:${String(Math.floor((ms % 3_600_000) / 60_000)).padStart(2, '0')}`;
  const elapsed = $derived(night ? clock(Math.max(0, nightNow(night, now))) : '');
  const length = $derived(night ? clock(night.lengthMinutes * 60_000) : '');
  const tickIn = $derived.by(() => {
    if (!night?.lastTickAt || night.status !== 'live') return null;
    const offset = night.serverTime - Date.now();
    const next = night.lastTickAt + night.tickSeconds * 1000 - (now + offset);
    return Math.max(0, Math.ceil(next / 1000));
  });

  const requests = $derived(gs?.gm?.requests ?? []);
  const claims = $derived((gs?.gm?.challenges ?? []).filter((c) => c.status === 'accepted' && c.claimedAt != null));
  const active = $derived((gs?.games ?? []).filter((g) => g.status === 'active'));
  const soon = $derived((gs?.games ?? []).filter((g) => g.status === 'scheduled').sort((a, b) => (a.plannedStart ?? 0) - (b.plannedStart ?? 0)).slice(0, 3));
  const tableName = (id: number | null) => gs?.gm?.seating.find((t) => t.id === id)?.name ?? null;

  // Players' entries from the Risk / Catan apps, per running board game (they live on the board).
  let pending = $state<Record<number, number>>({});
  $effect(() => {
    const ids = active.filter((g) => g.board).map((g) => g.id);
    void gs?.gm?.tickCount;
    for (const id of ids)
      get<{ claims?: { status: string }[] }>(`/api/games/${id}/board`)
        .then((r) => (pending = { ...pending, [id]: (r.claims ?? []).filter((c) => c.status === 'pending').length }))
        .catch(() => {});
  });
  const boardWaiting = $derived(active.filter((g) => (pending[g.id] ?? 0) > 0));
  const waiting = $derived(requests.length + claims.length + boardWaiting.length);

  const decide = (id: number, ok: boolean) => run(() => post(`/api/requests/${id}/${ok ? 'approve' : 'deny'}`), ok ? 'Approved' : 'Denied');
  const resolve = (id: number, success: boolean) => run(() => post(`/api/challenges/${id}/resolve`, { success }), success ? 'Approved: reward paid' : 'Marked failed');
  const notYet = (id: number) => run(() => post(`/api/challenges/${id}/not-yet`), 'Sent back: not yet');
  const start = (g: GameInfo) => confirmStart(gs, g) && run(() => post(`/api/games/${g.id}/start`), `${g.name} started`);
  const time = (ms: number | null) => (ms ? new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
  const mins = (ms: number) => `${Math.floor(ms / 60_000)}m`;
  const leader = (g: GameInfo) => (g.leaderId != null ? `${playerName(gs, g.leaderId)}${g.scores[g.leaderId] != null ? ` · ${g.scores[g.leaderId]}${g.leadLabel ? ` ${g.leadLabel}` : ''}` : ''}` : null);
</script>

<section class="panel status">
  {#if night}
    <span class="badge" class:live={night.status === 'live'}>{night.status === 'live' ? 'Live' : night.status === 'paused' ? 'Paused' : night.status === 'ended' ? 'Ended' : 'Not started'}</span>
    {#if night.currentQuarter}<b class="mono">Q{night.currentQuarter}</b>{/if}
    <span class="mono">{elapsed} / {length}</span>
    {#if tickIn != null}<span class="muted small mono">market ▲ 0:{String(tickIn).padStart(2, '0')}</span>{/if}
  {:else}
    <span class="muted">No night yet.</span>
  {/if}
</section>

<section class="panel">
  <h2>Needs you {#if waiting}<span class="ncount">{waiting}</span>{/if}</h2>
  {#if !waiting}<p class="muted small">Nothing waiting. Join requests, challenge claims and players' game-app entries show up here.</p>{/if}
  {#each requests as r (r.id)}
    <article class="item">
      <div class="hd"><b>{r.displayName} {r.kind === 'rejoin' ? 'wants back in' : 'wants to join'}</b><span class="tag mono">{r.kind === 'rejoin' ? 'REJOIN' : 'JOIN'}</span></div>
      {#if r.ticker}<span class="small muted">Ticker {r.ticker}</span>{/if}
      <div class="btns"><button class="primary" onclick={() => decide(r.id, true)}>Approve</button><button onclick={() => decide(r.id, false)}>Deny</button></div>
    </article>
  {/each}
  {#each claims as c (c.id)}
    <article class="item">
      <div class="hd"><b>{playerName(gs, c.playerId)}: “I did it”</b><span class="tag mono">CHALLENGE</span></div>
      <span class="small">{c.text}</span>
      {#if c.claimNote}<span class="note small">“{c.claimNote}”</span>{/if}
      <div class="btns">
        <button class="primary" onclick={() => resolve(c.id, true)}>Approve</button>
        <button onclick={() => notYet(c.id)}>Not yet</button>
        <button class="danger" onclick={() => confirm(`Mark failed? ${playerName(gs, c.playerId)} gets no reward and is exposed on the TV.`) && resolve(c.id, false)}>Failed</button>
      </div>
    </article>
  {/each}
  {#each boardWaiting as g (g.id)}
    <article class="item">
      <div class="hd"><b>{pending[g.id]} player {pending[g.id] === 1 ? 'entry' : 'entries'} to check</b><span class="tag mono">{g.name.toUpperCase()}</span></div>
      <div class="btns"><button class="primary" onclick={() => onboard(g.id)}>Open board</button></div>
    </article>
  {/each}
</section>

<section class="panel">
  <h2>Games</h2>
  {#if !active.length && !soon.length}<p class="muted small">No games running or scheduled.</p>{/if}
  {#each active as g (g.id)}
    <article class="item">
      <div class="hd"><b>{g.name}{tableName(g.tableId) ? ` · ${tableName(g.tableId)}` : ''}</b><span class="mono small">{g.startedAt ? mins(now - g.startedAt) : ''}{g.plannedDurationHours ? ` / ${Math.round(g.plannedDurationHours * 60)}m` : ''}</span></div>
      {#if leader(g)}<span class="small muted">Leading: {leader(g)}</span>{/if}
      <div class="btns">
        {#if g.board}<button class="primary" onclick={() => onboard(g.id)}>Open board</button>{/if}
        <button class:primary={!g.board} onclick={() => onresult(g)}>Enter result</button>
      </div>
    </article>
  {/each}
  {#each soon as g (g.id)}
    <article class="item">
      <div class="hd"><b>{g.name}{tableName(g.tableId) ? ` · ${tableName(g.tableId)}` : ''}</b><span class="small muted">{g.plannedStart ? `Starts ${time(g.plannedStart)}` : 'Scheduled'}</span></div>
      <span class="small muted">{g.participants.map((p) => playerName(gs, p.playerId)).join(', ')}</span>
      <div class="btns"><button class="primary" onclick={() => start(g)}>Start</button></div>
    </article>
  {/each}
</section>

<style>
  .status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem 0.9rem;
  }
  .item {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    padding: 0.7rem 0;
    border-top: 1px solid var(--line);
  }
  .hd {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.6rem;
    flex-wrap: wrap;
  }
  .tag {
    font-size: 0.72rem;
    color: var(--muted);
    letter-spacing: 0.06em;
  }
  .note {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
    border-radius: 6px;
    padding: 0.3rem 0.5rem;
    overflow-wrap: anywhere;
  }
  .btns {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .btns button {
    flex: 1 1 6rem;
    min-height: 44px;
  }
</style>
