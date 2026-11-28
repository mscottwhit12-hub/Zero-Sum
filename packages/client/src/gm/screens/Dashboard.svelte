<script lang="ts">
  import { onDestroy } from 'svelte';
  import { patch, post } from '@shared/api';
  import { t } from '@shared/copy';
  import { clock, gold, hours, timeOfDay } from '@shared/format';
  import { nightNow } from '@shared/socket';
  import { run } from '@shared/ui';
  import type { GameInfo, GmState, WhoAmI } from '@shared/types';
  import { confirmStart, playerName } from '../lib';
  import { gameClock, gameTag } from '@shared/gameTime';
  import ScoreEntry from './ScoreEntry.svelte';
  import NightTimeline from './NightTimeline.svelte';
  import NowPlaying from '../NowPlaying.svelte';

  let { gs, whoami, onresult }: { gs: GmState | null; whoami: WhoAmI; onresult: (g: GameInfo) => void } = $props();
  const master = $derived(whoami.role === 'master');
  const night = $derived(gs?.night && gs.night.status !== 'archived' ? gs.night : null);
  let now = $state(Date.now());
  const timer = setInterval(() => (now = Date.now()), 1000);
  onDestroy(() => clearInterval(timer));

  const active = $derived((gs?.games ?? []).filter((g) => g.status === 'active'));
  const upcoming = $derived((gs?.games ?? []).filter((g) => g.status === 'scheduled'));
  const quarterLabel = $derived.by(() => {
    if (!night) return '';
    if (night.currentQuarter) return `Q${night.currentQuarter} of ${night.quarters.length}`;
    const min = nightNow(night, now) / 60000;
    return min < (night.quarters[0]?.startMin ?? 0) ? 'Before Q1' : 'After last quarter';
  });

  // New night form
  let nName = $state('Game Night');
  let nLength = $state(300);

  const act = (path: string, ok: string, confirmText?: string, body: unknown = {}) => {
    if (confirmText && !confirm(confirmText)) return;
    return run(() => post(`/api/night/${path}`, body), ok);
  };
  let pauseMinutes = $state<number | ''>('');
  const requests = $derived(gs?.gm?.requests ?? []);
  const decide = (id: number, ok: boolean) => run(() => post(`/api/requests/${id}/${ok ? 'approve' : 'deny'}`), ok ? 'Approved' : 'Denied');
  const tap = (g: GameInfo, playerId: number) => run(() => post(`/api/games/${g.id}/leader`, { playerId }));
  const endConfirm = $derived.by(() => {
    const open = (gs?.games ?? []).filter((g) => g.status === 'active' || g.status === 'scheduled').length;
    // Awards with no winner yet (Awards screen): skip them, or cancel and fill them in first.
    const blank = (gs?.gm?.awards?.results ?? []).filter((r) => r.winner == null && !r.picked).map((r) => t(`awards.${r.awardId}.name`));
    return `End the night? Holdings auto-sell and the market collapses.${open ? ` ${open} game${open === 1 ? ' has' : 's have'} no result and will be cancelled (no gold).` : ''}${blank.length ? `\n\n${blank.length} award${blank.length === 1 ? ' has' : 's have'} no winner yet (${blank.join(', ')}). Skip ${blank.length === 1 ? 'it' : 'them'}? Cancel to pick on the Awards screen first.` : ''}`;
  });
  const dismiss = (prompt: string) => run(() => post('/api/night/prompts/dismiss', { prompt }));
  /** The prompt fires N minutes before the planned end; show the end time itself. */
  const promptLead = $derived((((gs?.gm?.settings.resolved as { prompts?: { tradingCloseMinutesBefore: number } })?.prompts?.tradingCloseMinutesBefore) ?? 15) * 60_000);
  let starting = $state<number | null>(null);
  const start = async (g: GameInfo) => {
    if (starting === g.id || !confirmStart(gs, g)) return;
    starting = g.id;
    await run(() => post(`/api/games/${g.id}/start`), `${g.name} started`);
    starting = null;
  };
  // Night length (Master): started quarters keep their times, later ones re-spread over the new remaining time.
  let editLen = $state<number | null>(null);
  async function saveLength() {
    if (editLen == null) return;
    const r = await run(() => patch('/api/night', { lengthMinutes: Math.round(Number(editLen)) }), 'Night length saved');
    if (r) editLen = null;
  }
  // TV finale: it plays by itself; the GM can step back/forward (it keeps playing) and pause/play.
  let finNow = $state(Date.now());
  const finTimer = setInterval(() => (finNow = Date.now()), 500);
  $effect(() => () => clearInterval(finTimer));
  let finOffset = $state(0);
  $effect(() => {
    if (gs?.night) finOffset = gs.night.serverTime - Date.now();
  });
  const finaleLabel = (l: string) =>
    l === 'collapse' ? 'Market collapse' : l === 'place3' ? '3rd place' : l === 'place2' ? '2nd place' : l === 'place1' ? '1st place' : l.startsWith('slide:') ? t(`tv.recap.${l.slice(6)}`) : l.startsWith('award:') ? t(`awards.${l.slice(6)}.name`) : l;
  const finaleNow = $derived.by(() => {
    const n = gs?.night;
    const c = n?.finaleCtl;
    const segs = n?.finaleSegments;
    if (!n || n.status !== 'ended' || !c || !segs?.length) return null;
    const el = c.pausedEl ?? (finNow + finOffset - c.start) / 1000;
    let i = 0;
    for (let k = 0; k < segs.length; k++) if (segs[k]!.at <= el) i = k;
    const end = !!n.recapDone && c.pausedEl == null && el > segs[segs.length - 1]!.at + 30;
    return { i, n: segs.length, label: end ? 'Finished' : finaleLabel(segs[i]!.label), paused: c.pausedEl != null };
  });
  const ctlFinale = (action: string) => run(() => post('/api/night/finale/control', { action }));
