<script lang="ts">
  /**
   * Player chat: one-to-one and group threads. Every message is kept; Compliance (the GMs) can read them.
   * Tap a message to react (the usual texting set, one each; tap yours again to take it back).
   */
  import { onDestroy, onMount, tick } from 'svelte';
  import { CHAT_REACTIONS } from '@gn/engine';
  import { run } from '@shared/ui';
  import type { ChatMessage, ChatThread, PlayerState } from '@shared/types';
  import { dapi } from '../device';

  let { s }: { s: PlayerState } = $props();
  const me = $derived(s.me?.id ?? 0);
  const others = $derived(s.players.filter((p) => p.id !== me && !p.left));
  const nameOf = (id: number) => s.players.find((p) => p.id === id)?.displayName ?? '?';
  const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const title = (t: ChatThread) => (t.kind === 'dm' ? t.members.filter((m) => m !== me).map(nameOf).join(', ') : (t.name ?? t.members.filter((m) => m !== me).map(nameOf).join(', ')));

  let chats = $state<ChatThread[]>([]);
  let open = $state<ChatThread | null>(null);
  let messages = $state<ChatMessage[]>([]);
  let draft = $state('');
  let sending = $state(false);
  let composing = $state(false);
  let picked = $state<number[]>([]);
  let groupName = $state('');
  let listEl = $state<HTMLDivElement | null>(null);

  async function loadList() {
    const r = await dapi<{ chats: ChatThread[] }>('GET', '/api/me/chats').catch(() => null);
    if (r) chats = r.chats;
  }
  async function openThread(t: ChatThread) {
    open = t;
    const r = await run(() => dapi<{ thread: ChatThread; messages: ChatMessage[] }>('GET', `/api/me/chats/${t.id}`));
    if (r) {
      open = r.thread;
      messages = r.messages;
      await markRead();
      await scrollDown();
    }
  }
  async function markRead() {
    if (!open || !messages.length) return;
    await dapi('POST', `/api/me/chats/${open.id}/read`, { upTo: messages[messages.length - 1]!.id }).catch(() => {});
  }
  async function scrollDown() {
    await tick();
    listEl?.scrollTo({ top: listEl.scrollHeight });
  }
  async function send(e: Event) {
    e.preventDefault();
    if (!open || !draft.trim() || sending) return;
    sending = true;
    const clientId = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const r = await run(() => dapi<{ message: ChatMessage }>('POST', `/api/me/chats/${open!.id}/messages`, { text: draft, clientId }));
    sending = false;
    if (r) {
      draft = '';
      if (!messages.some((m) => m.id === r.message.id)) messages = [...messages, r.message];
      await scrollDown();
    }
  }
  async function start() {
    if (!picked.length) return;
    const r = await run(() => dapi<{ chat: ChatThread }>('POST', '/api/me/chats', { members: picked, name: groupName || undefined }));
    if (r) {
      composing = false;
      picked = [];
      groupName = '';
      await loadList();
      await openThread(r.chat);
    }
  }
  const toggle = (id: number) => (picked = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);

  // ---- reactions
  /** The message whose reaction bar is open. */
  let reacting = $state<number | null>(null);
  const mine = (m: ChatMessage) => m.reactions?.find((g) => g.playerIds.includes(me))?.emoji ?? null;
  async function react(m: ChatMessage, emoji: string) {
    reacting = null;
    if (!open) return;
    const next = mine(m) === emoji ? null : emoji;
    const r = await run(() => dapi<{ messageId: number; reactions: ChatMessage['reactions'] }>('POST', `/api/me/chats/${open!.id}/messages/${m.id}/react`, { emoji: next }));
    if (r) messages = messages.map((x) => (x.id === r.messageId ? { ...x, reactions: r.reactions } : x));
  }
  const whoText = (ids: number[]) => ids.map((id) => (id === me ? 'You' : nameOf(id))).join(', ');
  function onReaction(e: Event) {
    const d = (e as CustomEvent<{ threadId: number; messageId: number; reactions: ChatMessage['reactions'] }>).detail;
    if (open && d.threadId === open.id) messages = messages.map((x) => (x.id === d.messageId ? { ...x, reactions: d.reactions } : x));
  }

  function onChat(e: Event) {
    const m = (e as CustomEvent<ChatMessage>).detail;
    if (open && m.threadId === open.id) {
      if (!messages.some((x) => x.id === m.id)) messages = [...messages, m];
      void markRead();
      void scrollDown();
    }
    void loadList();
  }
  onMount(() => {
    void loadList();
    window.addEventListener('gn:chat', onChat);
    window.addEventListener('gn:chat-reaction', onReaction);
  });
  onDestroy(() => {
    window.removeEventListener('gn:chat', onChat);
    window.removeEventListener('gn:chat-reaction', onReaction);
  });
