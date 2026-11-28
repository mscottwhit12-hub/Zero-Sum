/**
 * Visual sweep: a busy night (games, challenges, a sub-GM offer, long tips, chats, bets), then every GM screen
 * (Master laptop layout at 768 / 1280 and phone layout at 360 / 430, sub-GM at 360 / 390 / 1280), every phone app (360 / 430) and the TV (1280 / 1920):
 * no sideways scroll, nothing past the right edge, no clipped button or label text, the floor-plan audit, no console
 * errors. Screenshots of everything in e2e/.out/out/sweep/shots for a human look.
 *   NODE_PATH=$(npm root -g) node e2e/sweep/run.mjs     (or: npm run check -- --e2e sweep)
 */
import { layoutProblems } from '../lib/audit.mjs';
import { testNight } from '../lib/night.mjs';
import { api, gmLogin, gmRoute, home } from '../rounds/lib.mjs';

const T = await testNight('sweep', {
  players: 6,
  phones: true,
  tables: [{ name: 'Main table', seats: 6, seat: [0, 1, 2, 3], x: 0.25, y: 0.35, rotation: 15, props: [{ kind: 'catan', x: 0.5, y: 0.5, w: 0.3 }] }, { name: 'Side', seats: 4, seat: [4, 5], x: 0.7, y: 0.25 }],
  game: { game: 'Catan', table: 0, players: [0, 1, 2, 3] },
});
const { R, s, b, call, sleep } = T;
const P = T.players;
const dev = (p, path, data) => api(T.gm.req, s.base, 'POST', path, data, { 'x-device-token': p.token });

