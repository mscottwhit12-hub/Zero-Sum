// Nov 28: the music player and sound effects, end to end in real browsers (GM laptop, TV, a phone):
//  - Play now, the up-next queue (add / reorder / remove), skip, back, pause/play, seek: the TV's audio follows;
//  - the GM seek bar runs from the TV's reports; the Dashboard now-playing bar works;
//  - sound effects play on top of the music at their own volume (the music never dips);
//  - event sounds can be switched off; the built-in Soundboard plays on the TV; "Try on this device" plays locally;
//  - the GM console makes no sound otherwise; a TV reload picks the track up where it was;
//  - a phone plays its own sounds (a trade) and its Sound switch silences them.
import { api, browser, dev, gmRoute, gmSetup, makeRound, newNight, openApp, phone, sleep, startServer } from '../rounds/lib.mjs';

const R = makeRound('music');
const s = await startServer('music', { scale: 1 });
const b = await browser();

/** A real, playable WAV: `sec` seconds of a quiet tone (8 kHz, 8-bit mono). */
function wav(sec, hz) {
  const rate = 8000;
  const n = rate * sec;
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + n, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate, 28);
  h.writeUInt16LE(1, 32);
  h.writeUInt16LE(8, 34);
  h.write('data', 36);
  h.writeUInt32LE(n, 40);
  const d = Buffer.alloc(n);
  for (let i = 0; i < n; i++) d[i] = 128 + Math.round(20 * Math.sin((2 * Math.PI * hz * i) / rate));
  return `data:audio/wav;base64,${Buffer.concat([h, d]).toString('base64')}`;
}

/** Counts Web Audio use and keeps every <audio> the page creates (so the test can see what plays). */
const SPY = () => {
  window.__ctxs = 0;
  window.__gains = 0;
  window.__audios = [];
  const AC = window.AudioContext;
  if (AC) {
    window.AudioContext = class extends AC {
      constructor(...a) {
        super(...a);
        window.__ctxs++;
      }
      createGain() {
        window.__gains++;
        return super.createGain();
      }
    };
  }
  const A = window.Audio;
  window.Audio = function (...a) {
    const x = new A(...a);
    window.__audios.push(x);
    return x;
  };
  window.Audio.prototype = A.prototype;
};

