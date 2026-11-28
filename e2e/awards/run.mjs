/**
 * End-of-night awards: the Q4 peer-review call and vote on a phone (questions, never award names; no self-votes),
 * closing early once everyone voted, the GM Awards screen (results, GM picks, suggestion), End night's prompt,
 * and the award slides on the TV finale and the phone's smaller copy.
 *   NODE_PATH=$(npm root -g) node e2e/awards/run.mjs     (or: npm run check -- --e2e awards)
 */
import { layoutProblems } from '../lib/audit.mjs';
import { testNight } from '../lib/night.mjs';
import { dev, gmRoute } from '../rounds/lib.mjs';

// 60-min night at 20×: Q4 starts at 42 night-minutes (~2 real minutes). The vote may stay open 30 night-minutes.
const T = await testNight('awards', { players: 3, phones: true, scale: 20, length: 60, settings: { awards: { voteMinutes: 30 } } });
const { R, s, call, sleep } = T;
const [ann, ben, cat] = T.players;
const pa = ann.page;
const gp = T.gm.page;
const body = async (p) => ((await p.textContent('body')) ?? '').replace(/\s+/g, ' ');
const NAMES = ['Drink the Kool-Aid', 'State of the Union Clap', 'The Grifter Experience', 'The Flock Off'];
const VOTED = ['kool-aid', 'sotu-clap', 'grifter', 'flock-off'];
const awardsState = async () => (await T.state()).gm.awards;

