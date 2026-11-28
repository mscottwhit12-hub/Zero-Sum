<script lang="ts">
  /**
   * End-of-night awards (GM). The Q4 vote's status and tallies (per player only, never who voted for whom),
   * ties / empty votes to settle once it closes, and the GM-picked awards (some come with a suggestion).
   */
  import { post } from '@shared/api';
  import { t } from '@shared/copy';
  import { nightNow } from '@shared/socket';
  import { run } from '@shared/ui';
  import type { AwardResult, GmState } from '@shared/types';
  import { playerName } from '../lib';

  let { gs }: { gs: GmState | null } = $props();
  let now = $state(Date.now());
  $effect(() => {
    const h = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(h);
  });
  const aw = $derived(gs?.gm?.awards ?? null);
  const voteMin = $derived((gs?.gm?.settings?.resolved as { awards?: { voteMinutes?: number } } | undefined)?.awards?.voteMinutes ?? 5);
  const players = $derived((gs?.players ?? []).filter((p) => !p.left));
  const voted = $derived((aw?.results ?? []).filter((r) => r.kind === 'vote'));
  const gmPicked = $derived((aw?.results ?? []).filter((r) => r.kind === 'gm'));
  const left = $derived.by(() => {
    if (!aw?.open || aw.endsNms == null || !gs?.night) return '';
    const ms = Math.max(0, aw.endsNms - nightNow(gs.night, now));
    return `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
  });
  const nm = (id: number | null) => (id == null ? '—' : playerName(gs, id));
  const pick = (r: AwardResult, playerId: number | null, reset = false) =>
    run(() => post('/api/awards/pick', reset ? { awardId: r.awardId, reset: true } : { awardId: r.awardId, playerId }), reset ? 'Back to automatic' : 'Saved');
  function onSelect(r: AwardResult, e: Event) {
    const v = (e.currentTarget as HTMLSelectElement).value;
    if (v === '') return;
    void pick(r, v === 'none' ? null : Number(v));
  }
</script>

<section class="panel">
  <h2>Awards</h2>
  <p class="small muted">Bragging rights only, no gold. 1st–3rd place trophies follow the final gold (the podium). The rest show on the finale, one slide each, and in each player's package.</p>
</section>

<section class="panel">
  <h3>Peer review (players vote)</h3>
  {#if !aw?.opened}
    <p class="small muted">Opens by itself at the start of the last quarter, for up to {voteMin} minutes (sooner if everyone has voted). Players see a question, never the award's name. No self-votes.</p>
  {:else if aw.open}
    <p><span class="badge live">Open</span> <span class="mono">{left}</span> · {aw.voters} of {aw.eligible} have voted</p>
  {:else}
    <p class="small muted">Closed · {aw.voters} of {aw.eligible} voted. Who voted for whom is never shown.</p>
  {/if}
  {#each voted as r (r.awardId)}
    <div class="aw">
      <div class="hd">
        <b>{t(`awards.${r.awardId}.name`)}</b>
        {#if r.winner != null}<span class="badge live">{nm(r.winner)}{r.votes != null ? ` · ${r.votes} vote${r.votes === 1 ? '' : 's'}` : ''}</span>{/if}
        {#if r.needsGm}<span class="badge warn">{r.needsGm === 'tie' ? 'Tie: you decide' : 'No votes: you pick'}</span>{/if}
      </div>
      <p class="small muted">“{t(`awards.${r.awardId}.prompt`)}”</p>
      {#if r.counts.length}<p class="small mono">{r.counts.map((c) => `${nm(c.playerId)} ${c.votes}`).join(' · ')}</p>{/if}
      {#if r.needsGm || r.picked}
        <div class="row">
          <select aria-label="Winner for {t(`awards.${r.awardId}.name`)}" value={r.picked ? (r.winner ?? 'none') : ''} onchange={(e) => onSelect(r, e)}>
            <option value="">Choose…</option>
            {#each r.tied.length ? players.filter((p) => r.tied.includes(p.id)) : players as p (p.id)}<option value={p.id}>{p.displayName}</option>{/each}
            <option value="none">Not given</option>
          </select>
          {#if r.picked}<button class="small" onclick={() => pick(r, null, true)}>Undo</button>{/if}
        </div>
      {/if}
    </div>
  {/each}
</section>

<section class="panel">
  <h3>Picked by a GM</h3>
  {#each gmPicked as r (r.awardId)}
    <div class="aw">
      <div class="hd">
        <b>{t(`awards.${r.awardId}.name`)}</b>
        {#if r.winner != null}<span class="badge live">{nm(r.winner)}</span>{:else if r.picked}<span class="badge">Not given</span>{:else}<span class="badge warn">No winner yet</span>{/if}
      </div>
      <p class="small muted">{t(`awards.${r.awardId}.hint`)}</p>
      {#if r.suggestion && !r.picked}<p class="small">Suggested: <b>{nm(r.suggestion.playerId)}</b> ({r.suggestion.why}). Counts unless you change it.</p>{/if}
      <div class="row">
        <select aria-label="Winner for {t(`awards.${r.awardId}.name`)}" value={r.picked ? (r.winner ?? 'none') : ''} onchange={(e) => onSelect(r, e)}>
          <option value="">{r.suggestion && !r.picked ? `Suggested: ${nm(r.suggestion.playerId)}` : 'Choose…'}</option>
          {#each players as p (p.id)}<option value={p.id}>{p.displayName}</option>{/each}
          <option value="none">Not given</option>
        </select>
        {#if r.picked}<button class="small" onclick={() => pick(r, null, true)}>Undo</button>{/if}
      </div>
    </div>
  {/each}
</section>

<style>
  .aw {
    padding: 0.6rem 0;
    border-top: 1px solid var(--line);
  }
  .hd {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.6rem;
  }
  .aw p {
    margin: 0.25rem 0;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }
  select {
    min-width: 12rem;
    max-width: 100%;
  }
</style>
