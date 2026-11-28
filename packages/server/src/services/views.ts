/**
 * Role-filtered views. This file is the boundary for hidden mechanics (spec §8):
 *  - Never sent to anyone: vote drift, price causes/fair/target, espionage nudges, hidden achievement gold.
 *  - GM only: GM price offsets, mood impact per stock, full gold breakdown, GM-only feed.
 *  - Player only (own): holdings, lots, cash.
 * Views are built field-by-field from DB/engine data; nothing is spread wholesale.
 */
import { playerBoardGames } from './boards';
import { capRemainingH, hoursPlayed, positionPrice, sellValueH, type GoldH } from '@gn/engine';
import { gmHintLog, playerHints } from './hints';
import { handicapGmView, playerGifts } from './handicap';
import { indexTerms } from './indexTerms';
import { gameViews, type GameView } from './games';
import { gmBets, playerBets } from './betting';
import { pendingRequests, type PendingRequest } from './join';
import { myTrades } from './trading';
import { listLibrary, type LibraryGame } from './library';
import type { Ctx } from '../context';
import { feedTail } from './feed';
import { latestMoodTerms, priceHistory } from './market';
import { voteGmView, voteView } from './votes';
import { moodGmView, sentNotifications } from './field';
import { gmChallenges, gmProposals, playerChallenges } from './espionage';
import { seatingView } from './seating';
import { boardSettings } from './boards';
import { chatUnread } from './chat';
import { musicForGm, musicForTv, getAudioSettings } from './music';
import { ambientOff, currentAmbient, listSounds } from './sounds';
import { minterLeaderboard } from './minter';
import { finale, type Finale } from './recap';
import { awardsGmView, awardsPlayerView } from './awards';
import { finaleCtl, finaleSegments } from './finaleControl';
import { promptsView } from './prompts';
import { loadResults, nightOverrides, pid, type NightState } from './state';

export interface PublicView {
  night: {
    id: number;
    name: string;
    date: string;
    status: string;
    tradingClosed: boolean;
    lengthMinutes: number;
    nightMs: number;
    currentQuarter: number | null;
    quarters: { n: number; startMin: number; endMin: number; windowEndMin: number }[];
    tickSeconds: number;
    /** Wall-clock epoch ms of the last market tick (the night's start before the first). Clients count down from it. */
    lastTickAt: number | null;
    serverTime: number;
    /** Optional pause countdown (wall-clock epoch ms). */
    pauseUntil: number | null;
    /** End of night: TV finale runs until this wall-clock time; phones unlock when done. */
    recapUntil: number | null;
    finaleCtl: { start: number; pausedEl: number | null } | null;
    finaleSegments: { at: number; label: string }[] | null;
    recapDone: boolean;
    /** Trade rules players need to see. */
    /** `investCapH` null = no investment cap (GM setting `market.unlimitedInvest`). */
    rules: { feeFrac: number; investCapH: GoldH | null; lockoutMinutes: number; minTradeH: GoldH; endSellProfitFeeFrac: number };
  };
  players: { id: number; displayName: string; ticker: string; color: string | null; avatarPath: string | null; left: boolean }[];
  standings: { playerId: number; netWorthH: GoldH; rank: number }[];
  market: { id: string; kind: string; ticker: string; playerId: number | null; price: number; history: number[]; halted?: boolean }[];
  games: GameView[];
  /** Market tick the price histories run up to (clients append later ticks from update tails). */
  marketTick: number;
  feed: ReturnType<typeof feedTail>;
  /** Poll status only (no tallies, no drift). */
  vote: { quarter: number; open: boolean; windowEndsNms: number | null } | null;
  /** NFT Minter leaderboard (fun only). */
  minter: { leaderboard: { playerId: number; minted: number }[] };
  /** Collapse → podium → recap (only once the night has ended). Public-safe. */
  finale: Finale | null;
}

