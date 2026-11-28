/**
 * Live update mid-night, as the screens see it (no Docker; the drill in drill.sh covers the container swap):
 *  - graceful restart with a NEW build id: every screen shows the "updating" cover, then reloads by itself once
 *    nobody is typing; a phone with an unsent chat message and a GM with an unsent challenge keep their text and get
 *    an "Update ready" button instead; the phone reopens the app it was on; the night clock skips the downtime;
 *    nothing written before the restart is lost and writes work after it
 *  - hard crash (SIGKILL) with the same build: screens reconnect without reloading; the clock skips the gap
 *   NODE_PATH=$(npm root -g) node e2e/update/run.mjs     (or: npm run check -- --e2e update)
 */
import { testNight } from '../lib/night.mjs';
import { api, gmRoute, openApp } from '../rounds/lib.mjs';

const T = await testNight('update', { players: 3, phones: true });
const { R, s, call, sleep } = T;
const [ann, ben, cat] = T.players;
const nightMs = async () => (await call('GET', '/api/night')).body.night.nightMs;
const counts = async () => {
  const x = (await call('GET', '/api/export/night.json')).body;
  return { trades: x.trades.length, tips: x.tips.length, chat: x.chat?.messages?.length ?? -1, players: x.players.length };
};
const mark = (p) => p.evaluate(() => (window.__notReloaded = true));
const reloaded = async (p) => !(await p.evaluate(() => window.__notReloaded === true).catch(() => true));
const until = async (fn, ms) => {
  for (let t = 0; t < ms; t += 250) {
    if (await fn()) return true;
    await sleep(250);
  }
  return false;
};

