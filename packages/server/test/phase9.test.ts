import { describe, expect, it } from 'vitest';
import { computeNightState, currentNight } from '../src/services/state';
import { gmView, playerView, publicView } from '../src/services/views';
import { tickOnce } from '../src/tickLoop';
import { call, FORBIDDEN_KEYS, GM_ONLY_KEYS, liveNight, loginAs, makeApp, type TestApp } from './helpers';

const dev = (t: TestApp, token: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  t.app.inject({ method, url, payload: payload as object | undefined, headers: { 'x-device-token': token } });
const tips = (t: TestApp, playerId: number) => t.ctx.db.prepare('SELECT hint_id, tier, source FROM hint_grant WHERE player_id = ? ORDER BY id').all(playerId) as { hint_id: string; tier: string; source: string }[];
const state = (t: TestApp) => computeNightState(t.ctx, currentNight(t.ctx)!.id)!;

async function playGame(t: TestApp, gm: string, ids: number[], hours: number, places: number[]) {
  const g = (await call(t, gm, 'POST', '/api/games', { name: `G${Math.random()}`, participants: ids, leadMode: 'manual' })).json().game;
  await call(t, gm, 'POST', `/api/games/${g.id}/start`);
  const r = await call(t, gm, 'POST', `/api/games/${g.id}/result`, { actualHours: hours, participants: ids.map((id, i) => ({ playerId: id, placement: places[i] })) });
  if (r.statusCode !== 200) throw new Error(r.body);
  return g.id as number;
}

describe('payout curve (linear default)', () => {
  it('6 players: 1 / .5 / .4 / .3 / .2 / .1', async () => {
    const t = await makeApp();
    const { gm, devices } = await liveNight(t, 6);
    const ids = devices.map((d) => d.id);
    await playGame(t, gm, ids, 1, [1, 2, 3, 4, 5, 6]);
    const res = state(t).ledger;
    expect(ids.map((id) => res.get(String(id))!.resultsH)).toEqual([1800, 900, 720, 540, 360, 180]);
  });
});

describe('tips (GM-written, Nov 28)', () => {
  it('nothing automatic: game wins, last places, quarter streaks and Minter milestones send no tip', async () => {
    const t = await makeApp();
    const { devices, gm } = await liveNight(t, 4);
    const ids = devices.map((d) => d.id);
    await playGame(t, gm, ids, 1.6, [1, 2, 3, 4]);
    await playGame(t, gm, ids, 4.5, [1, 2, 3, 4]);
    t.ctx.db.prepare('INSERT INTO minter_state (player_id, night_id, minted, currency, tiers, updated_at) VALUES (?,?,?,?,?,?)').run(ids[1], currentNight(t.ctx)!.id, 5000, 5000, '{}', t.clock.t);
    expect((await dev(t, devices[1]!.token, 'POST', '/api/minter/sync', { taps: 0, buys: ['rack'] })).json().rejected).toEqual([]);
    expect(t.ctx.db.prepare('SELECT COUNT(*) c FROM hint_grant').get()).toEqual({ c: 0 });
    // The tip shop is gone.
    expect((await dev(t, devices[0]!.token, 'POST', '/api/me/tips/buy', { tier: 'common' })).statusCode).toBe(404);
    expect((await dev(t, devices[0]!.token, 'POST', '/api/me/tips/trade-reroll')).statusCode).toBe(404);
    expect(playerView(t.ctx, state(t), ids[0]!)!.me).not.toHaveProperty('tipShop');
  });

  it('any GM writes a tip; it reaches only its player; empty tips are refused; reading clears the badge', async () => {
    const t = await makeApp();
    const { gm, devices } = await liveNight(t, 2);
    expect((await call(t, gm, 'POST', '/api/tips', { playerId: devices[0]!.id, text: '  COIN leaks. Do not marry it.  ' })).statusCode).toBe(200);
    expect((await call(t, gm, 'POST', '/api/tips', { playerId: devices[0]!.id, text: '   ' })).json().error).toBe('empty_tip');
    await call(t, gm, 'POST', '/api/gm/gms', { name: 'Helper', password: 'helper pass', pin: '5555' });
    const sub = await loginAs(t, 'Helper', 'helper pass');
    expect((await call(t, sub, 'POST', '/api/tips', { playerId: devices[0]!.id, text: 'Watch the index when a game starts.' })).statusCode).toBe(200);
    const st = state(t);
    const mine = playerView(t.ctx, st, devices[0]!.id)!;
    expect(mine.me.tips.map((x) => x.text)).toEqual(['Watch the index when a game starts.', 'COIN leaks. Do not marry it.']);
    expect(playerView(t.ctx, st, devices[1]!.id)!.me.tips).toHaveLength(0);
    expect(JSON.stringify(publicView(t.ctx, st))).not.toContain('COIN leaks');
    expect(gmView(t.ctx, st).gm.tips.map((x) => x.text)).toContain('COIN leaks. Do not marry it.');
    const long = 'x'.repeat(900);
    await call(t, gm, 'POST', '/api/tips', { playerId: devices[1]!.id, text: long });
    expect(playerView(t.ctx, state(t), devices[1]!.id)!.me.tips[0]!.text).toHaveLength(500);
    const id = mine.me.tips[0]!.id;
    expect((await dev(t, devices[0]!.token, 'POST', `/api/me/tips/${id}/read`)).statusCode).toBe(200);
    expect((await dev(t, devices[1]!.token, 'POST', `/api/me/tips/${id}/read`)).statusCode).toBe(404);
  });

  it('a challenge tip is written when sent, hidden from the player until it succeeds, then delivered once', async () => {
    const t = await makeApp();
    const { gm, devices } = await liveNight(t, 2);
    const a = devices[0]!;
    expect((await call(t, gm, 'POST', '/api/challenges', { playerId: a.id, text: 'Do it', reward: { type: 'hint' } })).json().error).toBe('empty_tip');
    expect((await call(t, gm, 'POST', '/api/challenges', { playerId: a.id, text: 'Do it', reward: { type: 'dead_clue' } })).json().error).toBe('bad_reward');
    const cid = (await call(t, gm, 'POST', '/api/challenges', { playerId: a.id, text: 'Do it', reward: { type: 'hint', text: 'SHDW likes a success.' } })).json().id;
    const before = JSON.stringify(playerView(t.ctx, state(t), a.id));
    expect(before).not.toContain('SHDW likes');
    await dev(t, a.token, 'POST', `/api/me/challenges/${cid}/respond`, { accept: true });
    await call(t, gm, 'POST', `/api/challenges/${cid}/resolve`, { success: true });
    const pv = playerView(t.ctx, state(t), a.id)!;
    expect(pv.me.tips.map((x) => x.text)).toEqual(['SHDW likes a success.']);
    expect(pv.me.challenges.find((c) => c.id === cid)!.reward).toMatchObject({ type: 'hint', text: 'SHDW likes a success.' });
    expect(tips(t, a.id)).toMatchObject([{ source: 'memo' }]);
  });
});

describe('sub-GM challenges (Nov 28)', () => {
  it('go straight out like the Master\'s: the player, the feed and the TV get them at once; reassignments too', async () => {
    const t = await makeApp();
    const { gm, devices } = await liveNight(t, 3);
    const [a, b2] = devices;
    await call(t, gm, 'POST', '/api/gm/gms', { name: 'Helper', password: 'helper pass', pin: '5555' });
    const sub = await loginAs(t, 'Helper', 'helper pass');
    const r = (await call(t, sub, 'POST', '/api/challenges', { playerId: a!.id, text: 'Say synergy', reward: { type: 'hint', text: 'DEAD remembers.' } })).json();
    expect(r).not.toHaveProperty('pending');
    expect(playerView(t.ctx, state(t), a!.id)!.me.challenges.map((c) => c.id)).toEqual([r.id]);
    expect(t.ctx.db.prepare("SELECT COUNT(*) c FROM feed_event WHERE type = 'espionage'").get()).toEqual({ c: 1 });
    expect(t.ctx.db.prepare('SELECT gm_id FROM challenge WHERE id = ?').get(r.id)).toEqual({ gm_id: (t.ctx.db.prepare("SELECT id FROM game_master WHERE name = 'Helper'").get() as { id: number }).id });
    expect(gmView(t.ctx, state(t)).gm.proposals).toEqual([]);
    // A sub-GM reassigning a rejected challenge sends it straight on too.
    await dev(t, a!.token, 'POST', `/api/me/challenges/${r.id}/respond`, { accept: false });
    const re = (await call(t, sub, 'POST', `/api/challenges/${r.id}/reassign`, { playerId: b2!.id })).json();
    expect(re).not.toHaveProperty('pending');
    expect(t.ctx.db.prepare('SELECT status FROM challenge WHERE id = ?').get(r.id)).toEqual({ status: 'reassigned' });
    expect(playerView(t.ctx, state(t), b2!.id)!.me.challenges).toHaveLength(1);
  });

  it('an offer stored before the change (still pending after an update) can still be sent or declined by the Master', async () => {
    const t = await makeApp();
    const { gm, devices } = await liveNight(t, 2);
    const [a, b2] = devices;
    await call(t, gm, 'POST', '/api/gm/gms', { name: 'Helper', password: 'helper pass', pin: '5555' });
    const sub = await loginAs(t, 'Helper', 'helper pass');
    const n = currentNight(t.ctx)!;
    const helper = (t.ctx.db.prepare("SELECT id FROM game_master WHERE name = 'Helper'").get() as { id: number }).id;
    const ins = t.ctx.db.prepare('INSERT INTO challenge_proposal (night_id, player_id, gm_id, text, reward, reassign_from, created_at) VALUES (?,?,?,?,?,?,?)');
    const p1 = Number(ins.run(n.id, a!.id, helper, 'Old offer', JSON.stringify({ type: 'reroll' }), null, t.ctx.now()).lastInsertRowid);
    const p2 = Number(ins.run(n.id, b2!.id, helper, 'Old offer 2', JSON.stringify({ type: 'reroll' }), null, t.ctx.now()).lastInsertRowid);
    expect(gmView(t.ctx, state(t)).gm.proposals.filter((p) => p.status === 'pending')).toHaveLength(2);
    expect((await call(t, sub, 'POST', `/api/challenges/proposals/${p1}/decide`, { approve: true })).statusCode).toBe(403);
    expect((await call(t, gm, 'POST', `/api/challenges/proposals/${p1}/decide`, { approve: true })).json()).toMatchObject({ status: 'approved' });
    expect(playerView(t.ctx, state(t), a!.id)!.me.challenges.map((c) => c.text)).toEqual(['Old offer']);
    expect((await call(t, gm, 'POST', `/api/challenges/proposals/${p2}/decide`, { approve: false })).json()).toMatchObject({ status: 'declined' });
    expect(playerView(t.ctx, state(t), b2!.id)!.me.challenges).toHaveLength(0);
  });
});

describe('handicaps', () => {
  it('off by default: no checks; Master sets a manual level → hourly gift (no tips); players never see the word', async () => {
    const t = await makeApp();
    const { gm, devices } = await liveNight(t, 4);
    const ids = devices.map((d) => d.id);
    t.clock.advance(61 * 60_000);
    tickOnce(t.ctx);
    expect(t.ctx.db.prepare('SELECT COUNT(*) c FROM handicap_eval').get()).toEqual({ c: 0 });
    await call(t, gm, 'POST', '/api/gm/gms', { name: 'Helper', password: 'helper pass', pin: '5555' });
    const sub = await loginAs(t, 'Helper', 'helper pass');
    expect((await call(t, sub, 'PATCH', `/api/handicap/${ids[3]}`, { offset: 4 })).statusCode).toBe(403);
    expect((await call(t, gm, 'PATCH', `/api/handicap/${ids[3]}`, { offset: 9 })).json().error).toBe('bad_offset');
    expect((await call(t, gm, 'PATCH', `/api/handicap/${ids[3]}`, { offset: 4 })).json()).toMatchObject({ effective: 5 });
    t.clock.advance(61 * 60_000);
    tickOnce(t.ctx);
    const ev = t.ctx.db.prepare("SELECT player_id, effective, gift_h, credit_h FROM handicap_eval WHERE trigger = 'interval'").all() as { player_id: number; effective: number; gift_h: number; credit_h: number }[];
    expect(ev).toHaveLength(4);
    const d = ev.find((e) => e.player_id === ids[3])!;
    expect(d.effective).toBe(5);
    expect(d.gift_h).toBeGreaterThan(0);
    expect(d.credit_h).toBe(0);
    expect(t.ctx.db.prepare('SELECT COUNT(*) c FROM hint_grant').get()).toEqual({ c: 0 });
    const st = state(t);
    const pv = playerView(t.ctx, st, ids[3]!)!;
    expect(pv.me.gifts).toHaveLength(1);
    const json = JSON.stringify(pv).toLowerCase();
    expect(json).not.toContain('handicap');
    for (const k of [...FORBIDDEN_KEYS, ...GM_ONLY_KEYS]) expect(JSON.stringify(pv)).not.toContain(k);
    expect(gmView(t.ctx, st).gm.handicap.players.find((p) => p.playerId === ids[3])).toMatchObject({ offset: 4, effective: 5 });
    // A second tick in the same hour doesn't pay again.
    tickOnce(t.ctx);
    expect(t.ctx.db.prepare("SELECT COUNT(*) c FROM handicap_eval WHERE trigger = 'interval'").get()).toEqual({ c: 4 });
  });

  it('auto: top half stay at 1, the struggling bottom get 2–5; gold gifts count toward rank', async () => {
    const t = await makeApp();
    const { gm, devices } = await liveNight(t, 4);
    const ids = devices.map((d) => d.id);
    await call(t, gm, 'PATCH', '/api/night/settings', { handicap: { autoEnabled: true } });
    await playGame(t, gm, ids, 1, [1, 2, 3, 4]);
    await playGame(t, gm, ids, 1, [1, 2, 3, 4]);
    t.clock.advance(61 * 60_000);
    tickOnce(t.ctx);
    const lv = new Map((t.ctx.db.prepare("SELECT player_id, auto_level FROM handicap_eval WHERE trigger = 'interval'").all() as { player_id: number; auto_level: number }[]).map((r) => [r.player_id, r.auto_level]));
    expect(lv.get(ids[0]!)).toBe(1);
    expect(lv.get(ids[1]!)).toBe(1);
    expect(lv.get(ids[3]!)).toBe(5);
    expect(lv.get(ids[2]!)).toBeGreaterThanOrEqual(2);
    const gifts = t.ctx.db.prepare("SELECT SUM(gold_h) s FROM adjustment WHERE kind = 'gift' AND player_id = ?").get(ids[3]) as { s: number };
    expect(gifts.s).toBeGreaterThan(0);
    const l = state(t).ledger.get(String(ids[3]))!;
    expect(l.adjustmentsH).toBe(gifts.s); // folded into earned gold (rank)
  });
});

describe('index growth and crypto trend are hidden', () => {
  it('GM sees index terms; players and TV never do', async () => {
    const t = await makeApp();
    const { gm, devices } = await liveNight(t, 4);
    const g = (await call(t, gm, 'POST', '/api/games', { name: 'Big', participants: devices.map((d) => d.id), leadMode: 'manual', plannedDurationHours: 2 })).json().game;
    await call(t, gm, 'POST', `/api/games/${g.id}/start`);
    t.clock.advance(30_000);
    tickOnce(t.ctx);
    const st = state(t);
    const terms = gmView(t.ctx, st).gm.indexTerms;
    expect(terms.drop).toBeGreaterThan(0);
    expect(terms.extra).toBeLessThan(0);
    expect(JSON.stringify(publicView(t.ctx, st))).not.toContain('indexTerms');
    expect(JSON.stringify(playerView(t.ctx, st, devices[0]!.id))).not.toContain('noise');
  });
});