</script>

{#if open}
  <div class="thread">
    <div class="head">
      <button onclick={() => ((open = null), loadList())}>‹ Chats</button>
      <strong class="grow center">{title(open)}</strong>
    </div>
    {#if open.kind === 'group'}<p class="small muted center">{open.members.map(nameOf).join(', ')}</p>{/if}
    <div class="msgs" bind:this={listEl}>
      {#each messages as m (m.id)}
        <div class="msg" class:mine={m.playerId === me}>
          {#if m.playerId !== me && open.kind === 'group'}<span class="small muted">{nameOf(m.playerId)}</span>{/if}
          <button class="bubble" aria-label="React to: {m.text}" aria-expanded={reacting === m.id} onclick={() => (reacting = reacting === m.id ? null : m.id)}>{m.text}</button>
          {#if reacting === m.id}
            <div class="rbar" role="group" aria-label="Reactions">
              {#each CHAT_REACTIONS as r (r)}<button class="remoji" class:on={mine(m) === r} aria-pressed={mine(m) === r} onclick={() => react(m, r)}>{r}</button>{/each}
            </div>
          {/if}
          {#if m.reactions?.length}
            <div class="rx">
              {#each m.reactions as g (g.emoji)}
                <button class="rchip" class:on={g.playerIds.includes(me)} title={whoText(g.playerIds)} aria-label="{g.emoji} {whoText(g.playerIds)}" onclick={() => react(m, g.emoji)}>{g.emoji}{#if g.playerIds.length > 1}<span>{g.playerIds.length}</span>{/if}</button>
              {/each}
            </div>
          {/if}
          <span class="tiny muted">{time(m.createdAt)}</span>
        </div>
      {:else}
        <p class="muted small center">No messages yet.</p>
      {/each}
    </div>
    <form class="compose" onsubmit={send}>
      <input bind:value={draft} maxlength="500" placeholder="Message" aria-label="Message" />
      <button class="primary" type="submit" disabled={!draft.trim() || sending}>Send</button>
    </form>
    <p class="tiny muted center">Compliance keeps a record of every message.</p>
  </div>
{:else if composing}
  <div class="cd">
    <h3>New chat</h3>
    <p>Pick one associate for a private chat, or several for a group.</p>
    <div class="row" style="margin:0.6rem 0">
      {#each others as p (p.id)}
        <button class="chip" class:on={picked.includes(p.id)} onclick={() => toggle(p.id)}>{p.displayName}</button>
      {/each}
    </div>
    {#if picked.length > 1}<input class="s" bind:value={groupName} maxlength="40" placeholder="Group name (optional)" aria-label="Group name" />{/if}
    <div class="row">
      <button onclick={() => ((composing = false), (picked = []))}>Cancel</button>
      <button class="primary" disabled={!picked.length} onclick={start}>Start chat</button>
    </div>
  </div>
{:else}
  <button class="primary wide" onclick={() => (composing = true)}>New chat</button>
  {#each chats as c (c.id)}
    <button class="row-btn" onclick={() => openThread(c)}>
      <span class="grow">
        <strong>{title(c)}</strong>
        <span class="last">{c.last ? `${c.last.playerId === me ? 'You' : nameOf(c.last.playerId)}: ${c.last.text}` : 'No messages yet'}</span>
      </span>
      {#if c.unread}<span class="badge-count">{c.unread}</span>{/if}
    </button>
  {:else}
    <p class="muted small center">No chats yet. Start one to talk strategy.</p>
  {/each}
{/if}

<style>
  /* The bubble is a button now (tap to react) but keeps the bubble look from phone.css. */
  button.bubble { font: inherit; color: inherit; text-align: left; min-height: 0; cursor: pointer; }
  .rbar { display: flex; gap: 0.15rem; padding: 0.2rem 0.35rem; margin-top: 0.2rem; border-radius: 999px; background: var(--panel); border: 1px solid var(--line); box-shadow: 0 0.3rem 0.9rem #0006; }
  .remoji { font-size: 1.45rem; line-height: 1; min-width: 2.4rem; min-height: 2.4rem; padding: 0; background: none; border: 0; border-radius: 50%; }
  .remoji.on { background: color-mix(in srgb, var(--accent) 35%, transparent); }
  .rx { display: flex; flex-wrap: wrap; gap: 0.25rem; margin-top: -0.35rem; position: relative; }
  .rchip { display: inline-flex; align-items: center; gap: 0.15rem; font-size: 0.95rem; line-height: 1; min-height: 1.7rem; padding: 0.1rem 0.45rem; border-radius: 999px; background: var(--panel); border: 1px solid var(--line); }
  .rchip.on { border-color: var(--accent); }
  .rchip span { font-size: 0.72rem; color: var(--muted); }
</style>
