<script lang="ts">
  /** Inbox: anonymous tips, gifts and Compliance notes (challenges live in the Challenges app). */
  import { t } from '@shared/copy';
  import { run } from '@shared/ui';
  import type { PlayerState, TipTier } from '@shared/types';
  import { clock } from '@shared/format';
  import { nightNow } from '@shared/socket';
  import { dapi } from '../device';
  let { s }: { s: PlayerState } = $props();

  const read = (id: number) => dapi('POST', `/api/me/messages/${id}/read`).catch(() => {});
  const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  // Anonymous tips and gifts, newest first.
  const inbox = $derived(
    [
      ...(s.me?.tips ?? []).map((x) => ({ key: `t${x.id}`, kind: 'tip' as const, id: x.id, createdAt: x.createdAt, read: x.read, text: t(`hints.${x.hintId}`, x.vars) })),
      ...(s.me?.gifts ?? []).map((x) => ({ key: `g${x.id}`, kind: 'gift' as const, id: x.id, createdAt: x.createdAt, read: x.read, text: t('phone.gift_body', { gold: (x.goldH / 100).toFixed(1) }) })),
    ].sort((a, b) => b.createdAt - a.createdAt),
  );
  const readTip = (id: number) => dapi('POST', `/api/me/tips/${id}/read`).catch(() => {});
  const readGift = (id: number) => dapi('POST', `/api/me/gifts/${id}/read`).catch(() => {});
  let busy = $state(false);
  const once = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    busy = true;
    try {
      await run(fn);
    } finally {
      busy = false;
    }
  };
  const buy = (tier: TipTier) => once(() => dapi('POST', '/api/me/tips/buy', { tier }));
  const trade = () => once(() => dapi('POST', '/api/me/tips/trade-reroll'));
  let nowWall = $state(Date.now());
  $effect(() => {
    const h = setInterval(() => (nowWall = Date.now()), 1000);
    return () => clearInterval(h);
  });
  const nowNms = $derived(nightNow(s.night, nowWall));
</script>

{#if s.me?.tipShop?.buy || (s.me?.tipShop?.tradeIn && s.me.tipShop.tradeIn.tokens > 0)}
  <div class="cd shop">
    <p>{t('phone.tip_shop')}</p>
    {#if s.me.tipShop.buy}
      <div class="actions">
        {#each ['common', 'rarer', 'rarest'] as tier (tier)}
          {@const price = s.me.tipShop.buy[tier as TipTier]}
          <button disabled={busy || (s.me?.cashH ?? 0) < price * 100 || s.night?.status !== 'live'} onclick={() => buy(tier as TipTier)}>
            {t('phone.tip_buy', { tier: t(`phone.tip_tiers.${tier}`), price })}
          </button>
        {/each}
      </div>
    {/if}
    {#if s.me.tipShop.tradeIn && s.me.tipShop.tradeIn.tokens > 0}
      {@const wait = s.me.tipShop.tradeIn.nextAtNms != null && nowNms < s.me.tipShop.tradeIn.nextAtNms}
      <button class="wide" style="margin:0.4rem 0 0;min-height:44px" disabled={busy || wait || s.night?.status !== 'live'} onclick={trade}>{t('phone.tip_trade')}</button>
      {#if wait}<p>{t('phone.tip_trade_wait', { time: clock((s.me.tipShop.tradeIn.nextAtNms ?? 0) - nowNms) })}</p>{/if}
    {/if}
  </div>
{/if}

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
