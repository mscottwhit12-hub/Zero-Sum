<script lang="ts">
  import UpdateGuard from '@shared/UpdateGuard.svelte';
  import { onDestroy, onMount } from 'svelte';
  import { ApiError, get } from '@shared/api';
  import { t } from '@shared/copy';
  import { connectLive, type Live } from '@shared/socket';
  import Toasts from '@shared/Toasts.svelte';
  import { toast } from '@shared/ui';
  import type { GameInfo, GmState, WhoAmI } from '@shared/types';
  import Audit from './screens/Audit.svelte';
  import Dashboard from './screens/Dashboard.svelte';
  import Devices from './screens/Devices.svelte';
  import Games from './screens/Games.svelte';
  import Library from './screens/Library.svelte';
  import Locked from './screens/Locked.svelte';
  import Login from './screens/Login.svelte';
  import Players from './screens/Players.svelte';
  import ResultWizard from './screens/ResultWizard.svelte';
  import Settings from './screens/Settings.svelte';
  import Setup from './screens/Setup.svelte';
  import Mood from './screens/Mood.svelte';
  import Espionage from './screens/Espionage.svelte';
  import AwardsScreen from './screens/Awards.svelte';
  import SubDesk from './screens/SubDesk.svelte';
  import Bets from './screens/Bets.svelte';
  import Notify from './screens/Notify.svelte';
  import Market from './screens/Market.svelte';
  import Rulebook from './screens/Rulebook.svelte';
  import Seating from './screens/Seating.svelte';
  import Sounds from './screens/Sounds.svelte';
  import Archive from './screens/Archive.svelte';
  import JoinQr from './screens/JoinQr.svelte';
  import Handicaps from './screens/Handicaps.svelte';
  import BoardHost from './screens/BoardHost.svelte';
  import OverrunPrompt from './screens/OverrunPrompt.svelte';
  import Chats from './screens/Chats.svelte';
  import { BOARDS } from './boards';

  type Phase = 'loading' | 'setup' | 'login' | 'ready';
  let phase = $state<Phase>('loading');
  let whoami = $state<WhoAmI | null>(null);
  let live = $state<Live<GmState> | null>(null);
  let gmState = $state<GmState | null>(null);
  let connected = $state(false);
  let unsub: (() => void)[] = [];

  const ROUTES = [
    { id: 'dashboard', label: 'Dashboard', field: true },
    { id: 'games', label: 'Games', field: true },
    { id: 'mood', label: 'Mood', field: true },
    { id: 'espionage', label: 'Espionage', field: true },
    { id: 'awards', label: 'Awards', field: true },
    { id: 'notify', label: 'Messages', field: true },
    { id: 'chats', label: 'Player chats', field: true },
    { id: 'players', label: 'Players', field: true },
    { id: 'bets', label: 'Bets', field: false },
    { id: 'market', label: 'Market', field: false },
    { id: 'handicaps', label: 'Handicaps', field: false },
    { id: 'seating', label: 'Seating', field: false },
    { id: 'sounds', label: 'Soundboard', field: false },
    { id: 'rules', label: 'Rulebook', field: false },
    { id: 'qr', label: 'Join QR', field: false },
    { id: 'archive', label: 'Archive & exports', field: false },
    { id: 'library', label: 'Library', field: false },
    { id: 'settings', label: 'Settings', field: false },
    { id: 'devices', label: 'Devices & GMs', field: false },
    { id: 'audit', label: 'Audit log', field: false },
  ] as const;
  type Route = (typeof ROUTES)[number]['id'] | `board-${number}`;
  type Nav = { id: Route; label: string; field: boolean };
  /** One tab per running game that has an installed board. */
  const boardTabs = $derived<Nav[]>(
    (gmState?.games ?? []).filter((g) => g.status === 'active' && g.board && BOARDS[g.board]).map((g) => ({ id: `board-${g.id}` as Route, label: g.name, field: true })),
  );
  /** Sub-GMs get the simplified console (Tate, Nov 27): these screens only, Desk instead of the Dashboard. */
  const sub = $derived(!!whoami && whoami.role !== 'master');
  const SUB_ROUTES: Record<string, string> = { dashboard: 'Desk', games: 'Games', mood: 'Mood', espionage: 'Challenges', chats: 'Player chats', players: 'Players' };
  const NAV = $derived<Nav[]>(
    sub
      ? [{ id: 'dashboard', label: 'Desk', field: true }, ...boardTabs, ...ROUTES.filter((r) => r.id !== 'dashboard' && SUB_ROUTES[r.id]).map((r) => ({ ...r, label: SUB_ROUTES[r.id]! }))]
      : [ROUTES[0], ...boardTabs, ...ROUTES.slice(1)],
  );
  /** The tabs used all night (plus running game boards) are big; setup and rarely used tabs are smaller, below. */
  const PRIMARY = new Set<string>(['dashboard', 'games', 'players', 'market', 'seating', 'notify']);
  const isMain = (r: Nav) => sub || PRIMARY.has(r.id) || r.id.startsWith('board-');
  const NAV_MAIN = $derived(NAV.filter(isMain));
  /** Counts on nav tabs: challenge claims waiting for a GM. */
  const claimsWaiting = $derived((gmState?.gm?.challenges ?? []).filter((c) => c.status === 'accepted' && c.claimedAt != null).length);
  /** Awards needing a GM: ties / empty votes once the vote closed, GM awards with no winner. */
  const awardsWaiting = $derived((gmState?.gm?.awards?.results ?? []).filter((r) => r.needsGm && (r.kind === 'gm' ? !!gmState?.gm?.awards?.opened : true)).length);
  /** Sub-GM challenge offers waiting for the Master (counted on the Master's Challenges tab only). */
  const offersWaiting = $derived(sub ? 0 : (gmState?.gm?.proposals ?? []).filter((p) => p.status === 'pending').length);
  const navCount = (id: string) => (id === 'espionage' ? claimsWaiting + offersWaiting : id === 'awards' ? awardsWaiting : 0);
  const moreCount = $derived(NAV.filter((r) => !BAR.some((x) => x.id === r.id)).reduce((n, r) => n + navCount(r.id), 0));
  const NAV_REST = $derived(NAV.filter((r) => !isMain(r)));
  /** Phone bottom bar: board tabs first, then field actions, four buttons in all; everything else under More. */
  const BAR = $derived<Nav[]>(
    sub
      ? (['dashboard', 'games', 'mood', 'espionage', 'chats'] as const).map((id) => NAV.find((r) => r.id === id)!).filter(Boolean).map((r) => (r.id === 'chats' ? { ...r, label: 'Chats' } : r))
      : [...boardTabs.slice(0, 2), ...ROUTES.filter((r) => r.field).slice(0, 4 - Math.min(2, boardTabs.length))],
  );
  /** A sub-GM landing on a screen that isn't theirs goes to the Desk. */
  $effect(() => {
    if (sub && !route.startsWith('board-') && !SUB_ROUTES[route]) go('dashboard');
  });
  const readRoute = (): Route => {
    const h = location.hash.replace(/^#\/?/, '') as Route;
    return ROUTES.some((r) => r.id === h) || /^board-\d+$/.test(h) ? h : 'dashboard';
  };
  let route = $state<Route>(readRoute());
  const boardGame = $derived(route.startsWith('board-') ? (gmState?.games.find((g) => g.id === Number(route.slice(6)) && g.status === 'active' && g.board) ?? null) : null);
  let moreOpen = $state(false);
  const go = (r: Route) => {
    location.hash = `/${r}`;
    moreOpen = false;
  };

  let wizard = $state<{ game: GameInfo; correction: boolean; prefill?: number[][] | null } | null>(null);

  async function boot() {
    phase = 'loading';
    try {
      const s = await get<{ needsSetup: boolean }>('/api/setup/status');
      if (s.needsSetup) return (phase = 'setup');
      const me = await get<{ gm: WhoAmI }>('/api/gm/me');
      whoami = me.gm;
      phase = 'ready';
      connect();
    } catch (e) {
      phase = e instanceof ApiError && e.status === 401 ? 'login' : 'login';
    }
  }

  function connect() {
    live?.close();
    unsub.forEach((u) => u());
    live = connectLive<GmState>('gm', {}, {
      'device:approval': (d) => {
        const x = d as { kind: string; displayName: string };
        toast(`${x.kind === 'rejoin' ? 'Rejoin' : 'Late join'} request: ${x.displayName}`);
        navigator.vibrate?.(80);
      },
      'board:update': (d) => window.dispatchEvent(new CustomEvent('gn:board-update', { detail: d })),
      'music:pos': (d) => window.dispatchEvent(new CustomEvent('gn:music-pos', { detail: d })),
      'board:claims': (d) => window.dispatchEvent(new CustomEvent('gn:board-claims', { detail: d })),
      'chat:message': () => window.dispatchEvent(new Event('gn:gm-chat')),
      'chat:reaction': () => window.dispatchEvent(new Event('gn:gm-chat')),
      'chat:thread': () => window.dispatchEvent(new Event('gn:gm-chat')),
      'gm:device_pause': async () => {
        const me = await get<{ gm: WhoAmI }>('/api/gm/me').catch(() => null);
        if (me) whoami = me.gm;
        connect(); // fresh snapshot for the new view
      },
      connect_error: (err) => {
        if ((err as Error).message === 'unauthorized') {
          live?.close();
          phase = 'login';
        }
      },
    });
    unsub = [live.state.subscribe((s) => (gmState = s)), live.connected.subscribe((c) => (connected = c))];
  }

  onMount(() => {
    boot();
    const onHash = () => (route = readRoute());
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  });
  onDestroy(() => {
    live?.close();
    unsub.forEach((u) => u());
  });

  const layout = $derived(whoami?.deviceType ?? 'laptop');
  const openWizard = (game: GameInfo, correction = false) => (wizard = { game, correction });
</script>

<Toasts />
<UpdateGuard />

{#if phase === 'loading'}
  <p class="muted center">Loading…</p>
{:else if phase === 'setup'}
  <Setup ondone={boot} />
{:else if phase === 'login'}
  <Login ondone={boot} />
{:else if whoami?.paused}
  <Locked gs={gmState} onunlock={boot} />
{:else if whoami}
  <div class="shell {layout}">
    <header class="top spread">
      <strong>{t('brand.gm')}</strong>
      <span class="row small muted">
        <span class="dot" style="background:{connected ? 'var(--good)' : 'var(--bad)'}"></span>
        {whoami.name} · {whoami.role === 'master' ? 'Master' : 'Sub GM'}
      </span>
    </header>

    {#if layout === 'laptop'}
      <nav class="side">
        {#each NAV_MAIN as r (r.id)}
          <button class="main" class:on={route === r.id} class:board={r.id.startsWith('board-')} onclick={() => go(r.id)}>{r.label}{#if navCount(r.id)} <span class="ncount">{navCount(r.id)}</span>{/if}</button>
        {/each}
        <div class="navsep" aria-hidden="true"></div>
        {#each NAV_REST as r (r.id)}
          <button class="minor" class:on={route === r.id} onclick={() => go(r.id)}>{r.label}{#if navCount(r.id)} <span class="ncount">{navCount(r.id)}</span>{/if}</button>
        {/each}
      </nav>
    {/if}

    <main class="content">
      {#if whoami.role === 'master'}<OverrunPrompt gs={gmState} />{/if}
      {#if route === 'dashboard' && sub}<SubDesk gs={gmState} onboard={(id) => go(`board-${id}`)} onresult={(g) => openWizard(g)} />
      {:else if route === 'dashboard'}<Dashboard gs={gmState} {whoami} onresult={(g) => openWizard(g)} />
      {:else if route === 'games'}<Games gs={gmState} {whoami} onresult={openWizard} />
      {:else if route === 'players'}<Players gs={gmState} {whoami} />
      {:else if route === 'mood'}<Mood gs={gmState} master={!sub} />
      {:else if route === 'espionage'}<Espionage gs={gmState} master={!sub} />
      {:else if route === 'awards'}<AwardsScreen gs={gmState} />
      {:else if route === 'notify'}<Notify gs={gmState} />
      {:else if route === 'chats'}<Chats gs={gmState} />
      {:else if route === 'bets'}<Bets gs={gmState} />
      {:else if route === 'market'}<Market gs={gmState} {whoami} />
      {:else if route === 'handicaps'}<Handicaps gs={gmState} {whoami} />
      {:else if route === 'seating'}<Seating gs={gmState} {whoami} />
      {:else if route === 'sounds'}<Sounds gs={gmState} {whoami} />
      {:else if route === 'rules'}<Rulebook {whoami} />
      {:else if route === 'qr'}<JoinQr gs={gmState} />
      {:else if route === 'archive'}<Archive {whoami} />
      {:else if route === 'library'}<Library gs={gmState} {whoami} />
      {:else if route === 'settings'}<Settings gs={gmState} {whoami} />
      {:else if route === 'devices'}<Devices {whoami} onlogout={() => { live?.close(); phase = 'login'; }} ondevice={(d) => whoami && (whoami = { ...whoami, deviceType: d })} />
      {:else if route === 'audit'}<Audit />
      {:else if boardGame}
        {#key boardGame.id}<BoardHost gs={gmState} game={boardGame} onfinish={(p) => (wizard = { game: boardGame!, correction: false, prefill: p })} />{/key}
      {:else if route.startsWith('board-')}<p class="muted">That game has finished. Its result is on the Dashboard.</p>
      {/if}
    </main>

    {#if layout === 'phone'}
      <!-- Field actions first on the phone (spec §16). -->
      <nav class="bottom" class:sub>
        {#each BAR as r (r.id)}
          <button class:on={route === r.id} onclick={() => go(r.id)}>{r.label}{#if navCount(r.id)} <span class="ncount">{navCount(r.id)}</span>{/if}</button>
        {/each}
        {#if !sub}<button class:on={moreOpen || !BAR.some((r) => r.id === route)} onclick={() => (moreOpen = !moreOpen)}>More{#if moreCount} <span class="ncount">{moreCount}</span>{/if}</button>{/if}
      </nav>
      {#if moreOpen}
        <div class="more panel">
          {#each NAV.filter((r) => !BAR.some((x) => x.id === r.id)) as r (r.id)}
            <button class="big" class:minor={!isMain(r)} onclick={() => go(r.id)}>{r.label}{#if navCount(r.id)} <span class="ncount">{navCount(r.id)}</span>{/if}</button>
          {/each}
        </div>
      {/if}
    {/if}
  </div>

  {#if wizard}
    <ResultWizard gs={gmState} game={wizard.game} correction={wizard.correction} prefill={wizard.prefill ?? null} onclose={() => (wizard = null)} />
  {/if}
{/if}

<style>
  .center {
    text-align: center;
    margin-top: 3rem;
  }
  .shell.laptop {
    display: grid;
    /* minmax(0, …): a wide child (the schedule timeline, a table) scrolls inside its card instead of widening the page */
    grid-template-columns: 190px minmax(0, 1fr);
    grid-template-rows: auto 1fr;
    min-height: 100vh;
  }
  .top {
    grid-column: 1 / -1;
    padding: 0.65rem 1.1rem;
    border-bottom: 1px solid var(--line);
    background: color-mix(in srgb, var(--panel) 92%, transparent);
    box-shadow: inset 0 -1px 0 var(--ring);
  }
  .top strong {
    font: 400 1.08rem var(--serif);
    letter-spacing: 0.12em;
    font-variant-caps: all-small-caps;
    background: var(--tag-bg);
    color: var(--tag-ink);
    padding: 0.2rem 0.85rem;
    border-radius: 6px;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.12);
  }
  .top .dot {
    width: 10px;
    height: 10px;
    /* neutral halo: the dot's own colour (green / red) is set inline, so the halo must not hard-code green */
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--text) 16%, transparent);
  }
  .side {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 0.8rem;
    border-right: 1px solid var(--line);
  }
  .side button {
    text-align: left;
    min-height: 38px;
    padding: 0 0.8rem;
    border-color: transparent;
    background: transparent;
  }
  .side button.main {
    min-height: 48px;
    font-size: 1.05rem;
    font-weight: 600;
  }
  .side button.minor {
    min-height: 32px;
    font-size: 0.88rem;
    color: var(--muted);
  }
  .side button.minor.on {
    color: inherit;
  }
  .navsep {
    height: 1px;
    background: var(--line);
    margin: 0.5rem 0.4rem;
  }
  .more :global(button.minor) {
    font-size: 0.9rem;
    opacity: 0.85;
  }
  @media (hover: hover) {
    .side button:hover:not(:disabled) {
      background: color-mix(in srgb, var(--text) 7%, transparent);
      border-color: transparent;
    }
    .bottom button:hover:not(:disabled) {
      background: color-mix(in srgb, var(--text) 7%, transparent);
      border-color: transparent;
    }
  }
  .side button.board::before {
    content: '◆ ';
    font-size: 0.65rem;
    vertical-align: 1px;
    color: var(--gold);
  }
  .side button.on,
  .bottom button.on,
  .side button.on:hover:not(:disabled),
  .bottom button.on:hover:not(:disabled) {
    background: linear-gradient(180deg, var(--accent-hi), var(--accent));
    border-color: transparent;
    color: var(--accent-ink);
    font-weight: 650;
    box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.25), 0 1px 3px rgb(0 0 0 / 0.22);
  }
  .side button.on.board::before {
    color: var(--accent-ink);
  }
  /* Laptop: content fills a centred 4:3 area of the screen (never narrower than 1100px); margins only beyond it. */
  .content {
    padding: 1.1rem;
    max-width: max(1100px, calc(100vh * 4 / 3));
    width: 100%;
    margin-inline: auto;
  }
  .shell.phone .content {
    /* clears the fixed bottom nav (48px + its padding + the iPhone home-indicator inset) */
    padding: 0.75rem 0.75rem calc(48px + 0.25rem + max(0.25rem, env(safe-area-inset-bottom, 0px)) + 1rem);
  }
  .bottom {
    position: fixed;
    bottom: 0;
    left: 0;
    right: 0;
    /* flex, not equal columns: spare room goes evenly to every tab, so a long label ("Dashboard", "Challenges", a
       board's name) gets the width it needs and only truly cramped bars fall back to "…" */
    display: flex;
    background: color-mix(in srgb, var(--panel) 96%, transparent);
    border-top: 1px solid var(--line);
    box-shadow: inset 0 1px 0 var(--ring);
    padding: 0.25rem;
    gap: 0.15rem;
    padding-bottom: max(0.25rem, env(safe-area-inset-bottom, 0px));
  }
  .bottom button {
    flex: 1 1 auto;
    min-height: 48px;
    min-width: 0;
    border-color: transparent;
    background: transparent;
    color: var(--muted);
    border-radius: 999px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    padding-inline: 0.1rem;
    /* sized so "Dashboard" fits whole at 360px and up (the label itself is unchanged) */
    font-size: clamp(0.8rem, 3.6vw, 0.9rem);
  }
  .bottom button.on {
    color: var(--accent-ink);
  }
  /* sub-GM bar: Desk · Games · Mood · Challenges · Chats */
  .bottom.sub button {
    font-size: clamp(0.72rem, 3.2vw, 0.85rem);
  }
  .more {
    position: fixed;
    bottom: calc(48px + 0.25rem + max(0.25rem, env(safe-area-inset-bottom, 0px)) + 0.5rem);
    right: 0.5rem;
    left: 0.5rem;
    display: grid;
    gap: 0.4rem;
    z-index: 20;
    max-height: calc(100dvh - 130px - env(safe-area-inset-bottom, 0px));
    overflow-y: auto;
  }
</style>
