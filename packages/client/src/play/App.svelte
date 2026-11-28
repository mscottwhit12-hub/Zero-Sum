<script lang="ts">
  import { armPhoneSound, phoneSound } from './sound';
  import { onDestroy, onMount } from 'svelte';
  import { copy, t } from '@shared/copy';
  import { gold } from '@shared/format';
  import { connectLive, secondsToNextTick, type Live } from '@shared/socket';
  import Toasts from '@shared/Toasts.svelte';
  import { toast } from '@shared/ui';
  import { signedGold } from '@shared/format';
  import type { PlayerState } from '@shared/types';
  import Feed from './apps/Feed.svelte';
  import Market from './apps/Market.svelte';
  import MessagesHub from './apps/MessagesHub.svelte';
  import Profile from './apps/Profile.svelte';
  import Rules from './apps/Rules.svelte';
  import Leaderboard from './Leaderboard.svelte';
  import Bets from './apps/Bets.svelte';
  import Wallet from './apps/Wallet.svelte';
  import Vote from './apps/Vote.svelte';
  import RiskApp from './apps/RiskApp.svelte';
  import Challenges from './apps/Challenges.svelte';
  import Awards from './apps/Awards.svelte';
  import PhoneFinale from './PhoneFinale.svelte';
  import UpdateGuard from '@shared/UpdateGuard.svelte';
  import CatanApp from './apps/CatanApp.svelte';
  import { minterBrand } from './fun/minter/themes.svelte';
  import { FUN_APPS } from './fun';
  import { dapi, deviceToken, pendingToken, setDeviceToken, setPendingToken, store } from './device';
  import Join from './Join.svelte';
  import Statement from './Statement.svelte';
  import './phone.css';
  import { feedText } from '@shared/feedText';
  import { dockfx, setOrigin, zoom } from './zoom';

  type Phase = 'boot' | 'join' | 'waiting' | 'phone';
  let phase = $state<Phase>('boot');
  let bootLine = $state(0);
  let denied = $state(false);
  let live: Live<PlayerState> | null = null;
  let s = $state<PlayerState | null>(null);
  let connected = $state(false);
  let unsub: (() => void)[] = [];
  /** After an update reload, reopen the app that was on screen (UpdateGuard saves it). */
  function resumeApp(): string | null {
    try {
      const a = sessionStorage.getItem('gn_resume_app');
      sessionStorage.removeItem('gn_resume_app');
      return a || null;
    } catch {
      return null;
    }
  }
  const resumedApp = resumeApp();
  let app = $state<string | null>(resumedApp);
  // Home-screen pages: home, and the leaderboard one swipe to the right (like the Today view on a real phone).
  let page = $state<'home' | 'board'>('home');
  let dragX = $state(0);
  let swipe: { id: number; x: number; y: number; on: boolean; t: number } | null = null;
  let swiped = false;
  const SWIPE_DIST = 60;
  /** Decide the page from how far (or how fast) the finger went. A quick flick counts like a long drag. */
  function settle(dx: number, ms: number) {
    const flick = ms < 300 && Math.abs(dx) > 25;
    if (page === 'home' && (dx > SWIPE_DIST || (flick && dx > 0))) page = 'board';
    else if (page === 'board' && (dx < -SWIPE_DIST || (flick && dx < 0))) page = 'home';
  }
  function swDown(e: PointerEvent) {
    // Touch is handled by the touch listeners below (they can stop the browser's own scrolling); this is mouse/pen.
    if (e.pointerType === 'touch') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, t: Date.now() };
    // Window listeners instead of pointer capture: they keep working however the drag ends.
    window.addEventListener('pointermove', swMove);
    window.addEventListener('pointerup', swUp);
    window.addEventListener('pointercancel', swUp);
  }
  function swMove(e: PointerEvent) {
    if (!swipe || e.pointerId !== swipe.id) return;
    const dx = e.clientX - swipe.x;
    const dy = e.clientY - swipe.y;
    if (!swipe.on) {
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
      swipe.on = true;
    }
    // Home can only be pulled to the right, the leaderboard only back to the left: no overscroll past either page.
    dragX = page === 'home' ? Math.max(0, dx) : Math.min(0, dx);
  }
  function swUp(e: PointerEvent) {
    if (!swipe || e.pointerId !== swipe.id) return;
    window.removeEventListener('pointermove', swMove);
    window.removeEventListener('pointerup', swUp);
    window.removeEventListener('pointercancel', swUp);
    if (swipe.on) {
      settle(dragX, Date.now() - swipe.t);
      // the click that follows a drag must not open whatever was under the finger
      swiped = true;
      setTimeout(() => (swiped = false), 0);
    }
    swipe = null;
    dragX = 0;
  }
  /**
   * Touch swipes. The leaderboard page scrolls up and down, so with pointer events the browser took over any slightly
   * diagonal swipe as a scroll and cancelled the drag (swiping back felt stuck). Touch events let us claim the gesture
   * (preventDefault) as soon as it is clearly sideways; vertical scrolling is left alone.
   */
  function swipeTouch(node: HTMLElement) {
    let st: { x: number; y: number; t: number; on: boolean; off: boolean } | null = null;
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1) return (st = null);
      const p = e.touches[0]!;
      st = { x: p.clientX, y: p.clientY, t: Date.now(), on: false, off: false };
    };
    const move = (e: TouchEvent) => {
      if (!st || st.off) return;
      const p = e.touches[0]!;
      const dx = p.clientX - st.x;
      const dy = p.clientY - st.y;
      if (!st.on) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (Math.abs(dx) < Math.abs(dy) * 1.2) return void (st.off = true); // a scroll: not ours
        st.on = true;
      }
      e.preventDefault(); // ours: the page must not scroll or bounce under the finger
      dragX = page === 'home' ? Math.max(0, dx) : Math.min(0, dx);
    };
    const end = () => {
      if (st?.on) {
        settle(dragX, Date.now() - st.t);
        swiped = true;
        setTimeout(() => (swiped = false), 0);
      }
      st = null;
      dragX = 0;
    };
    node.addEventListener('touchstart', start, { passive: true });
    node.addEventListener('touchmove', move, { passive: false });
    node.addEventListener('touchend', end);
    node.addEventListener('touchcancel', end);
    return {
      destroy() {
        node.removeEventListener('touchstart', start);
        node.removeEventListener('touchmove', move);
        node.removeEventListener('touchend', end);
        node.removeEventListener('touchcancel', end);
      },
    };
  }
  let now = $state(Date.now());
  const clockTimer = setInterval(() => (now = Date.now()), 1000);
  let poll: ReturnType<typeof setInterval> | null = null;

  const BOOT: string[] = (copy as { phone: { boot: string[] } }).phone.boot;
  const APPS = [
    { id: 'vote', icon: '☎' },
    { id: 'awards', icon: '★' },
    { id: 'risk', icon: '⚔' },
    { id: 'catan', icon: '⬡' },
    { id: 'wallet', icon: '◎' },
    { id: 'market', icon: '↗' },
    { id: 'bets', icon: '⚄' },
    { id: 'messages', icon: '✉' },
    { id: 'challenges', icon: '✦' },
    { id: 'feed', icon: '☰' },
    { id: 'rules', icon: '§' },
    { id: 'profile', icon: '☺' },
    ...FUN_APPS.map((f) => ({ id: f.id, icon: f.icon })),
  ];
  const funApp = (id: string | null) => FUN_APPS.find((f) => f.id === id) ?? null;
  let lockApp = $state<string | null>(null);

  let routedAs: string | null = null;
  function route() {
    stopPoll();
    const tok = deviceToken();
    // A different account (or none) on this phone: start on the home screen, never inside the last account's app.
    if (tok !== routedAs) {
      // (First boot after an update reload keeps the app that was open; any other account change goes home.)
      if (!(routedAs === null && resumedApp && tok)) app = null;
      routedAs = tok;
    }
    if (tok) {
      phase = 'phone';
      connect();
    } else if (pendingToken()) {
      phase = 'waiting';
      startPoll();
    } else phase = 'join';
  }
  // Another tab on this browser signed in as someone else: identity is per browser, so follow it rather than mix
  // two accounts in one tab (e.g. a Minter syncing taps under the wrong player).
  function onStorage(e: StorageEvent) {
    if (e.key === 'gn_device' && e.newValue !== routedAs) location.reload();
  }

  async function boot() {
    let booted = false;
    try {
      booted = sessionStorage.getItem('gn_booted') === '1';
      sessionStorage.setItem('gn_booted', '1');
    } catch {
      /* ignore */
    }
    if (!booted) for (bootLine = 0; bootLine < BOOT.length; bootLine++) await new Promise((r) => setTimeout(r, 380));
    route();
  }

  function connect() {
    live?.close();
    unsub.forEach((u) => u());
    live = connectLive<PlayerState>('player', { deviceToken: deviceToken() }, {
      'night:update': (d) => {
        const x = d as { tradingClosed?: boolean };
        if (x.tradingClosed && s?.night && !s.night.tradingClosed && s.night.status !== 'ended')
          toast(t('phone.trading_closed_toast', { fee: Math.round(s.night.rules.endSellProfitFeeFrac * 100) }));
      },
      // The GM archived this night: this phone's identity is gone. Back to the join screen.
      'night:archived': () => {
        setDeviceToken(null);
        setPendingToken(null);
        live?.close();
        route();
      },
      'chat:message': (d) => window.dispatchEvent(new CustomEvent('gn:chat', { detail: d })),
      'chat:reaction': (d) => window.dispatchEvent(new CustomEvent('gn:chat-reaction', { detail: d })),
      'vote:bounty': (d) => toast(t('phone.vote_bounty', { gold: signedGold((d as { goldH: number }).goldH) })),
      'espionage:notyet': () => toast(t('phone.espionage_not_yet')),
      'espionage:result': (d) => toast((d as { success: boolean }).success ? t('phone.espionage_success') : t('phone.espionage_fail'), (d as { success: boolean }).success ? 'ok' : 'error'),
      'achievement:new': (d) => {
        const a = d as { playerId: number; type: string };
        if (a.playerId === s?.me?.id) toast(t('phone.achievement_new', { achievement: t(`achievements.${a.type}.name`) }));
      },
      connect_error: (e) => {
        if ((e as Error).message === 'unknown_device') {
          live?.close();
          setDeviceToken(null);
          route();
        }
      },
    });
    unsub = [live.state.subscribe((v) => (s = v)), live.connected.subscribe((c) => (connected = c))];
  }

  /** Tell the server too, so the GM's approval list drops this request. A failed call must not trap the player here. */
  async function cancelWaiting() {
    const tok = pendingToken();
    const r = tok ? await dapi<{ status: string }>('POST', '/api/join/cancel', {}, tok).catch(() => null) : null;
    // The GM approved at the very same moment: keep the token so the poll lets them in, rather than leave a ghost player.
    if (r?.status === 'approved') return route();
    setPendingToken(null);
    route();
  }

  function startPoll() {
    const check = async () => {
      const r = await dapi<{ status: string }>('GET', '/api/join/status', undefined, pendingToken()).catch(() => null);
      if (r?.status === 'approved') {
        setDeviceToken(pendingToken());
        setPendingToken(null);
        route();
      } else if (r?.status === 'denied' || r?.status === 'unknown') {
        setPendingToken(null);
        denied = r.status === 'denied';
        route();
      }
    };
    check();
    poll = setInterval(check, 2000);
  }
  const stopPoll = () => poll && (clearInterval(poll), (poll = null));

  onMount(() => {
    window.addEventListener('storage', onStorage);
    void boot();
  });
  onDestroy(() => {
    window.removeEventListener('storage', onStorage);
    live?.close();
    unsub.forEach((u) => u());
    stopPoll();
    clearInterval(clockTimer);
  });

  // ---- badges (no banners, red counts only) + vibration on new items
  let feedSeen = $state(Number(store.get('gn_feed_seen') ?? 0));
  const unreadMessages = $derived(
    (s?.me?.messages.filter((m) => !m.read).length ?? 0) +
      (s?.me?.tips?.filter((x) => !x.read).length ?? 0) +
      (s?.me?.gifts?.filter((x) => !x.read).length ?? 0),
  );
  const vote = $derived(s?.me?.vote ?? null);
  const voteOpen = $derived(!!vote?.open && s?.night?.status === 'live');
  const voteBadge = $derived(voteOpen && vote?.myTarget == null ? 1 : 0);
  // The Q4 awards vote ("Peer review"): its own app and incoming call while it's open.
  const awards = $derived(s?.me?.awards ?? null);
  const awardsOpen = $derived(!!awards?.open && s?.night?.status === 'live');
  const awardsLeft = $derived(awards?.questions.filter((q) => q.myTarget == null).length ?? 0);
  const hasRisk = $derived(!!s?.me?.boardGames?.some((g) => g.board === 'risk'));
  const hasCatan = $derived(!!s?.me?.boardGames?.some((g) => g.board === 'catan'));
  const apps = $derived(APPS.filter((a) => (a.id !== 'vote' || voteOpen) && (a.id !== 'awards' || awardsOpen) && (a.id !== 'risk' || hasRisk) && (a.id !== 'catan' || hasCatan)));
  // Theme layout only: the four dock apps; everything else (Vote only while a poll is open) goes on the grid.
  const DOCK = ['messages', 'market', 'wallet', 'feed'];
  const dockApps = $derived(DOCK.map((id) => apps.find((a) => a.id === id)).filter((a): a is (typeof APPS)[number] => !!a));
  const gridApps = $derived(apps.filter((a) => !DOCK.includes(a.id)));
  const latest = $derived(s?.feed?.[0] ? feedText(s.feed[0], s.players) : 'Quiet so far.');
  // Incoming call: once per quarter until answered or declined (decline = snooze; the badge stays).
  let callDone = $state(store.get('gn_call_done') ?? '');
  const callKey = $derived(vote && s?.night ? `${s.night.id}:${vote.quarter}` : '');
  const ringing = $derived(voteOpen && vote != null && vote.myTarget == null && callDone !== callKey && app !== 'vote');
  // The awards call rings after the quarter poll's call is dealt with (both open at the start of Q4).
  const awardsKey = $derived(s?.night ? `${s.night.id}:awards` : '');
  let awardsCallDone = $state(store.get('gn_awards_call_done') ?? '');
  const awardsRinging = $derived(!ringing && awardsOpen && awardsLeft > 0 && awardsCallDone !== awardsKey && app !== 'awards');
  function endAwardsCall(answer: boolean) {
    awardsCallDone = awardsKey;
    store.set('gn_awards_call_done', awardsCallDone);
    if (answer) openApp('awards');
  }
  function endCall(answer: boolean) {
    callDone = callKey;
    store.set('gn_call_done', callDone);
    if (answer) openApp('vote');
  }
  $effect(() => {
    if (!ringing && !awardsRinging) return;
    navigator.vibrate?.([400, 200, 400, 200, 400]);
    phoneSound('phone_ring');
    const h = setInterval(() => {
      navigator.vibrate?.([400, 200, 400]);
      phoneSound('phone_ring');
    }, 3000);
    return () => clearInterval(h);
  });
  $effect(() => {
    if (app === 'vote' && !voteOpen && vote == null) app = null;
    if (app === 'awards' && !awardsOpen && awards == null) app = null;
  });
  $effect(() => {
    if (app === 'risk' && !hasRisk) app = null; // the game ended: the app goes away
    if (app === 'catan' && !hasCatan) app = null;
  });
  const unseenFeed = $derived((s?.feed ?? []).filter((f) => f.id > feedSeen).length);
  const chatUnread = $derived(s?.me?.chatUnread ?? 0);
  // Challenges badge: new challenges, plus GM answers (done, failed, "not yet") since the app was last open.
  let chSeen = $state(Number(store.get('gn_ch_seen') ?? 0));
  const challengeBadge = $derived(
    (s?.me?.challenges ?? []).filter((c) => c.status === 'sent' || Math.max(c.resolvedAt ?? 0, c.notYetAt ?? 0) > chSeen).length,
  );
  $effect(() => {
    if (app !== 'challenges') return;
    void s?.me?.challenges;
    chSeen = Date.now();
    store.set('gn_ch_seen', String(chSeen));
  });
  const awardsBadge = $derived(awardsOpen && awardsLeft > 0 ? 1 : 0);
  const badges = $derived<Record<string, number>>({ messages: unreadMessages + chatUnread, challenges: challengeBadge, feed: unseenFeed, vote: voteBadge, awards: awardsBadge });
  // Phone sounds for the player's own news (only while the app is on screen; Profile has the switch).
  armPhoneSound();
  let prevCounts: Record<'msg' | 'tip' | 'gift' | 'ch' | 'won', number> | null = null;
  $effect(() => {
    const me = s?.me;
    if (!me) return;
    const c = {
      msg: me.messages.filter((m) => !m.read).length + (me.chatUnread ?? 0),
      tip: me.tips?.filter((x) => !x.read).length ?? 0,
      gift: me.gifts?.filter((x) => !x.read).length ?? 0,
      ch: me.challenges?.filter((x) => x.status === 'sent').length ?? 0,
      won: me.challenges?.filter((x) => x.status === 'succeeded').length ?? 0,
    };
    const p = prevCounts;
    prevCounts = c;
    if (!p) return;
    // One sound per update, the best news first (a won challenge often brings a tip or gold with it).
    if (c.won > p.won) phoneSound('phone_reward');
    else if (c.gift > p.gift) phoneSound('phone_gift');
    else if (c.tip > p.tip) phoneSound('phone_tip');
    else if (c.ch > p.ch) phoneSound('phone_challenge');
    else if (c.msg > p.msg) phoneSound('phone_message');
  });
  let lastTotal = -1;
  $effect(() => {
    const total = unreadMessages + chatUnread + challengeBadge + unseenFeed + voteBadge + awardsBadge;
    if (lastTotal >= 0 && total > lastTotal) navigator.vibrate?.(60);
    lastTotal = total;
  });
  function openApp(id: string) {
    app = id;
    if (id === 'feed') markFeedSeen();
  }
  function markFeedSeen() {
    feedSeen = Math.max(feedSeen, ...(s?.feed ?? []).map((f) => f.id), 0);
    store.set('gn_feed_seen', String(feedSeen));
  }
  $effect(() => {
    if (app === 'feed' && unseenFeed) markFeedSeen();
  });

  const locked = $derived(s?.night?.status === 'paused' ? 'paused' : s?.night?.status === 'ended' && !s.night.recapDone ? 'ended' : null);
  const statementReady = $derived(s?.night?.status === 'ended' && !!s.night.recapDone);
  const countdown = $derived.by(() => {
    const until = s?.night?.pauseUntil;
    if (!until) return null;
    const ms = Math.max(0, until - now);
    return `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
  });
  const timeStr = $derived(new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  // Status bar: the market clock (seconds to the next price update) instead of the real time, which the phone
  // already shows above the app. Server clock, so a phone with a wrong clock is still right.
  let clockOffset = $state(0);
  $effect(() => {
    if (s?.night) clockOffset = s.night.serverTime - Date.now();
  });
  const tickSecs = $derived(secondsToNextTick(s?.night ?? null, now + clockOffset));
  const marketClock = $derived(
    tickSecs != null ? `▲ ${Math.floor(tickSecs / 60)}:${String(tickSecs % 60).padStart(2, '0')}` : s?.night?.status === 'paused' ? t('phone.clock_paused') : s?.night?.tradingClosed || s?.night?.status === 'ended' ? t('phone.clock_closed') : '',
  );
</script>

{#snippet tile(a: { id: string; icon: string })}
  <button class="app a-{a.id}" onclick={(e) => { setOrigin(e); openApp(a.id); }}>
    <div class="ic">{a.icon}</div>
    {#if badges[a.id]}<i class="nb">{badges[a.id]}</i>{/if}
    {a.id === 'minter' && minterBrand.name ? minterBrand.name : t(`phone.apps.${a.id}`)}
  </button>
{/snippet}

<div class="phone">
  <!-- The background bar lines live here, fixed, so app open/close zooms never scale, fade or cut them. -->
  <div class="bars" aria-hidden="true"></div>
  <Toasts />
  <UpdateGuard onreload={() => sessionStorage.setItem('gn_resume_app', app ?? '')} />
  <div class="rotate">{t('phone.rotate')}</div>

  {#if phase === 'boot'}
    <div class="boot mono">
      {#each BOOT.slice(0, bootLine + 1) as line}<div>{line}</div>{/each}
    </div>
  {:else if phase === 'join'}
    {#if denied}<p class="error pad edge">{t('phone.denied')}</p>{/if}
    <Join ondone={route} rejoin={location.hash === '#rejoin'} />
  {:else if phase === 'waiting'}
    <div class="center pad edge">
      <p>{t('phone.waiting')}</p>
      <button onclick={cancelWaiting}>Cancel</button>
    </div>
  {:else}
    <header class="sb">
      <span class="mono" aria-label={tickSecs != null ? t('tick.next', { s: tickSecs }) : undefined}>{marketClock}</span>
      <span class="r">
        {#if s?.me}<span class="gold">{gold(s.me.cashH)} gold</span>{/if}
        <span class="sig" class:off={!connected} aria-label={connected ? 'connected' : 'offline'}><i style="height:4px"></i><i style="height:7px"></i><i style="height:10px"></i></span>
      </span>
    </header>

    <div class="stage">
      {#if !s}
        <p class="center pad muted">Connecting…</p>
      {:else if !s.night || !s.me}
        <p class="center pad muted">No session in progress.</p>
      {:else if statementReady}
        <div class="view final"><Statement /></div>
      {:else if locked === 'paused' && funApp(lockApp)}
        {@const F = funApp(lockApp)!.component}
        <div class="view">
          <div class="appbar lockbar">
            <button onclick={() => (lockApp = null)}>‹ {t('minter.lock_close')}</button>
            <span class="small muted mono">{countdown ?? ''}</span>
          </div>
          <div class="list appbody"><F {s} /></div>
        </div>
      {:else if locked === 'ended' && s.finale}
        <!-- End of night: a smaller copy of the TV finale, in step with it; the statement follows. -->
        <div class="view"><PhoneFinale {s} {now} /></div>
      {:else if locked}
        <!-- Lock screen: pause (spec §15.3) / collapse stand-by. Inputs frozen. -->
        <div class="view lock">
          <div class="clock">{timeStr}</div>
          <h2>{locked === 'paused' ? t('phone.paused_title') : t('phone.ended_title')}</h2>
          <p>{locked === 'paused' ? t('phone.paused_body') : t('phone.ended_body')}</p>
          {#if locked === 'paused' && countdown}<p class="cd2">{countdown}</p>{/if}
          {#if locked === 'paused'}
            {#each FUN_APPS.filter((f) => f.onLockScreen) as f (f.id)}
              <button class="primary" onclick={() => (lockApp = f.id)}>{t('minter.lock_open')}</button>
            {/each}
          {/if}
        </div>
      {:else if ringing && vote}
        <!-- Full-screen incoming call (spec §9 / §15.2). -->
        <div class="view call">
          <div class="small muted">{t('phone.call_title')}</div>
          <div class="who">{t('phone.call_from')}</div>
          <div class="muted">{t('phone.call_body', { quarter: vote.quarter })}</div>
          <div class="btns">
            <button class="rb d" onclick={() => endCall(false)}>{t('phone.call_decline')}</button>
            <button class="rb a" onclick={() => endCall(true)}>{t('phone.call_accept')}</button>
          </div>
        </div>
      {:else if awardsRinging}
        <div class="view call">
          <div class="small muted">{t('phone.call_title')}</div>
          <div class="who">{t('phone.call_from')}</div>
          <div class="muted">{t('phone.awards_call_body')}</div>
          <div class="btns">
            <button class="rb d" onclick={() => endAwardsCall(false)}>{t('phone.call_decline')}</button>
            <button class="rb a" onclick={() => endAwardsCall(true)}>{t('phone.call_accept')}</button>
          </div>
        </div>
      {:else if app}
        <div class="view" in:zoom={{ kind: 'app' }} out:zoom={{ kind: 'app' }}>
          <div class="appbar">
            <button onclick={() => (app = null)}>‹ Home</button>
            <strong>{app === 'minter' && minterBrand.name ? minterBrand.name : t(`phone.apps.${app}`)}</strong>
          </div>
          <div class="list appbody">
            {#if app === 'vote'}<Vote {s} {now} ondone={() => { if (app === 'vote') app = null; }} />
            {:else if app === 'awards'}<Awards {s} {now} ondone={() => { if (app === 'awards') app = null; }} />
            {:else if app === 'risk'}<RiskApp {s} />
            {:else if app === 'catan'}<CatanApp {s} />
            {:else if app === 'wallet'}<Wallet {s} />
            {:else if app === 'market'}<Market {s} />
            {:else if app === 'bets'}<Bets {s} />
            {:else if app === 'messages'}<MessagesHub {s} inboxUnread={unreadMessages} {chatUnread} />
            {:else if app === 'challenges'}<Challenges {s} />
            {:else if app === 'feed'}<Feed {s} />
            {:else if app === 'rules'}<Rules {s} />
            {:else if app === 'profile'}<Profile {s} onsignout={() => { live?.close(); route(); }} />
            {:else if funApp(app)}
              {@const F = funApp(app)!.component}
              <F {s} />
            {/if}
          </div>
        </div>
      {:else}
        <div
          class="pager"
          role="presentation"
          class:drag={dragX !== 0}
          style:transform={`translateX(calc(${page === 'board' ? '100%' : '0%'} + ${dragX}px))`}
          onpointerdown={swDown}
          use:swipeTouch
          onclickcapture={(e) => { if (swiped) { e.stopPropagation(); e.preventDefault(); } }}
        >
        <div class="view board">
          <Leaderboard {s} />
        </div>
        <div class="view home" in:zoom={{ kind: 'home' }} out:zoom={{ kind: 'home' }}>
          <div class="wd bond">
            <span class="stamp">Approved*<small>*subject to audit</small></span>
            {#if s.players.find((p) => p.id === s?.me?.id)?.left}<p class="notice">{t('phone.left_notice')}</p>{/if}
            <span class="tag">{s.night.name}</span><br />
            <span class="line-st" class:down={!connected}>● {connected ? 'line secured' : 'line down'}</span>
            <div class="nw">
              <div class="big">{gold(s.me.netWorthH)}</div>
              <div class="m">net worth<br />· rank {s.me.rank ?? '—'}</div>
            </div>
          </div>
          <div class="feed"><i>&gt;</i> {latest}<span class="cur">_</span></div>
          <div class="grid">
            {#each gridApps as a (a.id)}{@render tile(a)}{/each}
          </div>
          <div class="brand"><b>{t('brand.company')}</b>{t('brand.tagline')}</div>
        </div>
        </div>
        <div class="dots">
          <button class="dot" class:on={page === 'board'} aria-label={t('phone.leaderboard')} onclick={() => (page = 'board')}></button>
          <button class="dot" class:on={page === 'home'} aria-label="Home" onclick={() => (page = 'home')}></button>
        </div>
        {#if page === 'home'}
          <div class="dock" in:dockfx out:dockfx>
            {#each dockApps as a (a.id)}{@render tile(a)}{/each}
          </div>
        {/if}
      {/if}
    </div>
  {/if}
</div>