/** Generic layout problems on any screen. */
const generic = (page) =>
  page.evaluate(() => {
    const out = [];
    const W = innerWidth;
    if (document.documentElement.scrollWidth > W + 1) out.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${W})`);
    const scrollsX = (el) => {
      for (let e = el.parentElement; e; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (/(auto|scroll|hidden|clip)/.test(cs.overflowX) && e !== document.body && e !== document.documentElement) return true;
      }
      return false;
    };
    for (const el of document.querySelectorAll('button, a, label, h1, h2, h3, strong, b, .badge, th, td, input, select')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      if (r.right > W + 1 && !scrollsX(el)) out.push(`past the right edge: <${el.tagName.toLowerCase()}> "${(el.textContent ?? '').trim().slice(0, 30)}" (${Math.round(r.right)} > ${W})`);
      const clipsText = el.scrollWidth > el.clientWidth + 2 && cs.overflowX !== 'visible' && cs.textOverflow !== 'ellipsis' && !['INPUT', 'SELECT'].includes(el.tagName);
      if (clipsText && (el.textContent ?? '').trim()) out.push(`text cut off: <${el.tagName.toLowerCase()}> "${(el.textContent ?? '').trim().slice(0, 30)}"`);
    }
    // nav labels may not end in "…" (the bottom bars are sized so every label fits whole at 360px)
    for (const el of document.querySelectorAll('.bottom button, .dock button, button.app'))
      if (el.scrollWidth > el.clientWidth + 1 && el.getBoundingClientRect().width) out.push(`nav label cut off: "${(el.textContent ?? '').trim().slice(0, 20)}"`);
    return [...new Set(out)].slice(0, 12);
  });

/** Accepted by design (reachable with a sideways swipe of the table): [screen label, problem]. */
const ACCEPTED = [[/^master phone market /, /^control off screen: (Set)?$/]]; // GM price offset input + Set, phone only
async function audit(page, label) {
  await sleep(500);
  const g = await generic(page);
  const fp = await layoutProblems(page).catch(() => []);
  const all = [...new Set([...g, ...fp])].filter((x) => !ACCEPTED.some(([l, p]) => l.test(label) && p.test(x)));
  R.check(all.length === 0, 'layout', label, all.join(' | '));
  await T.shot(page, label.replace(/[^a-z0-9]+/gi, '-').toLowerCase());
}

try {
  // ── a busy night ──────────────────────────────────────────────────
  await call('POST', '/api/gm/gms', { name: 'Jo', password: 'jo password 1', pin: '4321' });
  const longTip = 'COIN leaks over time. Do not marry it. ' + 'This is a deliberately long tip to test wrapping on every screen. '.repeat(6);
  await call('POST', '/api/tips', { playerId: P[0].id, text: longTip });
  await call('POST', '/api/tips', { playerId: P[1].id, text: 'Short tip.' });
  const c1 = (await call('POST', '/api/challenges', { playerId: P[0].id, text: 'Get Ben to say "synergy" before the next result, without anyone noticing what you are up to.', reward: { type: 'hint', text: longTip } })).body.id;
  await dev(P[0], `/api/me/challenges/${c1}/respond`, { accept: true });
  await dev(P[0], `/api/me/challenges/${c1}/claim`, { note: 'He said it twice at the Catan table, ask Cat' });
  const c2 = (await call('POST', '/api/challenges', { playerId: P[1].id, text: 'Win a hand of Uno without speaking.', reward: { type: 'gold', gold: 3 } })).body.id;
  await dev(P[1], `/api/me/challenges/${c2}/respond`, { accept: true });
  await call('POST', `/api/challenges/${c2}/resolve`, { success: true });
  for (const p of P) await dev(p, '/api/trade/buy', { securityId: 'index', gold: 2 });
  await call('POST', '/api/mood', { playerId: P[2].id, mood: 2, selfAssessment: 4 });
  const chat = (await dev(P[0], '/api/me/chats', { members: [P[1].id, P[2].id], name: 'The cartel' })).body.chat;
  for (const t of ['Sell COIN before the poll', 'x'.repeat(300), 'ok 👍']) await dev(P[0], `/api/me/chats/${chat.id}/messages`, { text: t });
  const g = T.game;
  await dev(P[4], '/api/me/bets', { gameId: g.id, kind: 'win', subjectId: P[0].id, oddsA: 3, oddsB: 1, stake: 1 });
  await call('POST', `/api/games/${g.id}/scores`, { scores: P.slice(0, 4).map((p, i) => ({ playerId: p.id, score: i + 3 })) });
  const sub = await gmLogin(b, s, R, 'phone', 'sweep-sub', { name: 'Jo', password: 'jo password 1' });
  await api(sub.req, s.base, 'POST', '/api/challenges', { playerId: P[3].id, text: 'Hum the anthem during a dice roll.', reward: { type: 'reroll' } });
  await sleep(1500);

  // ── Master GM: every screen, laptop layout at 768 / 1280, phone layout at 360 / 430 ──
  const ROUTES = ['dashboard', `board-${g.id}`, 'games', 'mood', 'espionage', 'awards', 'notify', 'chats', 'players', 'bets', 'market', 'handicaps', 'seating', 'sounds', 'rules', 'qr', 'archive', 'library', 'settings', 'devices', 'audit'];
  const mp = await gmLogin(b, s, R, 'phone', 'sweep-master-phone');
  for (const [pg, kind, w, h] of [[T.gm.page, 'laptop', 768, 1024], [T.gm.page, 'laptop', 1280, 800], [mp.page, 'phone', 360, 760], [mp.page, 'phone', 430, 900]]) {
    await pg.setViewportSize({ width: w, height: h });
    await pg.reload();
    await sleep(1000);
    for (const r of ROUTES) {
      await gmRoute(pg, r);
      await audit(pg, `master ${kind} ${r} ${w}`);
    }
  }
  // ── sub-GM: its screens at 390 and 1280 ───────────────────────────
  for (const [w, h] of [[360, 760], [390, 844], [1280, 800]]) {
    await sub.page.setViewportSize({ width: w, height: h });
    await sub.page.reload();
    await sleep(1000);
    for (const r of ['dashboard', `board-${g.id}`, 'games', 'mood', 'espionage', 'chats', 'players']) {
      await gmRoute(sub.page, r);
      await audit(sub.page, `sub ${r} ${w}`);
    }
  }
  // ── phones: every app at 360 and 430 ──────────────────────────────
  const ph = P[0].page;
  for (const w of [360, 430]) {
    await ph.setViewportSize({ width: w, height: 800 });
    await ph.reload();
    await sleep(1500);
    await audit(ph, `phone home ${w}`);
    const labels = (await ph.locator('button.app').allTextContents()).map((x) => x.replace(/^\s*\d+|\d+\s*$/g, '').trim()).filter(Boolean);
    for (const label of labels) {
      await home(ph);
      await ph.locator('button.app', { hasText: label }).first().click({ timeout: 5000 }).catch(() => {});
      await sleep(700);
      if (label === 'Messages') {
        await ph.getByRole('tab', { name: /Inbox/ }).click().catch(() => {});
        await audit(ph, `phone Messages-inbox ${w}`);
        await ph.getByRole('tab', { name: /Chats/ }).click().catch(() => {});
        await sleep(300);
        await ph.locator('text=The cartel').first().click().catch(() => {});
        await sleep(500);
      }
      await audit(ph, `phone ${label} ${w}`);
    }
    await home(ph);
  }
  // ── TV ────────────────────────────────────────────────────────────
  for (const [w, h] of [[1280, 720], [1920, 1080]]) {
    const tv = await T.tv(w, h);
    await sleep(3000);
    await audit(tv, `tv ${w}`);
    await tv.close();
  }
} catch (e) {
  R.bug('harness', 'sweep crashed', e.stack);
} finally {
  await T.done();
}