export function publicView(ctx: Ctx, st: NightState): PublicView {
  const n = st.night;
  const hist = priceHistory(ctx, n.id);
  return {
    night: {
      id: n.id,
      name: n.name,
      date: n.date,
      status: n.status,
      tradingClosed: !!n.trading_closed,
      lengthMinutes: n.length_minutes,
      nightMs: st.nightMs,
      currentQuarter: n.current_quarter,
      quarters: st.quarters.map((q) => ({ n: q.n, startMin: q.startMin, endMin: q.endMin, windowEndMin: q.windowEndMin })),
      tickSeconds: st.settings.market.tickSeconds,
      lastTickAt: n.last_tick_at ?? n.started_at ?? null,
      serverTime: ctx.now(),
      pauseUntil: n.status === 'paused' ? n.pause_until : null,
      recapUntil: n.recap_until,
      recapDone: !!n.recap_done,
      finaleCtl: finaleCtl(ctx, n),
      finaleSegments: n.status === 'ended' ? finaleSegments(finale(ctx, n.id)) : null,
      rules: {
        feeFrac: st.settings.market.feeFrac,
        investCapH: st.settings.market.unlimitedInvest ? null : Math.round(st.settings.market.investCap * 100),
        lockoutMinutes: st.settings.market.lockoutMinutes,
        minTradeH: Math.round(st.settings.market.minTrade * 100),
        endSellProfitFeeFrac: st.settings.market.endSellProfitFeeFrac,
      },
    },
    players: st.players.map((p) => ({
      id: p.id,
      displayName: p.display_name,
      ticker: p.ticker,
      color: p.color,
      avatarPath: p.avatar_path,
      left: p.left_at != null,
    })),
    standings: st.standings.map((r) => ({ playerId: Number(r.playerId), netWorthH: r.netWorthH, rank: r.rank })),
    market: st.securities.map((s) => ({
      id: s.id,
      kind: s.kind,
      ticker: s.ticker,
      playerId: s.playerId == null ? null : Number(s.playerId),
      price: s.price,
      history: hist.get(s.id) ?? [s.price],
      ...(s.halted ? { halted: true } : {}),
    })),
    games: gameViews(ctx, n.id),
    marketTick: n.tick_count,
    feed: feedTail(ctx, n.id, false),
    vote: ((v) => (v ? { quarter: v.quarter, open: v.open, windowEndsNms: v.windowEndsNms } : null))(voteView(ctx, st, null)),
    minter: { leaderboard: minterLeaderboard(ctx, n.id) },
    finale: n.status === 'ended' ? finale(ctx, n.id) : null,
  };
}

/** TV-only extras (sent to the 'tv' room and GMs, never to players): seating map and ambient loop. */
export function tvView(ctx: Ctx, st: NightState) {
  return { seating: seatingView(ctx, st.night.id), ambient: currentAmbient(ctx, st.night.id), music: musicForTv(ctx, st) };
}

export interface PlayerView extends PublicView {
  me: {
    id: number;
    displayName: string;
    ticker: string;
    cashH: GoldH;
    netWorthH: GoldH;
    rank: number | null;
    rerollsLeft: number;
    /** null = no investment cap: only the player's cash limits a trade. */
    capRemainingH: GoldH | null;
    holdings: { securityId: string; short: boolean; sharesH: number; costBasisH: GoldH; valueH: GoldH; lots: { sharesH: number; unlockNms: number; entry?: number }[] }[];
    achievements: { type: string; createdAt: number }[];
    messages: { id: number; message: string; createdAt: number; read: boolean }[];
    /** Unread player-chat messages (phone badge). */
    chatUnread: number;
    trades: ReturnType<typeof myTrades>;
    vote: ReturnType<typeof voteView>;
    awards: ReturnType<typeof awardsPlayerView>;
    challenges: ReturnType<typeof playerChallenges>;
    /** Anonymous tips (hint rewards). */
    tips: ReturnType<typeof playerHints>;
    /** Anonymous gifts from "another associate". */
    gifts: ReturnType<typeof playerGifts>;
    /** Tip shop: buying (off by default) and re-roll trade-ins. */
    boardGames: ReturnType<typeof playerBoardGames>;
    /** Bets between players: open offers, live bets, results, the limit and any High Roller tickets. */
    bets: ReturnType<typeof playerBets>;
  };
}

