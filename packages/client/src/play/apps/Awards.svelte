<script lang="ts">
  /**
   * The Q4 awards vote ("Peer review"): one question per voted award, written so the award's name never shows.
   * Anonymous; no self-votes; picks can change while it's open. Closes by itself (time limit or everyone done).
   */
  import { t } from '@shared/copy';
  import { nightNow } from '@shared/socket';
  import { run } from '@shared/ui';
  import Avatar from '@shared/Avatar.svelte';
  import type { PlayerState } from '@shared/types';
  import { dapi } from '../device';

  let { s, now, ondone }: { s: PlayerState; now: number; ondone?: () => void } = $props();
  const aw = $derived(s.me?.awards ?? null);
  const others = $derived(s.players.filter((p) => !p.left && p.id !== s.me?.id));
  const done = $derived(aw?.questions.filter((q) => q.myTarget != null).length ?? 0);
  const total = $derived(aw?.questions.length ?? 0);
  const left = $derived.by(() => {
    if (!aw?.open) return null;
    const ms = Math.max(0, aw.endsNms - nightNow(s.night, now));
    return `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
  });
  let busy = $state(false);
  async function pick(awardId: string, targetId: number) {
    busy = true;
    const wasLast = done === total - 1 && aw?.questions.find((q) => q.awardId === awardId)?.myTarget == null;
    const ok = await run(async () => (await dapi('POST', '/api/me/awards/vote', { awardId, targetId }), true));
    busy = false;
    if (ok && wasLast) setTimeout(() => ondone?.(), 900);
  }
</script>

{#if !aw}
  <p class="muted">{t('phone.awards_closed')}</p>
{:else}
  <p class="small">{t('phone.awards_intro')}</p>
  {#if aw.open}
    <p class="small muted mono">{t('phone.awards_closes', { time: left ?? '' })} · {t('phone.awards_progress', { done, total })}</p>
  {:else}
    <p class="small muted">{t('phone.awards_closed')}</p>
  {/if}
  {#if aw.open && done === total}<p class="small">{t('phone.awards_done')}</p>{/if}
  {#each aw.questions as q, i (q.awardId)}
    <h3 class="q">{i + 1}. {t(`awards.${q.awardId}.prompt`)}</h3>
    <div class="picks">
      {#each others as p (p.id)}
        <button class="pick" class:picked={q.myTarget === p.id} disabled={!aw.open || busy} onclick={() => pick(q.awardId, p.id)}>
          <Avatar name={p.displayName} color={p.color} src={p.avatarPath} size={28} />
          <span class="grow">{p.displayName}</span>
          {#if q.myTarget === p.id}<span>✓</span>{/if}
        </button>
      {/each}
    </div>
  {/each}
{/if}

<style>
  .q {
    margin: 1rem 0 0.4rem;
    font-size: 1rem;
    line-height: 1.3;
  }
</style>