</script>

{#if !night}
  <section class="panel">
    <h2>No night yet</h2>
    {#if master}
      <form class="row" onsubmit={(e) => (e.preventDefault(), run(() => post('/api/nights', { name: nName, lengthMinutes: Number(nLength) }), 'Night created'))}>
        <label><span>Name</span><input bind:value={nName} /></label>
        <label><span>Length (minutes)</span><input type="number" min="30" max="1440" bind:value={nLength} /></label>
        <button class="primary" type="submit">Create night</button>
      </form>
    {:else}
      <p class="muted">Waiting for the Master GM to create tonight's night.</p>
    {/if}
  </section>
{:else}
  <section class="panel tint-e">
    <div class="spread">
      <div>
        <h2>{night.name}</h2>
        <div class="row small">
          <span class="badge" class:live={night.status === 'live'} class:warn={night.status === 'paused'}>{t(`status.${night.status}`)}</span>
          {#if night.tradingClosed}<span class="badge warn">Trading closed</span>{/if}
          <span class="mono">{clock(nightNow(night, now))}</span>
          {#if master && editLen !== null}
            <form class="row" onsubmit={(e) => (e.preventDefault(), saveLength())}>
              <input class="mono" type="number" min="30" max="1440" step="5" bind:value={editLen} style="width:6rem" aria-label="Night length in minutes" />
              <span class="muted">min</span>
              <button class="primary" type="submit">Save</button>
              <button type="button" onclick={() => (editLen = null)}>Cancel</button>
            </form>
          {:else}
            <span class="muted">/ {Math.floor(night.lengthMinutes / 60)}h{String(night.lengthMinutes % 60).padStart(2, '0')}</span>
            {#if master && night.status !== 'ended' && night.status !== 'archived'}<button class="small" title="Change the night length" onclick={() => (editLen = night.lengthMinutes)}>Edit length</button>{/if}
          {/if}
          <span class="muted">· {quarterLabel}</span>
          <span class="muted">· {gs?.players.length ?? 0} players</span>
        </div>
        {#if gs?.gm?.vote}
          {@const v = gs.gm.vote}
          <div class="row small" style="margin-top:.3rem">
            <span class="badge" class:live={v.open}>Q{v.quarter} poll {v.open ? 'open' : 'closed'}</span>
            <span class="mono">{v.ballotsCast}/{v.eligible} voted</span>
            {#if v.open && v.windowEndsNms != null}<span class="muted mono">closes in {clock(v.windowEndsNms - nightNow(night, now))}</span>{/if}
          </div>
        {/if}
        {#if night.status === 'live' && !gs?.gm?.vote?.open}
          <div class="row small" style="margin-top:.3rem">
            <button class="small" title="Opens the next quarter's vote now. The quarter itself still starts and ends on schedule." onclick={() => run(() => post('/api/night/vote-early'), 'Vote opened early')}>Open next vote now</button>
          </div>
        {/if}
      </div>
      {#if master}
        <div class="row">
          {#if night.status === 'setup'}<button class="primary" onclick={() => act('open-joins', 'Joins open')}>Open joins</button>{/if}
          {#if night.status === 'joins_open'}<button class="primary" disabled={!gs?.players.length} onclick={() => act('start', 'Night is live')}>Start night</button>{/if}
          {#if night.status === 'live'}
            <span class="row">
              <input type="number" min="1" max="240" placeholder="min" title="Optional countdown (minutes)" bind:value={pauseMinutes} style="width:70px" />
              <button onclick={() => act('pause', 'Paused', undefined, { minutes: pauseMinutes || undefined })}>Pause</button>
            </span>
          {/if}
          {#if night.status === 'paused'}<button class="primary" onclick={() => act('resume', 'Resumed')}>Resume</button>{/if}
          {#if (night.status === 'live' || night.status === 'paused') && !night.tradingClosed}
            <button onclick={() => act('close-trading', 'Trading closed', 'Close trading for the rest of the night?')}>Close trading</button>
          {/if}
          {#if night.status === 'live' || night.status === 'paused'}
            <button class="danger" onclick={() => act('end', 'Night ended', endConfirm)}>End night</button>
          {/if}
          {#if night.status === 'ended'}<button onclick={() => act('archive', 'Archived', 'Archive this night? You can then create a new one.')}>Archive</button>{/if}
        </div>
      {/if}
    </div>
  </section>

  {#if master && (gs?.gm?.sounds ?? []).some((x) => x.kind === 'ambient')}
    <section class="panel nowbar">
      <NowPlaying {gs} {master} compact />
    </section>
  {/if}

  {#if master && gs?.gm?.prompts.closeTradingAt != null && now >= gs.gm.prompts.closeTradingAt}
    <section class="panel prompt">
      <strong>{t('gm.prompt_close', { time: timeOfDay(gs.gm.prompts.closeTradingAt + promptLead) })}</strong>
      <div class="actions">
        <button class="primary" onclick={() => act('close-trading', 'Trading closed')}>Close trading</button>
        <button onclick={() => dismiss('closeTrading')}>{t('gm.not_yet')}</button>
      </div>
    </section>
  {/if}
  {#if master && gs?.gm?.prompts.endNight}
    <section class="panel prompt">
      <strong>{t('gm.prompt_end')}</strong>
      <div class="actions">
        <button class="danger" onclick={() => act('end', 'Night ended', endConfirm)}>End night</button>
        <button onclick={() => dismiss('endNight')}>{t('gm.not_yet')}</button>
      </div>
    </section>
  {/if}
  {#if night.status === 'ended'}
    <section class="panel">
      <h2>After the collapse</h2>
      <p class="small muted">{night.recapDone ? 'Finale finished. Phones show their Final Account Statements.' : 'The TV is playing the finale. Phones unlock when it ends.'}</p>
      {#if master}
        <div class="actions">
          {#if !night.recapDone}<button onclick={() => run(() => post('/api/night/finale/skip'), 'Phones unlocked')}>Skip finale</button>{/if}
          <button onclick={() => run(() => post('/api/night/finale/replay'), 'Replaying on TV')}>Replay on TV</button>
        </div>
        {#if finaleNow}
          <div class="finale-ctl" role="group" aria-label="Finale on the TV">
            <span class="small">On the TV: <b>{finaleNow.label}</b> <span class="muted">({finaleNow.i + 1} of {finaleNow.n}{finaleNow.paused ? ', paused' : ''})</span></span>
            <div class="row">
              <button aria-label="Previous" onclick={() => ctlFinale('prev')}>⏮ Back</button>
              {#if finaleNow.paused}<button class="primary" onclick={() => ctlFinale('play')}>▶ Play</button>{:else}<button onclick={() => ctlFinale('pause')}>⏸ Pause</button>{/if}
              <button aria-label="Next" onclick={() => ctlFinale('next')}>Next ⏭</button>
            </div>
          </div>
        {/if}
        <div class="actions">
          <a class="btn primary" href="/api/export/package.zip">Download package (zip)</a>
          <a class="btn" href="/api/export/night.json">Export JSON</a>
          <a class="btn" href="/api/export/standings.csv">Standings CSV</a>
          <a class="btn" href="/api/export/results.csv">Results CSV</a>
          <a class="btn" href="/api/export/trades.csv">Trades CSV</a>
        </div>
      {/if}
    </section>
  {/if}

  {#if requests.length}
    <section class="panel">
      <h2>Waiting for approval</h2>
      {#each requests as r (r.id)}
        <div class="spread line">
          <span>{r.kind === 'rejoin' ? 'Rejoin on a new device' : 'Late join'}: <strong>{r.displayName}</strong>{r.ticker ? ` (${r.ticker})` : ''}</span>
          <span class="row"><button class="primary" onclick={() => decide(r.id, true)}>Approve</button><button class="danger" onclick={() => decide(r.id, false)}>Deny</button></span>
        </div>
      {/each}
    </section>
  {/if}

  <section>
    <NightTimeline {gs} {now} />
    <h2>Active games</h2>
    {#if !active.length}<p class="muted panel">No games running.</p>{/if}
    <div class="grid2">
      {#each active as g (g.id)}
        <div class="panel">
          <div class="spread">
            <span><strong class="gname">{g.name}</strong>{#if gameTag(g, now) === 'filibuster'} <span class="badge warn">Filibuster</span>{/if}</span>
            <span class="muted small mono">{hours(g.hours)}{g.plannedDurationHours ? ` / ${hours(g.plannedDurationHours)}` : ''}</span>
          </div>
          <p class="small muted clockline">{gameClock(g, now)}</p>
          {#if g.leadMode === 'manual'}
            <p class="small muted">Tap the current leader</p>
            <div class="row">
              {#each g.participants as p (p.playerId)}
                <button class="chip" class:on={g.leaderId === p.playerId} onclick={() => tap(g, p.playerId)}>
                  {g.leaderId === p.playerId ? '♛ ' : ''}{playerName(gs, p.playerId)}
                </button>
              {/each}
              {#if !g.participants.length}
                {#each gs?.players.filter((p) => !p.left) ?? [] as p (p.id)}
                  <button class="chip" class:on={g.leaderId === p.id} onclick={() => tap(g, p.id)}>{playerName(gs, p.id)}</button>
                {/each}
              {/if}
            </div>
          {:else}
            <ScoreEntry {gs} {g} />
          {/if}
          <div class="row" style="margin-top:.6rem">
            <button class="primary big" onclick={() => onresult(g)}>Enter result</button>
          </div>
        </div>
      {/each}
    </div>
  </section>

  <section class="panel upnext">
    <h2>Up next</h2>
    {#if !upcoming.length}<p class="muted">Nothing scheduled.</p>{/if}
    <table>
      <tbody>
        {#each upcoming as g (g.id)}
          <tr>
            <td><span class="pname">{g.name}</span> {#if gameTag(g, now) === 'tardy'}<span class="badge bad">Tardy</span>{/if}</td>
            <td class="muted small">{gameClock(g, now)}</td>
            <td class="muted small">{g.participants.map((p) => playerName(gs, p.playerId)).join(', ') || 'No players yet'}</td>
            <td class="actions">
              <button disabled={night.status !== 'live' || starting === g.id} onclick={() => start(g)}>Start</button>
              <button onclick={() => onresult(g)}>Result</button>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </section>

  <section class="panel">
    <h2>Standings</h2>
    <table>
      <thead><tr><th>#</th><th>Player</th><th class="num">Net worth</th></tr></thead>
      <tbody>
        {#each (gs?.standings ?? []).slice(0, 8) as s (s.playerId)}
          <tr><td><span class="rk">{s.rank}</span></td><td><span class="pname">{playerName(gs, s.playerId)}</span></td><td class="num">{gold(s.netWorthH)}</td></tr>
        {/each}
      </tbody>
    </table>
  </section>
{/if}

<style>
  .finale-ctl {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin: 0.6rem 0;
    padding: 0.5rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: 10px;
  }
  .prompt {
    border-left: 4px solid var(--accent);
  }
</style>
