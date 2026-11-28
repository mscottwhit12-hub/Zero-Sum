import { describe, expect, it } from 'vitest';
import { call, liveNight, loginAs, makeApp } from './helpers';

/** The simplified sub-GM console (Tate, Nov 27): what a sub-GM can do and what never reaches them. */
describe('sub-GM console', () => {
  it('gets a stripped GM view; master-only actions are refused; table jobs still work', async () => {
    const t = await makeApp();
    const { gm, devices } = await liveNight(t, 3);
    const [a, b] = devices as [{ id: number; token: string }, { id: number; token: string }];
    await call(t, gm, 'POST', '/api/gm/gms', { name: 'Jo', password: 'jo password', pin: '4321' });
    const sub = await loginAs(t, 'Jo', 'jo password');
    await call(t, gm, 'POST', '/api/mood', { playerId: a.id, mood: 1, selfAssessment: 5 });
    await call(t, gm, 'POST', '/api/night/adjustments', { playerId: a.id, gold: 2, reason: 'x' });

    const master = (await call(t, gm, 'GET', '/api/night')).json();
    const mine = (await call(t, sub, 'GET', '/api/night')).json();
    expect(master.gm.ledger.length).toBe(3);
    expect(mine.gm.ledger).toEqual([]);
    expect(mine.gm.stocks).toEqual([]);
    expect(mine.gm.awards).toBeNull();
    expect(mine.gm.handicap).toBeNull();
    expect(mine.gm.mood[0]).toEqual({ playerId: a.id, mood: 1, selfAssessment: 5 });
    const raw = JSON.stringify(mine.gm);
    for (const k of ['"bias"', '"jitter"', '"gmOffset"', '"moodTerm"', '"netWorthH":', '"overrides":{"']) expect(raw).not.toContain(k);
    expect(mine.gm.challenges).toEqual([]); // still there (empty), with claims when any
    expect(mine.gm.requests).toEqual([]);

    // Master-only now
    for (const [url, body] of [
      ['/api/tips', { playerId: a.id, tier: 'common' }],
      ['/api/notifications', { playerId: a.id, text: 'hi' }],
      ['/api/awards/pick', { awardId: 'jd-guy', playerId: a.id }],
      ['/api/night/adjustments', { playerId: a.id, gold: 1, reason: 'x' }],
    ] as const)
      expect((await call(t, sub, 'POST', url, body)).statusCode, url).toBe(403);
    expect((await call(t, sub, 'PATCH', '/api/securities/p%3A' + a.id + '/offset', { offset: 0.1 })).statusCode).toBe(403);

    // Still allowed: mood, challenges, reading chats
    expect((await call(t, sub, 'POST', '/api/mood', { playerId: b.id, mood: 3, selfAssessment: 3 })).statusCode).toBe(200);
    expect((await call(t, sub, 'POST', '/api/challenges', { playerId: b.id, text: 'Hum.', reward: { type: 'gold', gold: 1 } })).statusCode).toBe(200);
    expect((await call(t, sub, 'GET', '/api/gm/chats')).statusCode).toBeLessThan(500);
  });
});
