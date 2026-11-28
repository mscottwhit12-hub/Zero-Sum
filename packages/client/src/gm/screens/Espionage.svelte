<script lang="ts">
  import { post } from '@shared/api';
  import { run } from '@shared/ui';
  import type { ChallengeProposal, GmChallenge, GmState, Reward, RewardType } from '@shared/types';
  import { activePlayers, playerName } from '../lib';
  import SendTip from './SendTip.svelte';

  /** `master` false = a sub-GM: their challenges go to the Master for approval first (Nov 28). */
  let { gs, master = true }: { gs: GmState | null; master?: boolean } = $props();
  const live = $derived(gs?.night?.status === 'live' || gs?.night?.status === 'paused');
  const defaultGold = $derived(((gs?.gm?.settings.resolved as { espionage?: { goldReward: number } } | undefined)?.espionage?.goldReward) ?? 3);

  let playerId = $state<string>('');
  let text = $state('');
  let rewardType = $state<RewardType>('gold');
  let rewardGold = $state<number | ''>('');
  let rewardText = $state('');
  let rewardTip = $state('');
  let rewardTap = $state<'any' | 'pair'>('any');
  const REWARDS: { id: RewardType; label: string }[] = [
    { id: 'gold', label: 'Gold' },
    { id: 'reroll', label: 'Re-roll' },
    { id: 'peek', label: 'Peek' },
    { id: 'hint', label: 'Tip (you write it)' },
    { id: 'wiretap', label: 'Wiretap' },
    { id: 'minter_boost', label: 'NFT Minter ×10 for 5 min' },
    { id: 'high_roller', label: 'High Roller ticket (one 10-gold bet)' },
    { id: 'custom', label: 'Custom' },
  ];
  async function assign(e: Event) {
    e.preventDefault();
    const reward = rewardType === 'gold' ? { type: 'gold', gold: rewardGold === '' ? undefined : Number(rewardGold) } : rewardType === 'custom' ? { type: 'custom', text: rewardText } : rewardType === 'hint' ? { type: 'hint', text: rewardTip } : rewardType === 'wiretap' ? { type: 'wiretap', mode: rewardTap } : { type: rewardType };
    const r = await run(() => post('/api/challenges', { playerId: Number(playerId), text, reward }), master ? 'Memo sent' : 'Sent to the Master for approval');
    if (r) {
      text = '';
      playerId = '';
      rewardTip = '';
    }
  }
  // Sub-GM offers: the Master sees the pending ones; a sub-GM sees what is waiting and what was declined.
  const proposals = $derived((gs?.gm?.proposals ?? []).filter((p) => p.status === 'pending' || (!master && p.status === 'declined')));
  const pending = $derived(proposals.filter((p) => p.status === 'pending').length);
  const decide = (p: ChallengeProposal, approve: boolean) =>
    run(() => post(`/api/challenges/proposals/${p.id}/decide`, { approve }), approve ? `Sent to ${playerName(gs, p.playerId)}` : 'Declined');
  let reassignTo = $state<Record<number, string>>({});
  const rewardLabel = (r: Reward) =>
    r.type === 'gold'
      ? `${r.gold} gold`
      : r.type === 'custom'
        ? `Custom: ${r.text}`
        : r.type === 'hint'
          ? `Tip: “${r.text ?? ''}”`
          : r.type === 'dead_clue'
            ? 'Dead-stock clue'
            : r.type === 'high_roller'
              ? 'High Roller ticket'
              : REWARDS.find((x) => x.id === r.type)?.label;
  const STATUS: Record<string, string> = { sent: 'Sent', read: 'Read', accepted: 'Accepted', rejected: 'Rejected', succeeded: 'Success', failed: 'Failed', reassigned: 'Reassigned' };
  const claimed = (c: GmChallenge) => c.status === 'accepted' && c.claimedAt != null;
  // Claims waiting for a GM first, then the rest newest first.
  const list = $derived([...(gs?.gm?.challenges ?? [])].sort((a, b) => Number(claimed(b)) - Number(claimed(a)) || b.id - a.id));
  const waiting = $derived(list.filter(claimed).length);
  const fail = (c: GmChallenge) =>
    confirm(`Mark failed? ${playerName(gs, c.playerId)} gets no reward and is exposed on the TV.`) && run(() => post(`/api/challenges/${c.id}/resolve`, { success: false }), 'Marked failed');
</script>

