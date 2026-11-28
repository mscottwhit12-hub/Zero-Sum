<script lang="ts">
  /** Write and send an anonymous tip to one player (any GM). Tips are GM-written only (Nov 28): no pool, no tiers. */
  import { post } from '@shared/api';
  import { run } from '@shared/ui';
  import type { GmState } from '@shared/types';
  import { activePlayers } from '../lib';

  let { gs }: { gs: GmState | null } = $props();
  let player = $state('');
  let text = $state('');
  let busy = $state(false);
  async function send(e: Event) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    try {
      if (await run(() => post('/api/tips', { playerId: Number(player), text }), 'Tip sent')) text = '';
    } finally {
      busy = false;
    }
  }
</script>

<form class="panel" onsubmit={send}>
  <h2>Send a tip</h2>
  <p class="small muted">Write it yourself. It lands in the player's Messages as an anonymous tip.</p>
  <label class="field"><span>Player</span>
    <select bind:value={player} required>
      <option value="">—</option>
      {#each activePlayers(gs) as p (p.id)}<option value={String(p.id)}>{p.displayName}</option>{/each}
    </select>
  </label>
  <label class="field"><span>Tip</span><textarea rows="3" maxlength="500" bind:value={text} required></textarea></label>
  <div class="actions"><button class="primary" type="submit" disabled={!player || !text.trim() || busy}>Send tip</button></div>
</form>
