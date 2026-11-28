/**
 * Challenges app: how it works, accept, "I did it" with a note, GM "Not yet" / Approve / Failed, Intel, badges,
 * Messages no longer holding challenges, phone layout.
 *   NODE_PATH=$(npm root -g) node e2e/challenges/run.mjs     (or: npm run check -- --e2e challenges)
 */
import { layoutProblems } from '../lib/audit.mjs';
import { testNight } from '../lib/night.mjs';
import { dev, gmRoute, home, openApp } from '../rounds/lib.mjs';

const T = await testNight('challenges', { players: 3, phones: true });
const { R, s, call, sleep } = T;
const [ann, ben, cat] = T.players;
const gp = T.gm.page;
const body = async (p) => ((await p.textContent('body')) ?? '').replace(/\s+/g, ' ');
const badge = (p, label) => p.locator('button.app', { hasText: label }).locator('.nb');
const gmChallenge = async (id) => (await T.state()).gm.challenges.find((c) => c.id === id);

try {
  const pa = ann.page;
  // ── A challenge arrives in the Challenges app, not Messages ──────
  const c1 = (await call('POST', '/api/challenges', { playerId: ann.id, text: 'Get Ben to say "synergy" before the next result.', reward: { type: 'gold', gold: 4 } })).body.id;
  await sleep(1500);
  await home(pa);
  R.check((await badge(pa, 'Challenges').textContent().catch(() => '')) === '1', 'badge', 'Challenges icon shows 1 new challenge');
  R.check(!(await badge(pa, 'Messages').isVisible().catch(() => false)), 'badge', 'Messages shows no badge for a challenge');
  await openApp(pa, 'Challenges');
  await sleep(600);
  let txt = await body(pa);
  R.check(/How challenges work/.test(txt) && /Do it, then tap “I did it”/.test(txt), 'how', 'how-it-works text shown');
  R.check(/New 1/.test(txt), 'app', 'the challenge is under New');
  await T.shot(pa, '01-phone-new');
  await pa.locator('button.mono').first().click();
  await sleep(1300);
  await pa.getByRole('button', { name: 'Accept', exact: true }).click();
  await sleep(1200);
  txt = await body(pa);
  R.check(/Active 1/.test(txt) && /Tap “I did it” when it's done/.test(txt), 'app', 'accepted challenge moves to Active');

  // ── "I did it" with a note → GM sees the claim ───────────────────
  await pa.getByLabel('Note for the GM (optional)').fill('Ben said it at the Catan table');
  await pa.getByRole('button', { name: 'I did it' }).click();
  await sleep(1200);
  txt = await body(pa);
  R.check(/Waiting for the GM 1/.test(txt) && /You said: “Ben said it at the Catan table”/.test(txt), 'claim', 'claim moves to Waiting for the GM with the note');
  R.check((await gmChallenge(c1))?.claimNote === 'Ben said it at the Catan table', 'claim', 'server has the note');
  await T.gmAt('espionage', [1280, 900]);
  R.check((await gp.locator('nav.side button', { hasText: 'Espionage' }).locator('.ncount').textContent().catch(() => '')) === '1', 'gm', 'Espionage tab shows 1 claim waiting');
  txt = await body(gp);
  R.check(/Claimed done/.test(txt) && /Ben said it at the Catan table/.test(txt), 'gm', 'GM sees "Claimed done" and the note');
  await T.shot(gp, '02-gm-claim');

  // ── Not yet → back to Active, badge, claim again ─────────────────
  await home(pa); // Ann is on her home screen when the GM answers
  await gp.getByRole('button', { name: 'Not yet' }).click();
  await sleep(1500);
  const g1 = await gmChallenge(c1);
  R.check(g1?.status === 'accepted' && g1?.claimedAt == null && g1?.notYetAt != null, 'notyet', 'Not yet clears the claim, keeps it active');
  R.check((await badge(pa, 'Challenges').textContent().catch(() => '')) === '1', 'badge', 'badge for the GM\'s "not yet"');
  await openApp(pa, 'Challenges');
  await sleep(600);
  txt = await body(pa);
  R.check(/Active 1/.test(txt) && /The GM says not yet/.test(txt), 'notyet', 'phone shows it back in Active with "not yet"');
  await pa.getByRole('button', { name: 'I did it' }).click();
  await sleep(1200);
  R.check(/Waiting for the GM 1/.test(await body(pa)), 'claim', 'can claim again after "not yet"');

  // ── Approve pays the reward ──────────────────────────────────────
  const worth = async () => (await T.state()).standings?.find((x) => x.playerId === ann.id)?.netWorthH ?? null;
  const cashBefore = await worth();
  await gp.reload();
  await sleep(800);
  await gmRoute(gp, 'espionage');
  await sleep(800);
  await gp.getByRole('button', { name: 'Approve' }).click();
  await sleep(1500);
  R.check((await gmChallenge(c1))?.status === 'succeeded', 'approve', 'Approve marks it a success');
  const cashAfter = await worth();
  R.check(cashBefore != null && cashAfter - cashBefore === 400, 'approve', 'reward of 4 gold paid', `${cashBefore} → ${cashAfter}`);
  R.check(/Done 1/.test(await body(pa)), 'approve', 'phone shows it under Done');

  // ── Intel: a wiretap reward lands in Intel and works there ───────
  const c2 = (await call('POST', '/api/challenges', { playerId: ann.id, text: 'Find out what Ben and Cat are planning.', reward: { type: 'wiretap', mode: 'any' } })).body.id;
  await dev(ann, s, 'POST', `/api/me/challenges/${c2}/respond`, { accept: true });
  await dev(ann, s, 'POST', `/api/me/challenges/${c2}/claim`, { note: '' });
  await call('POST', `/api/challenges/${c2}/resolve`, { success: true });
  const c3 = (await call('POST', '/api/challenges', { playerId: ann.id, text: 'Sit at the poker table.', reward: { type: 'hint', text: 'DEAD trades thin: a few buyers move it far.' } })).body.id;
  await dev(ann, s, 'POST', `/api/me/challenges/${c3}/respond`, { accept: true });
  await call('POST', `/api/challenges/${c3}/resolve`, { success: true });
  await sleep(1500);
  await openApp(pa, 'Challenges');
  await sleep(700);
  txt = await body(pa);
  R.check(/Intel 2/.test(txt), 'intel', 'Intel lists the 2 spy rewards');
  R.check(/From: Sit at the poker table\./.test(txt) && /DEAD trades thin/.test(txt), 'intel', 'the GM-written tip shows in Intel with its challenge');
  R.check((await pa.getByRole('button', { name: 'Listen in' }).count()) === 1, 'intel', 'unused wiretap has its Listen in button in Intel');
  R.check(/Your reward is under Intel/.test(txt), 'intel', 'the Done card points to Intel');
  await T.shot(pa, '03-phone-intel');
  const sw = await pa.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  R.check(sw, 'layout', 'Challenges app never scrolls sideways on the phone');
  const lp = await layoutProblems(pa);
  R.check(lp.length === 0, 'layout', 'nothing off screen in the app', lp.join(' | '));

  // ── Messages: inbox no longer holds challenges ───────────────────
  await openApp(pa, 'Messages');
  await pa.getByRole('tab', { name: /Inbox/ }).click();
  await sleep(400);
  R.check(!/ENCRYPTED MEMO|synergy/.test(await body(pa)), 'messages', 'Messages inbox has no challenges');

  // ── Failed from a claim ──────────────────────────────────────────
  const pb = ben.page;
  const c4 = (await call('POST', '/api/challenges', { playerId: ben.id, text: 'Hum the anthem during a dice roll.', reward: { type: 'reroll' } })).body.id;
  await dev(ben, s, 'POST', `/api/me/challenges/${c4}/respond`, { accept: true });
  await dev(ben, s, 'POST', `/api/me/challenges/${c4}/claim`, { note: 'did it twice' });
  await gp.reload();
  await sleep(800);
  await gmRoute(gp, 'espionage');
  await sleep(800);
  await gp.getByRole('button', { name: 'Failed' }).click();
  await sleep(1500);
  R.check((await gmChallenge(c4))?.status === 'failed', 'fail', 'Failed ends a claimed challenge');
  await openApp(pb, 'Challenges');
  await sleep(600);
  R.check(/Failed 1/.test(await body(pb)), 'fail', 'phone shows it under Failed');

  // ── GM phone layout ──────────────────────────────────────────────
  const ph = await T.gmPhone();
  await gmRoute(ph.page, 'espionage');
  await sleep(1000);
  R.check(await ph.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'layout', 'GM Espionage fits a phone');
  await T.shot(ph.page, '04-gm-phone');
} catch (e) {
  R.bug('harness', 'crashed', e.stack);
} finally {
  await T.done();
}
