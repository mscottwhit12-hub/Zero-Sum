/**
 * Simplified sub-GM console: only Desk / Games / boards / Mood / Challenges / Player chats / Players; the Desk's
 * "Needs you" (join request, challenge claim) and games; no money, mood effect sizes, awards or settings in what
 * reaches a sub-GM; master-only actions refused; phone bar of five tabs; layouts fit.
 *   NODE_PATH=$(npm root -g) node e2e/subgm/run.mjs     (or: npm run check -- --e2e subgm)
 */
import { layoutProblems } from '../lib/audit.mjs';
import { testNight } from '../lib/night.mjs';
import { api, gmLogin, gmRoute, phone } from '../rounds/lib.mjs';

const T = await testNight('subgm', {
  players: 3,
  tables: [{ name: 'Main', seats: 4, seat: [0, 1, 2] }],
  game: { game: 'Catan', table: 0, players: [0, 1, 2] },
});
const { R, s, b, call, sleep } = T;
const [ann, ben] = T.players;
const body = async (p) => ((await p.textContent('body')) ?? '').replace(/\s+/g, ' ');

try {
  await call('POST', '/api/gm/gms', { name: 'Jo', password: 'jo password 1', pin: '4321' });
  await call('POST', '/api/mood', { playerId: ann.id, mood: 1, selfAssessment: 5 });
  // a challenge claim and a late join request waiting
  const cid = (await call('POST', '/api/challenges', { playerId: ann.id, text: 'Get Ben to say "synergy".', reward: { type: 'gold', gold: 2 } })).body.id;
  const asAnn = (path, data) => api(T.gm.req, s.base, 'POST', path, data, { 'x-device-token': ann.token });
  await asAnn(`/api/me/challenges/${cid}/respond`, { accept: true });
  await asAnn(`/api/me/challenges/${cid}/claim`, { note: 'at the Catan table' });
  await phone(b, s, R, 'Dana', 'DANA');
  await sleep(800);

  // ── Laptop sub-GM ────────────────────────────────────────────────
  const jo = await gmLogin(b, s, R, 'laptop', 'jo-laptop', { name: 'Jo', password: 'jo password 1' });
  const lp = jo.page;
  const payload = [];
  lp.on('websocket', (ws) => ws.on('framereceived', (f) => typeof f.payload === 'string' && payload.push(f.payload)));
  await lp.reload();
  await sleep(1500);
  const nav = (await lp.locator('nav.side button').allTextContents()).map((x) => x.replace(/\s*\d+$/, '').trim());
  R.check(JSON.stringify(nav) === JSON.stringify(['Desk', 'Catan', 'Games', 'Mood', 'Challenges', 'Player chats', 'Players']), 'nav', 'sub-GM laptop nav is the simplified list', nav.join(', '));
  let txt = await body(lp);
  R.check(/Needs you/.test(txt) && /Dana wants to join/.test(txt) && /Ann: “I did it”/.test(txt) && /at the Catan table/.test(txt), 'desk', 'Desk lists the join request and the challenge claim');
  R.check(/Catan · Main/.test(txt) && /Open board/.test(txt), 'desk', 'Desk lists the running game with Open board');
  await T.shot(lp, '01-laptop-desk');
  // hidden data never reaches the sub-GM
  const all = payload.join('\n');
  const leak = all.match(/"bias"|"jitter"|"gmOffset"|"moodTerm"|"effective"|"reasons"|"netWorthH":\d+,"rank"[^}]*"cashH"/);
  R.check(all.length > 0 && !leak, 'privacy', 'no mood effect, offsets or handicaps in what the sub-GM receives', leak ? all.slice(Math.max(0, leak.index - 120), leak.index + 60) : '');
  const night = await api(jo.req, s.base, 'GET', '/api/night');
  R.check(Array.isArray(night.body.gm.ledger) && night.body.gm.ledger.length === 0 && night.body.gm.awards === null, 'privacy', 'no ledger or awards in the sub-GM view');
  // master-only refused
  for (const [url, bd] of [['/api/awards/pick', { awardId: 'jd-guy', playerId: ann.id }], ['/api/night/adjustments', { playerId: ann.id, gold: 1, reason: 'x' }]]) {
    const r = await api(jo.req, s.base, 'POST', url, bd);
    R.check(r.status === 403, 'perm', `${url} refused for a sub-GM`, String(r.status));
  }
  // a hidden screen by URL falls back to the Desk
  await lp.evaluate(() => (location.hash = '/settings'));
  await sleep(800);
  R.check(lp.url().endsWith('#/dashboard'), 'nav', 'Settings by URL sends a sub-GM back to the Desk', lp.url());
  // approve the join and the claim from the Desk
  await lp.getByRole('button', { name: 'Approve' }).first().click();
  await sleep(1000);
  await lp.getByRole('button', { name: 'Approve' }).first().click();
  await sleep(1200);
  const st = await T.state();
  R.check(st.players.some((p) => p.displayName === 'Dana'), 'desk', 'join approved from the Desk');
  R.check(st.gm.challenges.find((c) => c.id === cid)?.status === 'succeeded', 'desk', 'claim approved from the Desk');
  // mood: no effect sizes
  await gmRoute(lp, 'mood');
  await sleep(800);
  txt = await body(lp);
  R.check(/GM reported mood/.test(txt) && !/jitters:|Pushes their price|push \+|jitter ±/.test(txt), 'mood', 'Mood screen shows no effect sizes to a sub-GM');
  // players: no money columns
  await gmRoute(lp, 'players');
  await sleep(800);
  const heads = await lp.locator('table th').allTextContents();
  R.check(!heads.some((h) => /Gold|Stake|Adj|Trading/.test(h)), 'players', 'Players table has no money columns', heads.join('|'));
  await T.shot(lp, '02-laptop-players');

  // ── Phone sub-GM ─────────────────────────────────────────────────
  const jp = await gmLogin(b, s, R, 'phone', 'jo-phone', { name: 'Jo', password: 'jo password 1' });
  await jp.page.reload();
  await sleep(1500);
  const bar = (await jp.page.locator('nav.bottom button').allTextContents()).map((x) => x.replace(/\s*\d+$/, '').trim());
  R.check(JSON.stringify(bar) === JSON.stringify(['Desk', 'Games', 'Mood', 'Challenges', 'Chats']), 'phone', 'phone bar: Desk, Games, Mood, Challenges, Chats', bar.join(', '));
  R.check(await jp.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'layout', 'sub-GM Desk fits a phone');
  const lpProblems = await layoutProblems(jp.page);
  R.check(lpProblems.length === 0, 'layout', 'nothing off screen on the phone Desk', lpProblems.join(' | '));
  await T.shot(jp.page, '03-phone-desk');
  await jp.page.locator('nav.bottom button', { hasText: 'Challenges' }).click();
  await sleep(800);
  txt = await body(jp.page);
  R.check(/Assign a covert challenge/.test(txt) && /Send to Master/.test(txt), 'phone', 'sub-GM writes challenges that go to the Master');
  R.check(/Send a tip/.test(txt), 'phone', 'sub-GM can write and send a tip');
  await T.shot(jp.page, '04-phone-challenges');
  // A sub-GM's challenge waits for the Master, who approves it from the Challenges screen.
  await jp.page.locator('select').first().selectOption({ label: ben.name });
  await jp.page.locator('select').nth(1).selectOption('hint');
  await jp.page.getByLabel(/The tip/).fill('Watch the index when a game starts.');
  await jp.page.getByLabel('Challenge').fill('Make Ben laugh during a dice roll.');
  await jp.page.getByRole('button', { name: 'Send to Master' }).click();
  await sleep(1200);
  R.check(/Waiting for the Master/.test(await body(jp.page)), 'offers', "the sub-GM sees the offer waiting");
  R.check(!(await call('GET', '/api/night')).body.gm.challenges.some((c) => /dice roll/.test(c.text)), 'offers', 'nothing sent to Ben yet');
  const mp = await T.gmAt('espionage');
  R.check(/From sub-GMs/.test(await body(mp)) && /From Jo/.test(await body(mp)), 'offers', 'the Master sees "From sub-GMs" with who wrote it');
  const ccount = await mp.locator('nav.side button', { hasText: 'Espionage' }).locator('.ncount').textContent().catch(() => '');
  R.check(Number(ccount) >= 1, 'offers', 'the Master\'s Challenges tab counts the waiting offer', String(ccount));
  await mp.getByRole('button', { name: 'Approve and send' }).click();
  await sleep(1200);
  R.check((await call('GET', '/api/night')).body.gm.challenges.some((c) => /dice roll/.test(c.text) && c.playerId === ben.id), 'offers', 'approved: the challenge went to Ben');
  await T.shot(mp, '05-master-offers');

  // ── Master unchanged ─────────────────────────────────────────────
  await T.gmAt('dashboard');
  const mnav = await T.gm.page.locator('nav.side button').allTextContents();
  R.check(mnav.some((x) => /Settings/.test(x)) && mnav.some((x) => /Awards/.test(x)), 'master', 'Master still sees every screen');
} catch (e) {
  R.bug('harness', 'crashed', e.stack);
} finally {
  await T.done();
}