try {
  // ── Tonight so far: trades, a tip, a chat ──────────────────────────
  const dev = (p, path, data) => api(T.gm.req, s.base, 'POST', path, data, { 'x-device-token': p.token });
  await sleep(1200);
  await dev(ann, '/api/trade/buy', { securityId: 'index', gold: 2 });
  await dev(ben, '/api/trade/buy', { securityId: 'crypto', gold: 1 });
  await call('POST', '/api/tips', { playerId: cat.id, text: 'A tip written before the update.' });
  const tv = await T.tv(1280, 720);
  await sleep(1500);
  // Ann: chat open with an unsent message. Ben: Market open, idle. Cat: home screen, idle.
  await openApp(ann.page, 'Messages');
  await sleep(500);
  await ann.page.getByRole('tab', { name: /Chats/ }).click();
  await ann.page.getByRole('button', { name: 'New chat' }).click();
  await ann.page.locator('button.chip', { hasText: 'Ben' }).click();
  await ann.page.getByRole('button', { name: 'Start chat' }).click();
  await sleep(600);
  await ann.page.getByLabel('Message').fill('sell COIN before the poll');
  await ann.page.getByLabel('Message').blur();
  await openApp(ben.page, 'Market');
  // GM laptop: a challenge being written, not sent.
  await gmRoute(T.gm.page, 'espionage');
  await sleep(600);
  await T.gm.page.locator('textarea').last().fill('Get Cat to say "synergy" (draft)');
  await T.gm.page.locator('body').click({ position: { x: 5, y: 5 } });
  const pages = { ann: ann.page, ben: ben.page, cat: cat.page, gm: T.gm.page, tv };
  for (const p of Object.values(pages)) await mark(p);
  const before = await counts();
  const msBefore = await nightMs();
  const t0 = Date.now();

  // ── Graceful restart into a "new version" ──────────────────────────
  await s.stop();
  // A real new version: rebuild the client while the server is down (new bundle + matching build.json).
  const { execSync } = await import('node:child_process');
  execSync('npm run build', { cwd: new URL('../..', import.meta.url).pathname, env: { ...process.env, ZS_BUILD_ID: `new-build-${Date.now()}` }, stdio: 'ignore' });
  await sleep(700);
  for (const [who, p] of Object.entries(pages)) R.check(await p.locator('[data-update-cover]').isVisible().catch(() => false), 'cover', `${who}: "updating" cover while the server is down`);
  await T.shot(ben.page, '01-phone-updating');
  await T.shot(tv, '02-tv-updating');
  await s.start();
  // Idle screens reload by themselves (4 s quiet rule).
  for (const who of ['ben', 'cat', 'tv']) R.check(await until(() => reloaded(pages[who]), 15000), 'reload', `${who}: reloaded into the new version by itself`);
  await sleep(1500);
  R.check(!(await reloaded(ann.page)), 'reload', 'Ann (unsent chat message) was NOT reloaded');
  R.check((await ann.page.getByLabel('Message').inputValue().catch(() => '')) === 'sell COIN before the poll', 'reload', "Ann's unsent message is still there");
  R.check(!(await reloaded(T.gm.page)), 'reload', 'GM (unsent challenge) was NOT reloaded');
  R.check((await T.gm.page.locator('textarea').last().inputValue().catch(() => '')).includes('(draft)'), 'reload', "GM's unsent challenge is still there");
  // Ben was on the Market: he comes back to it.
  R.check(await ben.page.locator('.appbar', { hasText: /Market/i }).first().isVisible().catch(() => false), 'reload', 'Ben reopens the Market after the reload');
  const msAfter = await nightMs();
  const wall = Date.now() - t0;
  R.check(msAfter - msBefore < wall - 4000, 'clock', `night clock skipped the downtime (clock +${msAfter - msBefore} ms, wall +${wall} ms)`);
  const after = await counts();
  R.check(JSON.stringify(before) === JSON.stringify(after), 'data', 'nothing lost across the update', `${JSON.stringify(before)} → ${JSON.stringify(after)}`);
  R.check((await dev(cat, '/api/trade/buy', { securityId: 'index', gold: 1 })).status === 200, 'data', 'trading works on the new version');
  // After 20 s the typists get a button; Ann sends, then the quiet rule reloads her.
  R.check(await until(() => ann.page.locator('[data-update-ready]').isVisible(), 25000), 'reload', 'Ann gets an "Update ready" button');
  await T.shot(ann.page, '03-phone-update-ready');
  await ann.page.getByRole('button', { name: 'Send' }).click();
  R.check(await until(() => reloaded(ann.page), 15000), 'reload', 'Ann reloads by herself once her message is sent');
  R.check(await until(() => T.gm.page.locator('[data-update-ready]').isVisible(), 5000), 'reload', 'GM gets an "Update ready" button');
  await T.gm.page.locator('[data-update-ready]').click();
  R.check(await until(() => reloaded(T.gm.page), 8000), 'reload', 'GM reloads when tapping it');
  const chat = (await call('GET', '/api/export/night.json')).body.chat?.messages ?? [];
  R.check(chat.some((m) => /sell COIN before the poll/.test(m.text ?? JSON.stringify(m))), 'data', "Ann's message was sent and stored");

  // ── Hard crash, same version ───────────────────────────────────────
  for (const p of Object.values(pages)) await mark(p);
  const ms2 = await nightMs();
  const t2 = Date.now();
  await s.kill9();
  await sleep(6000);
  await s.start();
  await sleep(3500);
  const ms3 = await nightMs();
  R.check(ms3 - ms2 < Date.now() - t2 - 4000, 'clock', `crash downtime skipped too (clock +${ms3 - ms2} ms, wall +${Date.now() - t2} ms)`);
  for (const [who, p] of Object.entries(pages)) R.check(!(await reloaded(p)), 'reload', `${who}: same version, so no reload after a crash`);
  R.check(await until(async () => !(await ben.page.locator('.sig.off').count()), 8000), 'reconnect', 'Ben is back online');
  const backups = (await import('node:fs')).readdirSync(`${s.dir}/data/backups`);
  R.check(backups.some((f) => f.startsWith('shutdown-')) && backups.filter((f) => f.startsWith('startup-')).length >= 3, 'backups', 'startup + shutdown database copies made', backups.join(', '));
} catch (e) {
  R.bug('harness', 'round crashed', e.stack);
} finally {
  await T.done();
}
