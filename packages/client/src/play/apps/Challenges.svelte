<script lang="ts">
  /**
   * Challenges app: how challenges work, every challenge by state (new, active, waiting for the GM, done, failed,
   * declined) and Intel, the spy results won as rewards (wiretaps, peeks, tips the GM wrote), newest first.
   */
  import { copy, t } from '@shared/copy';
  import { run } from '@shared/ui';
  import type { MyChallenge, PlayerState, Reward } from '@shared/types';
  import { dapi } from '../device';
  let { s }: { s: PlayerState } = $props();

  const HOW: string[] = (copy as { phone: { ch: { how: string[] } } }).phone.ch.how;
  const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const all = $derived(s.me?.challenges ?? []);
  const isNew = (c: MyChallenge) => c.status === 'sent' || c.status === 'read';
  const groups = $derived([
    { key: 'new', list: all.filter(isNew) },
    { key: 'active', list: all.filter((c) => c.status === 'accepted' && c.claimedAt == null) },
    { key: 'waiting', list: all.filter((c) => c.status === 'accepted' && c.claimedAt != null) },
    { key: 'done', list: all.filter((c) => c.status === 'succeeded') },
    { key: 'failed', list: all.filter((c) => c.status === 'failed') },
    { key: 'declined', list: all.filter((c) => c.status === 'rejected') },
  ]);
  const SPY = new Set(['peek', 'wiretap', 'dead_clue', 'hint']);
  const intel = $derived(all.filter((c) => c.status === 'succeeded' && SPY.has(c.reward.type)).sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0)));

  // Encrypted on arrival: tap to "decrypt" (marks read), then accept or decline.
  let decrypting = $state<number | null>(null);
  let opened = $state<Set<number>>(new Set());
  async function decrypt(c: MyChallenge) {
    decrypting = c.id;
    await new Promise((r) => setTimeout(r, 900));
    await dapi('POST', `/api/me/challenges/${c.id}/read`).catch(() => {});
    opened = new Set([...opened, c.id]);
    decrypting = null;
  }
  const isOpen = (c: MyChallenge) => c.status !== 'sent' || opened.has(c.id);
  const respond = (c: MyChallenge, accept: boolean) => run(() => dapi('POST', `/api/me/challenges/${c.id}/respond`, { accept }));
  const scramble = (len: number) => Array.from({ length: len }, () => '▓▒░█'[Math.floor(Math.random() * 4)]).join('');

  // "I did it", with an optional one-line note.
  let note = $state<Record<number, string>>({});
  let claiming = $state<number | null>(null);
  async function claim(c: MyChallenge) {
    if (claiming) return;
    claiming = c.id;
    try {
      await run(() => dapi('POST', `/api/me/challenges/${c.id}/claim`, { note: note[c.id] ?? '' }));
    } finally {
      claiming = null;
    }
  }

  function rewardText(r: Reward) {
    if (r.type === 'gold') return t('phone.rewards.gold', { gold: r.gold ?? '' });
    if (r.type === 'custom') return t('phone.rewards.custom', { text: r.text ?? '' });
    if (r.type === 'wiretap') return t(r.mode === 'pair' ? 'phone.rewards.wiretap_pair' : 'phone.rewards.wiretap');
    return t(`phone.rewards.${r.type}`);
  }
  const short = (x: string) => (x.length > 48 ? `${x.slice(0, 47)}…` : x);

  // Peek and wiretap tools (in Intel).
  const others = $derived(s.players.filter((p) => p.id !== s.me?.id));
  const nameOf = (id: number | null) => s.players.find((p) => p.id === id)?.displayName ?? '?';
  const ticker = (id: string) => s.market.find((m) => m.id === id)?.ticker ?? id;
  let peekTarget = $state<Record<number, number | ''>>({});
  const usePeek = (c: MyChallenge) => run(() => dapi('POST', `/api/me/challenges/${c.id}/peek`, { targetPlayerId: Number(peekTarget[c.id]) }));
  let tapA = $state<Record<number, number | ''>>({});
  let tapB = $state<Record<number, number | ''>>({});
  const useTap = (c: MyChallenge) =>
    run(() => dapi('POST', `/api/me/challenges/${c.id}/wiretap`, c.wiretap?.mode === 'pair' ? { a: Number(tapA[c.id]), b: Number(tapB[c.id]) } : {}));
  const tapThread = (th: { kind: string; name: string | null; members: number[] }, from: number) =>
    th.kind === 'dm' ? `to ${th.members.filter((m) => m !== from).map(nameOf).join(', ')}` : `in ${th.name ?? th.members.map(nameOf).join(', ')}`;
</script>

