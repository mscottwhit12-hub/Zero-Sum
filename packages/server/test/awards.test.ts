import { describe, expect, it } from 'vitest';
import { computeNightState, currentNight } from '../src/services/state';
import { gmView, playerView, publicView } from '../src/services/views';
import { finale } from '../src/services/recap';
import { tickOnce } from '../src/tickLoop';
import { call, liveNight, makeApp, type TestApp } from './helpers';

const MIN = 60_000;
type Dev = { id: number; token: string };
const dev = (t: TestApp, token: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  t.app.inject({ method, url, payload: payload as object | undefined, headers: { 'x-device-token': token } });
function views(t: TestApp, playerId: number) {
  const st = computeNightState(t.ctx, currentNight(t.ctx)!.id)!;
  return { st, pub: publicView(t.ctx, st), me: playerView(t.ctx, st, playerId)!, gm: gmView(t.ctx, st) };
}
/** 300-min night: Q4 = 210–270 min. Walk the clock a minute at a time so every tick step runs. */
function walk(t: TestApp, minutes: number) {
  for (let i = 0; i < minutes; i++) {
    t.clock.advance(MIN);
    tickOnce(t.ctx);
  }
}
const vote = (t: TestApp, d: Dev, awardId: string, target: Dev) => dev(t, d.token, 'POST', '/api/me/awards/vote', { awardId, targetId: target.id });
const VOTED = ['kool-aid', 'sotu-clap', 'grifter', 'flock-off'];

describe('end-of-night awards', () => {
  it('Q4 vote: opens at Q4 start, no self-votes, closes when everyone voted; ties go to the GM; finale + statement show winners', async () => {
    const t = await makeApp();
    const { gm, devices } = await liveNight(t, 3);
    const [a, b, c] = devices as [Dev, Dev, Dev];
    walk(t, 200);
    expect(views(t, a.id).me.me.awards).toBeNull();
    expect((await vote(t, a, 'kool-aid', b)).statusCode).toBe(409); // not open yet
    walk(t, 11); // 211 min: Q4
    expect(views(t, a.id).me.me.awards).toMatchObject({ open: true, questions: VOTED.map((awardId) => ({ awardId, myTarget: null })) });
    expect((await vote(t, a, 'kool-aid', a)).statusCode).toBe(400); // self
    expect((await vote(t, a, 'gold-1', b)).statusCode).toBe(400); // not a voted award
    // Kool-Aid: b wins 2–1. Clap: tie b/c (1–1, a abstains on it until later). Grifter: c. Flock Off: nobody votes for… everyone votes.
    await vote(t, a, 'kool-aid', b);
    await vote(t, c, 'kool-aid', b);
    await vote(t, b, 'kool-aid', c);
    await vote(t, b, 'sotu-clap', c);
    await vote(t, c, 'sotu-clap', b);
    for (const d of [a, b]) await vote(t, d, 'grifter', c);
    await vote(t, c, 'grifter', a);
    for (const [d, x] of [[a, c], [b, a], [c, a]] as [Dev, Dev][]) await vote(t, d, 'flock-off', x);
    expect(views(t, a.id).gm.gm.awards).toMatchObject({ open: true, voters: 3, eligible: 3 });
    // GM can't break a tie while the vote is open
    expect((await call(t, gm, 'POST', '/api/awards/pick', { awardId: 'sotu-clap', playerId: b.id })).statusCode).toBe(409);
    await vote(t, a, 'sotu-clap', b); // last vote → closes at once; Clap now b 2–1
    let g = views(t, a.id).gm.gm.awards!;
    expect(g.open).toBe(false);
    const r = (id: string) => g.results.find((x) => x.awardId === id)!;
    expect(r('kool-aid')).toMatchObject({ winner: b.id, votes: 2, needsGm: null });
    expect(r('sotu-clap')).toMatchObject({ winner: b.id, votes: 2 });
    expect(r('flock-off')).toMatchObject({ winner: a.id, votes: 2 });
    expect((await vote(t, a, 'grifter', b)).statusCode).toBe(409); // closed
    // who voted for whom never reaches anyone
    expect(JSON.stringify(views(t, a.id).gm.gm.awards)).not.toMatch(/voterId|voter_id/);
    // GM awards: Jensen Huang suggestion = biggest gain since Q4 opened
    await call(t, gm, 'POST', '/api/night/adjustments', { playerId: c.id, gold: 7, reason: 'late surge' });
    g = views(t, a.id).gm.gm.awards!;
    expect(r('jensen-huang')).toBeDefined();
    expect(g.results.find((x) => x.awardId === 'jensen-huang')).toMatchObject({ winner: c.id, picked: false, suggestion: { playerId: c.id } });
    expect(g.results.find((x) => x.awardId === 'altman-husband')).toMatchObject({ winner: null, needsGm: 'pick' });
    expect((await call(t, gm, 'POST', '/api/awards/pick', { awardId: 'altman-husband', playerId: a.id })).statusCode).toBe(200);
    expect((await call(t, gm, 'POST', '/api/awards/pick', { awardId: 'kool-aid', playerId: c.id })).statusCode).toBe(409); // vote decided it
    expect((await call(t, gm, 'POST', '/api/awards/pick', { awardId: 'board-game-lying', playerId: null })).statusCode).toBe(200); // not given
    // End → finale slides for every award with a winner; the statement lists what each player won
    await call(t, gm, 'POST', '/api/night/end');
    const f = finale(t.ctx, currentNight(t.ctx)!.id);
    const slides = f.slides.filter((s) => s.id === 'award') as { awardId: string; playerId: number; votes: number | null }[];
    expect(slides.map((s) => s.awardId)).toEqual(['kool-aid', 'sotu-clap', 'grifter', 'flock-off', 'altman-husband', 'jensen-huang']);
    expect(slides.find((s) => s.awardId === 'grifter')).toMatchObject({ playerId: c.id, votes: 2 });
    expect(slides.find((s) => s.awardId === 'altman-husband')).toMatchObject({ playerId: a.id, votes: null });
    t.clock.advance(10 * MIN);
    tickOnce(t.ctx);
    const st = (await dev(t, b.token, 'GET', '/api/me/statement')).json();
    expect(st.awards).toEqual(expect.arrayContaining(['kool-aid', 'sotu-clap']));
  });

  it('ties and empty votes wait for the GM; the vote closes at its time limit', async () => {
    const t = await makeApp();
    const { gm, devices } = await liveNight(t, 4);
    const [a, b, c, d] = devices as [Dev, Dev, Dev, Dev];
    walk(t, 211);
    await vote(t, a, 'kool-aid', b);
    await vote(t, b, 'kool-aid', c); // tie b/c
    walk(t, 2); // opened at 210 min; 213 now
    expect(views(t, a.id).gm.gm.awards!.open).toBe(true);
    walk(t, 3); // 216: past 5 min
    const g = views(t, a.id).gm.gm.awards!;
    expect(g.open).toBe(false);
    const kool = g.results.find((x) => x.awardId === 'kool-aid')!;
    expect(kool).toMatchObject({ winner: null, needsGm: 'tie', tied: [b.id, c.id] });
    expect(g.results.find((x) => x.awardId === 'grifter')).toMatchObject({ winner: null, needsGm: 'none' });
    expect((await call(t, gm, 'POST', '/api/awards/pick', { awardId: 'kool-aid', playerId: d.id })).statusCode).toBe(400); // not tied
    expect((await call(t, gm, 'POST', '/api/awards/pick', { awardId: 'kool-aid', playerId: c.id })).statusCode).toBe(200);
    expect((await call(t, gm, 'POST', '/api/awards/pick', { awardId: 'grifter', playerId: d.id })).statusCode).toBe(200);
    const g2 = views(t, a.id).gm.gm.awards!;
    expect(g2.results.find((x) => x.awardId === 'kool-aid')).toMatchObject({ winner: c.id, votes: 1, needsGm: null });
    expect(g2.results.find((x) => x.awardId === 'grifter')).toMatchObject({ winner: d.id, needsGm: null });
  });

  it('JD\'s #1 Guy suggests a player named Seth', async () => {
    const t = await makeApp();
    const { gm } = await liveNight(t, 2, { start: false });
    const { createPlayer } = await import('../src/services/players');
    const seth = createPlayer(t.ctx, { displayName: 'Seth R', ticker: 'SETH' }).player;
    void gm;
    const g = views(t, seth.id).gm.gm.awards!;
    expect(g.results.find((x) => x.awardId === 'jd-guy')).toMatchObject({ winner: seth.id, suggestion: { playerId: seth.id } });
  });
});