export function playerView(ctx: Ctx, st: NightState, playerId: number, base?: PublicView): PlayerView | null {
  const p = st.players.find((x) => x.id === playerId);
  if (!p) return null;
  const id = pid(playerId);
  const row = st.ledger.get(id);
  const standing = st.standings.find((r) => r.playerId === id);
  const mine = st.lots.filter((l) => l.playerId === id);
  const bySec = new Map<string, typeof mine>();
  // Longs and shorts of the same stock are separate positions ("x" and "x:short").
  for (const l of mine) {
    const k = l.short ? `${l.securityId}:short` : l.securityId;
    (bySec.get(k) ?? bySec.set(k, []).get(k)!).push(l);
  }
  const price = new Map(st.securities.map((s) => [s.id, s.price]));
  const ach = ctx.db.prepare('SELECT type, created_at FROM achievement WHERE night_id = ? AND player_id = ? ORDER BY id').all(st.night.id, playerId) as {
    type: string;
    created_at: number;
  }[];
  return {
    ...(base ?? publicView(ctx, st)),
    me: {
      id: p.id,
      displayName: p.display_name,
      ticker: p.ticker,
      cashH: row?.cashH ?? 0,
      netWorthH: standing?.netWorthH ?? row?.cashH ?? 0,
      rank: standing?.rank ?? null,
      rerollsLeft: p.reroll_tokens_left,
      capRemainingH: st.settings.market.unlimitedInvest ? null : capRemainingH(st.lots, id, st.settings),
      holdings: [...bySec].map(([, ls]) => {
        const securityId = ls[0]!.securityId;
        const short = !!ls[0]!.short;
        const sharesH = ls.reduce((a, l) => a + l.sharesH, 0);
        const px = price.get(securityId) ?? 0;
        return {
          securityId,
          short,
          sharesH,
          costBasisH: ls.reduce((a, l) => a + l.costBasisH, 0),
          valueH: ls.reduce((a, l) => a + sellValueH(l.sharesH, positionPrice(px, l.short, l.entry), st.settings.market.feeFrac), 0),
          lots: ls.map((l) => ({ sharesH: l.sharesH, unlockNms: l.unlockAt, ...(l.short ? { entry: l.entry } : {}) })),
        };
      }),
      achievements: ach.map((a) => ({ type: a.type, createdAt: a.created_at })),
      messages: playerMessages(ctx, st.night.id, playerId),
      chatUnread: chatUnread(ctx, playerId),
      boardGames: playerBoardGames(ctx, st.night.id, playerId),
      trades: myTrades(ctx, p),
      vote: voteView(ctx, st, playerId),
      awards: awardsPlayerView(ctx, st, playerId),
      challenges: playerChallenges(ctx, playerId, st.night.id),
      tips: playerHints(ctx, st.night, playerId),
      gifts: playerGifts(ctx, st.night.id, playerId),
      bets: playerBets(ctx, st.night, playerId),
    },
  };
}

/** GM notifications addressed to this player: target 'all', 'player:<id>' or 'players:<id>,<id>'. */
export function playerMessages(ctx: Ctx, nightId: number, playerId: number) {
  const rows = ctx.db.prepare('SELECT id, target, message, read_by, created_at FROM notification WHERE night_id = ? ORDER BY id DESC LIMIT 100').all(nightId) as {
    id: number;
    target: string;
    message: string;
    read_by: string;
    created_at: number;
  }[];
  const mine = (t: string) => t === 'all' || t === `player:${playerId}` || (t.startsWith('players:') && t.slice(8).split(',').map(Number).includes(playerId));
  return rows
    .filter((r) => mine(r.target))
    .map((r) => ({ id: r.id, message: r.message, createdAt: r.created_at, read: (JSON.parse(r.read_by) as number[]).includes(playerId) }));
}

export interface GmView extends PublicView {
  gm: {
    ledger: {
      playerId: number;
      stakeH: GoldH;
      resultsH: GoldH;
      adjustmentsH: GoldH;
      bountiesH: GoldH;
      /** Visible achievement gold only; hidden (vote-based) gold is folded into totals, never itemized. */
      achievementsH: GoldH;
      tradeFlowH: GoldH;
      cashH: GoldH;
      netWorthH: GoldH;
    }[];
    stocks: { securityId: string; gmOffset: number; moodTerm: number }[];
    /** Hidden index growth (price units): growth from games, running games' start drops, net. GM only. */
    indexTerms: { growth: number; drop: number; extra: number };
    settings: { resolved: NightState['settings']; overrides: unknown };
    library: LibraryGame[];
    /** Hours played per player (tracked, never enforced). */
    hours: Record<number, number>;
    tickCount: number;
    feed: ReturnType<typeof feedTail>;
    requests: PendingRequest[];
    vote: ReturnType<typeof voteGmView>;
    awards: ReturnType<typeof awardsGmView>;
    mood: ReturnType<typeof moodGmView>;
    challenges: ReturnType<typeof gmChallenges>;
    /** Sub-GM challenge offers waiting for (or decided by) the Master. */
    proposals: ReturnType<typeof gmProposals>;
    notifications: ReturnType<typeof sentNotifications>;
    /** Re-roll tokens left per player. */
    rerolls: Record<number, number>;
    seating: ReturnType<typeof seatingView>;
    /** GM board settings: board key -> setting name -> value (defaults live in the client board modules). */
    boardSettings: Record<string, Record<string, number>>;
    sounds: ReturnType<typeof listSounds>;
    ambient: { current: ReturnType<typeof currentAmbient>; off: boolean };
    music: ReturnType<typeof musicForGm>;
    audio: ReturnType<typeof getAudioSettings>;
    prompts: ReturnType<typeof promptsView>;
    /** Tips granted tonight (who, which, why). */
    tips: ReturnType<typeof gmHintLog>;
    /** Handicap levels and the reasoning log. Master only in the UI. */
    handicap: ReturnType<typeof handicapGmView>;
    /** Every bet tonight (the GM can void any open or accepted one). */
    bets: ReturnType<typeof gmBets>;
  };
}

