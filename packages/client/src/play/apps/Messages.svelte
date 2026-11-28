<script lang="ts">
  /** Inbox: anonymous tips (GM-written), gifts and Compliance notes (challenges live in the Challenges app). */
  import { t } from '@shared/copy';
  import type { PlayerState } from '@shared/types';
  import { dapi } from '../device';
  let { s }: { s: PlayerState } = $props();

  const read = (id: number) => dapi('POST', `/api/me/messages/${id}/read`).catch(() => {});
  const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  // Anonymous tips and gifts, newest first.
  const inbox = $derived(
    [
      ...(s.me?.tips ?? []).map((x) => ({ key: `t${x.id}`, kind: 'tip' as const, id: x.id, createdAt: x.createdAt, read: x.read, text: x.text })),
      ...(s.me?.gifts ?? []).map((x) => ({ key: `g${x.id}`, kind: 'gift' as const, id: x.id, createdAt: x.createdAt, read: x.read, text: t('phone.gift_body', { gold: (x.goldH / 100).toFixed(1) }) })),
    ].sort((a, b) => b.createdAt - a.createdAt),
  );
  const readTip = (id: number) => dapi('POST', `/api/me/tips/${id}/read`).catch(() => {});
  const readGift = (id: number) => dapi('POST', `/api/me/gifts/${id}/read`).catch(() => {});
</script>

{#each inbox as item (item.key)}
  {#if item.kind === 'tip'}
    <button class="tipc" class:rd={item.read} onclick={() => !item.read && readTip(item.id)}>
      <span class="h">{time(item.createdAt)} · {t('phone.tip_from')}</span>
      <span>{item.text}</span>
    </button>
  {:else}
    <button class="tipc" class:rd={item.read} onclick={() => !item.read && readGift(item.id)}>
      <span class="h">{time(item.createdAt)} · {t('phone.gift_from')}</span>
      <span>{item.text}</span>
    </button>
  {/if}
{/each}

{#each s.me?.messages ?? [] as m (m.id)}
  <button class="tipc" class:rd={m.read} onclick={() => !m.read && read(m.id)}>
    <span class="h">{time(m.createdAt)} · Compliance Office</span>
    <span>{m.message}</span>
  </button>
{/each}
{#if !s.me?.messages.length && !inbox.length}<p class="muted">No messages.</p>{/if}