<form class="panel" onsubmit={assign}>
  <h2>Assign a covert challenge</h2>
  <p class="small muted">The TV announces an anonymous memo. Only the agent sees the text.</p>
  <div class="grid2">
    <label class="field"><span>Agent</span>
      <select bind:value={playerId} required>
        <option value="">—</option>
        {#each activePlayers(gs) as p (p.id)}<option value={String(p.id)}>{p.displayName}</option>{/each}
      </select>
    </label>
    <label class="field"><span>Reward</span>
      <select bind:value={rewardType}>
        {#each REWARDS as r (r.id)}<option value={r.id}>{r.label}</option>{/each}
      </select>
    </label>
    {#if rewardType === 'gold'}
      <label class="field"><span>Gold</span><input type="number" step="any" min="0.01" max="100" placeholder={String(defaultGold)} bind:value={rewardGold} /></label>
    {:else if rewardType === 'wiretap'}
      <label class="field"><span>Wiretap</span>
        <select bind:value={rewardTap}>
          <option value="any">One random message from any chat</option>
          <option value="pair">One random message between two players they pick (stronger)</option>
        </select>
      </label>
    {:else if rewardType === 'custom'}
      <label class="field"><span>Custom reward (granted by hand)</span><input maxlength="200" bind:value={rewardText} required /></label>
    {/if}
  </div>
  {#if rewardType === 'hint'}
    <label class="field"><span>The tip (they read it only if they succeed)</span><textarea rows="2" maxlength="500" bind:value={rewardTip} required></textarea></label>
  {/if}
  <label class="field"><span>Challenge</span><textarea rows="3" maxlength="500" bind:value={text} required></textarea></label>
  {#if !master}<p class="small muted">The Master approves your challenge before it goes out.</p>{/if}
  <div class="actions"><button class="primary" type="submit" disabled={!live}>{master ? 'Send memo' : 'Send to Master'}</button></div>
</form>

{#if proposals.length}
  <section class="panel">
    <h2>{master ? 'From sub-GMs' : 'Your offers'}{#if pending}<span class="badge live waitn">{pending} waiting</span>{/if}</h2>
    {#each proposals as p (p.id)}
      <div class="line">
        <div class="spread">
          <strong>{playerName(gs, p.playerId)}</strong>
          <span class="badge" class:warn={p.status === 'declined'}>{p.status === 'pending' ? (master ? `From ${p.by}` : 'Waiting for the Master') : 'Declined'}</span>
        </div>
        <div class="small wrap">{p.text}</div>
        <div class="small muted wrap">{rewardLabel(p.reward)}{p.reassignFrom ? ' · reassignment' : ''}</div>
        {#if master && p.status === 'pending'}
          <div class="actions">
            <button class="primary" disabled={!live} onclick={() => decide(p, true)}>Approve and send</button>
            <button onclick={() => decide(p, false)}>Decline</button>
          </div>
        {/if}
      </div>
    {/each}
  </section>
{/if}

{#if !master}<SendTip {gs} />{/if}

<section class="panel">
  <h2>Challenges{#if waiting}<span class="badge live waitn">{waiting} claimed</span>{/if}</h2>
  <p class="small muted">Players tap “I did it” in their Challenges app. Approve pays the reward; Not yet sends it back to them (they can claim again); Failed ends it.</p>
  {#each list as c (c.id)}
    <div class="line">
      <div class="spread">
        <strong>{playerName(gs, c.playerId)}</strong>
        <span class="badge" class:live={c.status === 'accepted'} class:warn={c.status === 'rejected'}>{claimed(c) ? 'Claimed done' : STATUS[c.status]}</span>
      </div>
      <div class="small wrap">{c.text}</div>
      <div class="small muted wrap">{rewardLabel(c.reward)}{c.reassignedFrom ? ' · reassigned' : ''}</div>
      {#if claimed(c)}
        <div class="claim small">
          “I did it”{c.claimNote ? `: ${c.claimNote}` : ' (no note)'} · {new Date(c.claimedAt!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        </div>
        <div class="actions">
          <button class="primary" onclick={() => run(() => post(`/api/challenges/${c.id}/resolve`, { success: true }), 'Approved: reward paid')}>Approve</button>
          <button onclick={() => run(() => post(`/api/challenges/${c.id}/not-yet`), 'Sent back: not yet')}>Not yet</button>
          <button class="danger" onclick={() => fail(c)}>Failed</button>
        </div>
      {:else if c.status === 'accepted'}
        {#if c.notYetAt}<div class="small muted">You said not yet at {new Date(c.notYetAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</div>{/if}
        <div class="actions">
          <button class="primary" onclick={() => run(() => post(`/api/challenges/${c.id}/resolve`, { success: true }), 'Marked success')}>Success</button>
          <button class="danger" onclick={() => fail(c)}>Fail</button>
        </div>
      {:else if c.status === 'rejected'}
        <div class="actions">
          <select bind:value={reassignTo[c.id]}>
            <option value="">Reassign to…</option>
            {#each activePlayers(gs).filter((p) => p.id !== c.playerId) as p (p.id)}<option value={String(p.id)}>{p.displayName}</option>{/each}
          </select>
          <button disabled={!reassignTo[c.id]} onclick={() => run(() => post(`/api/challenges/${c.id}/reassign`, { playerId: Number(reassignTo[c.id]) }), master ? 'Reassigned' : 'Sent to the Master for approval')}>Reassign</button>
        </div>
      {/if}
    </div>
  {:else}
    <p class="muted">No challenges yet.</p>
  {/each}
</section>

<style>
  .waitn {
    margin-left: 0.6rem;
    vertical-align: 0.15em;
  }
  .wrap {
    overflow-wrap: anywhere;
  }
  .claim {
    margin-top: 0.3rem;
    padding: 0.35rem 0.6rem;
    border-left: 3px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, transparent);
    border-radius: 6px;
    overflow-wrap: anywhere;
  }
</style>
