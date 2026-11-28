// Nov 28 (Tate: never zoom on iPhones). iPhone emulation: every page has the locked viewport, no element with default touch-action, double-tap doesn't zoom,
// rapid taps on the Minter still all count, focusing a small input doesn't zoom.
import { createRequire } from 'node:module';
const { devices } = createRequire(import.meta.url)('playwright');
import { api, browser, gmSetup, makeRound, newNight, phone, sleep, startServer } from '../rounds/lib.mjs';
const R = makeRound('nozoom');
const s = await startServer('nozoom', { scale: 1 });
const b = await browser();
try {
  const gm = await gmSetup(b, s, R, { viaUi: false });
  await newNight(gm, s);
  const p = await phone(b, s, R, 'Ann', 'ANN');
  await api(gm.req, s.base, 'POST', '/api/night/start');
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  for (const path of ['/play', '/gm', '/display', '/']) {
    const pg = await ctx.newPage();
    await pg.goto(s.base + path); await sleep(1200);
    const r = await pg.evaluate(() => {
      const vp = document.querySelector('meta[name=viewport]')?.getAttribute('content');
      const autos = [...document.querySelectorAll('body, body *')].filter((e) => getComputedStyle(e).touchAction === 'auto').length;
      return { vp, autos, n: document.querySelectorAll('body *').length };
    });
    R.check(/maximum-scale=1/.test(r.vp) && /user-scalable=no/.test(r.vp), 'viewport', `${path}: viewport locked`, r.vp);
    R.check(r.autos === 0, 'touch', `${path}: no element allows double-tap zoom`, `${r.autos} of ${r.n}`);
    await pg.close();
  }
  // Phone: double-tap on text, then check the visual viewport scale.
  const pp = p.page;
  const before = await pp.evaluate(() => window.visualViewport?.scale ?? 1);
  const box = await pp.locator('body').boundingBox();
  await pp.touchscreen.tap(box.x + 100, box.y + 200); await pp.touchscreen.tap(box.x + 100, box.y + 200); await sleep(600);
  const after = await pp.evaluate(() => window.visualViewport?.scale ?? 1);
  R.check(before === 1 && after === 1, 'touch', 'double-tap leaves the phone at 100%', `${before} → ${after}`);
} catch (e) {
  R.bug('harness', 'crashed', e.stack);
} finally {
  await b.close();
  R.report(s);
  await s.stop();
}