export function gmView(ctx: Ctx, st: NightState, base?: PublicView): GmView {
  const visibleAch = new Map(
    (ctx.db.prepare('SELECT player_id, SUM(gold_h) g FROM achievement WHERE night_id = ? AND gold_hidden = 0 GROUP BY player_id').all(st.night.id) as {
      player_id: number;
      g: number;
    }[]).map((r) => [pid(r.player_id), r.g]),
  );
  const nw = new Map(st.standings.map((r) => [r.playerId, r.netWorthH]));
  const mood = latestMoodTerms(ctx, st.night.id);
  return {
    ...(base ?? publicView(ctx, st)),
    gm: {
      ledger: [...st.ledger.values()].map((l) => ({
        playerId: Number(l.playerId),
        stakeH: l.stakeH,
        resultsH: l.resultsH,
        adjustmentsH: l.adjustmentsH,
        bountiesH: l.bountiesH,
        achievementsH: visibleAch.get(l.playerId) ?? 0,
        tradeFlowH: l.tradeFlowH,
        cashH: l.cashH,
        netWorthH: nw.get(l.playerId) ?? l.cashH,
      })),
      stocks: st.securities.filter((s) => s.kind === 'player').map((s) => ({ securityId: s.id, gmOffset: s.gmOffset, moodTerm: mood.get(s.id) ?? 0 })),
      indexTerms: indexTerms(ctx, st.night),
      settings: { resolved: st.settings, overrides: nightOverrides(st.night) },
      library: listLibrary(ctx),
      hours: Object.fromEntries([...hoursPlayed(loadResults(ctx, st.night.id))].map(([k, v]) => [Number(k), Math.round(v * 100) / 100])),
      tickCount: st.night.tick_count,
      feed: feedTail(ctx, st.night.id, true),
      requests: pendingRequests(ctx, st.night.id),
      vote: voteGmView(ctx, st),
      awards: awardsGmView(ctx, st),
      mood: moodGmView(ctx, st.night),
      challenges: gmChallenges(ctx, st.night.id),
      proposals: gmProposals(ctx, st.night.id),
      notifications: sentNotifications(ctx, st.night.id),
      rerolls: Object.fromEntries(st.players.map((p) => [p.id, p.reroll_tokens_left])),
      seating: seatingView(ctx, st.night.id),
      boardSettings: boardSettings(ctx),
      sounds: listSounds(ctx),
      ambient: { current: currentAmbient(ctx, st.night.id), off: ambientOff(ctx, st.night.id) },
      music: musicForGm(ctx, st),
      audio: getAudioSettings(ctx),
      prompts: promptsView(ctx, st.night),
      tips: gmHintLog(ctx, st.night.id),
      handicap: handicapGmView(ctx, st.night, st.players.filter((p) => p.left_at == null).map((p) => p.id)),
      bets: gmBets(ctx, st.night.id),
    },
  };
}

/**
 * What a sub-GM receives (Tate, Nov 27): the simplified console runs games, boards, mood ratings, challenges,
 * player chats and join approvals. Money detail, hidden market terms, mood effect sizes, handicaps, awards,
 * tips, Compliance notes, bets and setting overrides never leave the server for them.
 */
export function subGmView(v: GmView): GmView {
  const g = v.gm;
  return {
    ...v,
    gm: {
      ...g,
      ledger: [],
      stocks: [],
      indexTerms: { growth: 0, drop: 0, extra: 0 },
      settings: { resolved: g.settings.resolved, overrides: {} },
      mood: g.mood.map(({ playerId, mood, selfAssessment }) => ({ playerId, mood, selfAssessment })) as GmView['gm']['mood'],
      awards: null,
      notifications: [] as unknown as GmView['gm']['notifications'],
      tips: [] as unknown as GmView['gm']['tips'],
      handicap: null as unknown as GmView['gm']['handicap'],
      bets: [],
    },
  };
}