try {
  const gm = await gmSetup(b, s, R, { viaUi: false });
  await gm.page.addInitScript(SPY);
  await gm.page.reload();
  await newNight(gm, s);
  const ann = await phone(b, s, R, 'Ann', 'ANN');
  await phone(b, s, R, 'Ben', 'BEN');
  await api(gm.req, s.base, 'POST', '/api/night/start');
  const tracks = [];
  for (const [name, hz] of [['Alpha', 220], ['Bravo', 330], ['Charlie', 440]]) {
    const r = await api(gm.req, s.base, 'POST', '/api/sounds', { name, kind: 'ambient', tags: 'focus', data: wav(40, hz) });
    tracks.push(r.body);
  }
  const [A, B, C] = tracks;
  // A short crossfade so "what the TV plays" is clear within a second (crossfades themselves are unit-tested).
  await api(gm.req, s.base, 'PUT', '/api/audio/settings', { crossfadeSeconds: 0.5 });
  const gstate = async () => (await api(gm.req, s.base, 'GET', '/api/night')).body;
  const musicOf = async () => (await gstate()).gm?.music;

  // ---- TV
  const tvCtx = await b.newContext({ viewport: { width: 1600, height: 900 } });
  await tvCtx.addInitScript(SPY);
  let tv = await tvCtx.newPage();
  R.watch(tv, 'tv');
  await tv.goto(s.base + '/display');
  await tv.getByRole('button', { name: 'Enable audio' }).click({ timeout: 10000 });
  await sleep(2500);
  /** What the TV is playing: the <audio> that is running and loudest. */
  const tvNow = (page = tv) =>
    page.evaluate(() => {
      const on = window.__audios.filter((a) => !a.paused && a.src).sort((x, y) => y.volume - x.volume);
      const a = on[0];
      return a ? { src: a.src, t: a.currentTime, vol: a.volume, n: on.length } : null;
    });
  const urlOf = (tr) => new URL(tr.url, s.base).href;
  const first = await tvNow();
  const m0 = await musicOf();
  R.check(!!first && tracks.some((x) => urlOf(x) === first.src), 'tv', 'the TV plays a track from the pool once audio is enabled', JSON.stringify(first));
  R.check(!!m0?.now && tracks.some((x) => x.id === m0.now.id), 'gm', 'the GM sees what the TV started', JSON.stringify(m0?.now));

  // ---- GM Sounds screen
  const gp = gm.page;
  await gmRoute(gp, 'sounds');
  await sleep(2500);
  const seekbar = gp.locator('.np input[type=range]').first();
  R.check(!(await seekbar.isDisabled()), 'gm', 'the seek bar is live (the TV reported the track length)');
  const t1 = await gp.locator('.np .tm').first().textContent();
  await sleep(2200);
  const t2 = await gp.locator('.np .tm').first().textContent();
  R.check(t1 !== t2, 'gm', 'the elapsed time runs on', `${t1} → ${t2}`);
  await gp.screenshot({ path: `${s.dir}/shots/01-sounds.png`, fullPage: true });

  // Play now
  await gp.getByRole('button', { name: `Play ${C.name} now` }).click();
  await sleep(2000);
  R.check((await tvNow())?.src === urlOf(C), 'play', 'Play now: the TV switches to that track', JSON.stringify(await tvNow()));
  R.check((await musicOf())?.now?.id === C.id, 'play', 'Play now: the GM shows it playing');

  // Seek
  await seekbar.evaluate((el) => {
    el.value = '25';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(1500);
  const afterSeek = await tvNow();
  R.check(afterSeek?.src === urlOf(C) && afterSeek.t >= 24.5 && afterSeek.t < 28.5, 'seek', 'dragging the seek bar moves the TV to that place', JSON.stringify(afterSeek));

  // Pause / play
  await gp.getByRole('button', { name: 'Pause' }).first().click();
  await sleep(1200);
  const paused = await tvNow();
  R.check(paused === null, 'pause', 'pause: the TV stops the music', JSON.stringify(paused));
  R.check((await gp.locator('.np .badge', { hasText: 'Paused' }).count()) > 0, 'pause', 'the GM shows Paused');
  const frozen = await gp.locator('.np .tm').first().textContent();
  await sleep(1500);
  R.check((await gp.locator('.np .tm').first().textContent()) === frozen, 'pause', 'the elapsed time stands still while paused');
  await gp.getByRole('button', { name: 'Play', exact: true }).first().click();
  await sleep(1200);
  const resumed = await tvNow();
  R.check(resumed?.src === urlOf(C) && resumed.t >= 25 && resumed.t < 30, 'pause', 'play: the TV carries on from the same place', JSON.stringify(resumed));

  // Queue: add A then B, move B to the top, remove nothing; Skip plays the head
  await gp.getByRole('button', { name: `Add ${A.name} to the queue` }).click();
  await sleep(400);
  await gp.getByRole('button', { name: `Add ${B.name} to the queue` }).click();
  await sleep(800);
  R.check((await gp.locator('ol.queue li').count()) === 2, 'queue', 'the queue lists both tracks');
  await gp.getByRole('button', { name: `Move ${B.name} up` }).click();
  await sleep(800);
  const order = await gp.locator('ol.queue li .qn').allTextContents();
  R.check(order.join(',') === 'Bravo,Alpha', 'queue', 'reordering moves a track up', order.join(','));
  R.check((await tvNow())?.src === urlOf(C), 'queue', 'adding to the queue does not cut the current track');
  await gp.getByRole('button', { name: 'Skip' }).first().click();
  await sleep(2000);
  R.check((await tvNow())?.src === urlOf(B), 'queue', 'Skip plays the head of the queue', JSON.stringify(await tvNow()));
  R.check((await gp.locator('ol.queue li .qn').allTextContents()).join(',') === 'Alpha', 'queue', 'the played track leaves the queue');

  // Back: near the start → the previous track; later → restart
  await gp.getByRole('button', { name: 'Back' }).first().click();
  await sleep(2000);
  R.check((await tvNow())?.src === urlOf(C), 'back', 'Back near the start goes to the previous track', JSON.stringify(await tvNow()));
  await sleep(4000);
  await gp.getByRole('button', { name: 'Back' }).first().click();
  await sleep(1200);
  const restarted = await tvNow();
  R.check(restarted?.src === urlOf(C) && restarted.t < 2.5, 'back', 'Back later in a track restarts it', JSON.stringify(restarted));

  // The queue runs out → the tag pool takes over (queue: Alpha left)
  await gp.getByRole('button', { name: 'Skip' }).first().click();
  await sleep(1800);
  R.check((await tvNow())?.src === urlOf(A), 'queue', 'the next Skip plays the last queued track');
  R.check((await gp.locator('ol.queue li').count()) === 0, 'queue', 'the queue is empty after that');

  // ---- sound effects on top of the music
  await gp.screenshot({ path: `${s.dir}/shots/02-player-queue.png`, fullPage: true });
  const volBefore = (await tvNow())?.vol;
  const g0 = await tv.evaluate(() => window.__gains);
  await gp.getByRole('button', { name: 'Gong', exact: true }).click();
  await sleep(700);
  const g1 = await tv.evaluate(() => window.__gains);
  const volDuring = (await tvNow())?.vol;
  R.check(g1 > g0, 'sfx', 'a built-in Soundboard sound plays on the TV', `${g0} → ${g1}`);
  R.check(volBefore != null && volDuring != null && Math.abs(volBefore - volDuring) < 0.01, 'sfx', 'the music keeps full volume while a sound effect plays', `${volBefore} → ${volDuring}`);
  R.check((await gp.evaluate(() => window.__ctxs)) === 0, 'gm', 'the GM console makes no sound of its own');

  // Event sounds: switch "Game starts" off, start a game → nothing; on again → sound
  const startGame = async (name) => {
    const ps = (await gstate()).players.map((p) => p.id);
    const g = (await api(gm.req, s.base, 'POST', '/api/games', { name, participants: ps, plannedDurationHours: 1 })).body.game;
    await api(gm.req, s.base, 'POST', `/api/games/${g.id}/start`, {});
  };
  await gp.locator('details.evs summary').click();
  await sleep(300);
  const evBox = gp.locator('.ev', { hasText: 'Game starts' }).locator('input[type=checkbox]');
  await evBox.uncheck();
  await sleep(800);
  R.check(((await gstate()).gm?.audio?.eventsOff ?? []).includes('game_start'), 'events', 'unticking an event sound saves it');
  let g2 = await tv.evaluate(() => window.__gains);
  await startGame('Quiet game');
  await sleep(1200);
  R.check((await tv.evaluate(() => window.__gains)) === g2, 'events', 'a switched-off event sound stays quiet on the TV');
  await evBox.check();
  await sleep(800);
  g2 = await tv.evaluate(() => window.__gains);
  await startGame('Loud game');
  await sleep(1200);
  R.check((await tv.evaluate(() => window.__gains)) > g2, 'events', 'a game start plays its sound on the TV');

  // Volumes are separate
  const sfxSlider = gp.locator('label.field', { hasText: 'Sound effects volume' }).locator('input[type=range]');
  await sfxSlider.evaluate((el) => {
    el.value = '40';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(800);
  const au = (await gstate()).gm?.audio;
  R.check(au?.sfxVolume === 40 && au?.volume === 60, 'volume', 'the sound effects volume is its own slider (music volume unchanged)', JSON.stringify({ sfx: au?.sfxVolume, music: au?.volume }));

  // Try on this device: the GM hears it, the TV doesn't
  await gp.getByLabel('Try sounds on this device instead of the TV').check();
  const g3 = await tv.evaluate(() => window.__gains);
  await gp.getByRole('button', { name: 'Coin', exact: true }).click();
  await sleep(700);
  R.check((await gp.evaluate(() => window.__ctxs)) === 1 && (await gp.evaluate(() => window.__gains)) > 0, 'try', '"Try on this device" plays on the GM console');
  R.check((await tv.evaluate(() => window.__gains)) === g3, 'try', '…and not on the TV');
  await gp.getByLabel('Try sounds on this device instead of the TV').uncheck();

  // ---- Dashboard bar
  await gmRoute(gp, 'dashboard');
  await sleep(1500);
  const bar = gp.locator('.nowbar');
  R.check((await bar.textContent())?.includes(A.name), 'dashboard', 'the Dashboard shows what is playing', (await bar.textContent())?.slice(0, 80));
  await bar.getByRole('button', { name: 'Pause' }).click();
  await sleep(1200);
  R.check((await tvNow()) === null, 'dashboard', 'pause from the Dashboard bar stops the TV');
  await bar.getByRole('button', { name: 'Play', exact: true }).click();
  await sleep(1200);
  R.check((await tvNow())?.src === urlOf(A), 'dashboard', 'play from the Dashboard bar carries on');
  await gp.screenshot({ path: `${s.dir}/shots/03-dashboard.png` });

  // ---- TV reload mid-track (a live update reloads the TV): same track, about the same place
  await api(gm.req, s.base, 'POST', '/api/music', { seek: { id: A.id, t: 18 } });
  await sleep(2500);
  const before = await tvNow();
  await tv.close();
  tv = await tvCtx.newPage();
  R.watch(tv, 'tv2');
  await tv.goto(s.base + '/display');
  await tv.getByRole('button', { name: 'Enable audio' }).click({ timeout: 10000 });
  await sleep(1500);
  const after = await tvNow();
  R.check(after?.src === before?.src && after.t >= before.t - 1 && after.t < before.t + 6, 'reload', 'after a TV reload the same track carries on from about where it was', `${JSON.stringify(before)} → ${JSON.stringify(after)}`);

  // ---- phone sounds: a trade makes a sound; the Sound switch silences it
  const pp = ann.page;
  await pp.addInitScript(SPY);
  await pp.reload();
  await pp.locator('button.app').first().waitFor({ timeout: 15000 });
  await pp.locator('button.app').first().tap().catch(() => {}); // the first tap unlocks audio
  await sleep(300);
  await openApp(pp, 'Market');
  const trade = async () => {
    await pp.locator('button.r', { hasText: 'BEN' }).first().click({ timeout: 5000 }).catch(() => {});
    await sleep(500);
    const amt = pp.getByPlaceholder('Gold').first();
    if (!(await amt.isVisible().catch(() => false))) return false;
    await amt.fill('1');
    await pp.getByRole('button', { name: 'Buy', exact: true }).click();
    await sleep(900);
    await pp.locator('button.back').first().click().catch(() => {});
    return true;
  };
  const pg0 = await pp.evaluate(() => window.__gains);
  const traded = await trade();
  const pg1 = await pp.evaluate(() => window.__gains);
  R.check(traded, 'phone', 'the buy form is on the phone Market screen');
  R.check(pg1 > pg0, 'phone', 'a trade makes a sound on the phone', `${pg0} → ${pg1}`);
  await openApp(pp, 'Profile');
  await pp.getByLabel('Sound on this phone').uncheck();
  await sleep(300);
  await openApp(pp, 'Market');
  const pg2 = await pp.evaluate(() => window.__gains);
  await trade();
  R.check((await pp.evaluate(() => window.__gains)) === pg2, 'phone', 'with Sound off the phone stays quiet');
  await pp.screenshot({ path: `${s.dir}/shots/04-phone.png` });
  void dev;
} catch (e) {
  R.bug('harness', 'crashed', e.stack);
} finally {
  await b.close();
  R.report(s);
  await s.stop();
}