try {
  // ── Q4: the quarter-poll call, then the peer-review call ─────────
  let rang = false;
  for (let i = 0; i < 240 && !rang; i++) {
    await sleep(1000);
    const txt = await body(pa);
    if (/Quarter \d poll/.test(txt) && (await pa.getByRole('button', { name: 'Decline' }).count())) await pa.getByRole('button', { name: 'Decline' }).click().catch(() => {});
    rang = /Anonymous peer review/.test(await body(pa));
  }
  R.check(rang, 'call', 'peer-review call rings at the start of Q4 (after the quarter poll call)');
  const opened = await awardsState();
  R.check(opened?.open === true, 'vote', 'awards vote is open');
  await T.shot(pa, '01-phone-call');
  await pa.getByRole('button', { name: 'Answer' }).click().catch(async () => pa.getByRole('button', { name: /Accept|Answer/ }).click());
  await sleep(800);
  let txt = await body(pa);
  R.check(/most drunk at the company mixer/.test(txt) && /least impact on the firm/.test(txt), 'vote', 'phone shows the questions');
  R.check(!NAMES.some((n) => txt.includes(n)), 'vote', 'no award names on the phone');
  R.check((await pa.locator('button.pick', { hasText: 'Ann' }).count()) === 0, 'vote', "Ann can't vote for herself (not listed)");
  await T.shot(pa, '02-phone-vote');
  R.check(await pa.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'layout', 'Peer review fits the phone');
  // Ann: Ben for everything (4 taps); Ben and Cat by API
  for (let i = 0; i < 4; i++) {
    await pa.locator('.picks').nth(i).locator('button.pick', { hasText: 'Benedict' }).click();
    await sleep(500);
  }
  for (const a of VOTED) {
    await dev(ben, s, 'POST', '/api/me/awards/vote', { awardId: a, targetId: cat.id });
    if (a !== 'flock-off') await dev(cat, s, 'POST', '/api/me/awards/vote', { awardId: a, targetId: ben.id });
  }
  await sleep(1500);
  R.check((await awardsState())?.open === true, 'vote', 'still open while Cat has one question left');
  await dev(cat, s, 'POST', '/api/me/awards/vote', { awardId: 'flock-off', targetId: ann.id });
  await sleep(2500);
  const closed = await awardsState();
  R.check(closed?.open === false, 'vote', 'closes as soon as everyone has voted on all four');
  const res = (id) => closed.results.find((r) => r.awardId === id);
  R.check(res('kool-aid')?.winner === ben.id && res('kool-aid')?.votes === 2, 'vote', 'Kool-Aid: Ben with 2 votes');
  R.check(res('flock-off')?.needsGm === 'tie' && res('flock-off')?.tied.length === 3, 'vote', 'Flock Off: 3-way tie waits for the GM');

  // ── GM Awards screen ─────────────────────────────────────────────
  await T.gmAt('awards', [1280, 900]);
  txt = await body(gp);
  R.check(/Tie: you decide/.test(txt) && /Kool-Aid/.test(txt), 'gm', 'GM sees results and the tie');
  R.check((await gp.locator('nav.side button', { hasText: 'Awards' }).locator('.ncount').count()) === 1, 'gm', 'Awards tab shows a count');
  await gp.getByLabel('Winner for The Flock Off').selectOption({ label: 'Cat' });
  await sleep(900);
  await gp.getByLabel("Winner for Sam Altman's Husband").selectOption({ label: 'Ann' });
  await sleep(900);
  const after = await awardsState();
  R.check(after.results.find((r) => r.awardId === 'flock-off')?.winner === cat.id, 'gm', 'GM broke the Flock Off tie');
  R.check(after.results.find((r) => r.awardId === 'altman-husband')?.winner === ann.id, 'gm', "GM picked Sam Altman's Husband");
  await T.shot(gp, '03-gm-awards');
  const ph = await T.gmPhone();
  await gmRoute(ph.page, 'awards');
  await sleep(900);
  R.check(await ph.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'layout', 'GM Awards fits a phone');
  await T.shot(ph.page, '04-gm-phone');

  // ── End night: prompt lists blank awards; finale shows award slides on TV and phone ─
  const tv = await T.tv(1920, 1080);
  await T.gmAt('dashboard');
  let prompt = '';
  gp.once('dialog', (d) => (prompt = d.message()));
  await gp.getByRole('button', { name: 'End night' }).first().click();
  await sleep(2500);
  R.check(/no winner yet/.test(prompt) && /Board Game Lying/.test(prompt), 'end', 'End night asks about awards with no winner', prompt.slice(0, 200));
  await call('POST', '/api/night/finale/control', { action: 'pause' });
  // step to the first award slide
  const segs = (await T.state()).night.finaleSegments;
  const cur = () => T.state().then((st) => st.night.finaleCtl?.pausedEl ?? 0);
  /** Step (paused) until the finale sits on the segment starting at `at`. */
  async function goTo(at) {
    for (let i = 0; i < 40; i++) {
      const el = await cur();
      if (Math.abs(el - at) < 0.5) return;
      await call('POST', '/api/night/finale/control', { action: el < at ? 'next' : 'prev' });
    }
  }
  await goTo(segs.find((x) => x.label === 'award:kool-aid').at);
  await sleep(3000);
  const tvTxt = await body(tv);
  const phTxt = await body(pa);
  R.check(/Drink the Kool-Aid/.test(tvTxt) && /Benedict/.test(tvTxt), 'finale', 'TV shows the Kool-Aid award slide with the winner', tvTxt.slice(0, 160));
  R.check(/Drink the Kool-Aid/.test(phTxt) && /2 votes/.test(phTxt), 'finale', "phone's smaller finale shows the same slide", phTxt.slice(0, 160));
  await T.shot(tv, '05-tv-award');
  await T.shot(pa, '06-phone-award');
  const lp = await layoutProblems(pa);
  R.check(lp.length === 0 && (await pa.evaluate(() => document.documentElement.scrollWidth <= innerWidth)), 'layout', 'phone finale fits', lp.join(' | '));
  // podium on the phone
  await goTo(segs.find((x) => x.label === 'place1').at);
  await sleep(2500);
  R.check(/1st/.test(await body(pa)), 'finale', 'phone shows the podium');
  await T.shot(pa, '07-phone-podium');
} catch (e) {
  R.bug('harness', 'crashed', e.stack);
} finally {
  await T.done();
}