<!-- Open until the player has answered their first challenge. -->
<details class="cd how" open={!all.some((c) => !isNew(c))}>
  <summary>{t('phone.ch.how_title')}</summary>
  <ol>
    {#each HOW as line, i (i)}<li>{line}</li>{/each}
  </ol>
</details>

{#if !all.length}<p class="muted">{t('phone.ch.none')}</p>{/if}

{#each groups as g (g.key)}
  {#if g.list.length}
    <h3 class="sec">{t(`phone.ch.${g.key}`)} <span class="muted">{g.list.length}</span></h3>
    {#each g.list as c (c.id)}
      <div class="tipc memo" class:rd={!isNew(c)}>
        <span class="h">{time(c.createdAt)} · {t('phone.memo_title')}</span>
        {#if !isOpen(c)}
          <button class="mono" onclick={() => decrypt(c)} disabled={decrypting === c.id}>
            {decrypting === c.id ? t('phone.memo_decrypting') : t('phone.memo_tap')}
          </button>
          <span class="scr2">{scramble(32)}</span>
        {:else}
          <span>{c.text}</span>
          <span class="small"><strong>{t('phone.memo_reward')}:</strong> {rewardText(c.reward)}</span>
          {#if isNew(c)}
            <div class="actions">
              <button class="primary" onclick={() => respond(c, true)}>{t('phone.memo_accept')}</button>
              <button onclick={() => respond(c, false)}>{t('phone.memo_reject')}</button>
            </div>
          {:else if g.key === 'active'}
            {#if c.notYetAt}<span class="small warn">{t('phone.ch.not_yet')}</span>{:else}<span class="small muted">{t('phone.memo_status.accepted')}</span>{/if}
            <input class="note" maxlength="140" placeholder={t('phone.ch.note')} aria-label={t('phone.ch.note')} bind:value={note[c.id]} />
            <div class="actions"><button class="primary" disabled={claiming === c.id} onclick={() => claim(c)}>{t('phone.ch.did_it')}</button></div>
          {:else if g.key === 'waiting'}
            <span class="small muted">{t('phone.ch.waiting_body')}</span>
            {#if c.claimNote}<span class="small">{t('phone.ch.waiting_note', { note: c.claimNote })}</span>{/if}
          {:else}
            <span class="small muted">{t(`phone.memo_status.${c.status}`)}</span>
            {#if c.status === 'succeeded' && SPY.has(c.reward.type)}<span class="small">{t('phone.ch.intel_see')}</span>{/if}
          {/if}
        {/if}
      </div>
    {/each}
  {/if}
{/each}

<h3 class="sec">{t('phone.ch.intel')} {#if intel.length}<span class="muted">{intel.length}</span>{/if}</h3>
{#each intel as c (c.id)}
  <div class="tipc intel">
    <span class="h">{c.resolvedAt ? time(c.resolvedAt) : ''} · {t('phone.ch.intel_from', { text: short(c.text) })}</span>
    {#if c.reward.type === 'hint'}
      <span class="tiptext">{c.reward.text ?? ''}</span>
    {:else if c.reward.type === 'dead_clue'}
      <span>{t('phone.dead_clue')}</span>
    {:else if c.wiretap}
      {#if !c.wiretap.result}
        {#if c.wiretap.mode === 'pair'}
          <span class="small">Pick two associates. You'll hear one random message between them.</span>
          <div class="actions">
            <select bind:value={tapA[c.id]} aria-label="First associate">
              <option value="">—</option>
              {#each others as p (p.id)}<option value={p.id}>{p.displayName}</option>{/each}
            </select>
            <select bind:value={tapB[c.id]} aria-label="Second associate">
              <option value="">—</option>
              {#each others as p (p.id)}<option value={p.id}>{p.displayName}</option>{/each}
            </select>
            <button class="primary" disabled={!tapA[c.id] || !tapB[c.id] || tapA[c.id] === tapB[c.id]} onclick={() => useTap(c)}>Listen in</button>
          </div>
        {:else}
          <span class="small">One random message from a chat you're not in. One use.</span>
          <div class="actions"><button class="primary" onclick={() => useTap(c)}>Listen in</button></div>
        {/if}
      {:else}
        {@const r = c.wiretap.result}
        <span class="small muted">{time(r.message.createdAt)} · {nameOf(r.message.playerId)} {tapThread(r.thread, r.message.playerId)}</span>
        <span class="tap">“{r.message.text}”</span>
      {/if}
    {:else if c.peek}
      {#if !c.peek.used}
        <span class="small">{t('phone.peek_pick')}</span>
        <div class="actions">
          <select bind:value={peekTarget[c.id]} aria-label="Associate to investigate">
            <option value="">—</option>
            {#each others as p (p.id)}<option value={p.id}>{p.displayName}</option>{/each}
          </select>
          <button class="primary" disabled={!peekTarget[c.id]} onclick={() => usePeek(c)}>Look</button>
        </div>
      {:else}
        <span class="small"><strong>{nameOf(c.peek.targetId)}</strong></span>
        {#each c.peek.trades as tr, i (i)}
          <span class="small mono">{time(tr.createdAt)} {tr.side.toUpperCase()} {ticker(tr.securityId)} {(tr.sharesH / 100).toFixed(2)} @ {tr.price.toFixed(2)}</span>
        {:else}
          <span class="small muted">{t('phone.peek_none')}</span>
        {/each}
      {/if}
    {/if}
  </div>
{:else}
  <p class="small muted">{t('phone.ch.intel_empty')}</p>
{/each}

<style>
  .tiptext {
    overflow-wrap: anywhere;
    white-space: pre-line;
  }
  .how summary {
    cursor: pointer;
    font-weight: 700;
  }
  .how ol {
    margin: 0.5rem 0 0;
    padding-left: 1.3rem;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .sec {
    margin: 0.9rem 0 0.4rem;
    font-size: 1rem;
  }
  .note {
    width: 100%;
    min-height: 44px;
  }
  .warn {
    color: var(--warn, var(--accent));
  }
  .intel {
    border-left-color: var(--good, var(--accent));
  }
</style>
