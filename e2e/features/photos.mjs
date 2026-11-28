// Nov 28 (Tate): a player's uploaded profile photo shows everywhere a player is drawn, instead of initials on a colour;
// players without one keep their initials. Checks the TV standings, the TV finale podium, the phone leaderboard and the
// seating floor plan (GM + TV close-up share the same drawing).
import { api, browser, gmSetup, makeRound, newNight, sleep, startServer } from '../rounds/lib.mjs';
import zlib from 'node:zlib';

const R = makeRound('photos');
const s = await startServer('photos', { scale: 1 });
const b = await browser();

/** A tiny valid PNG (solid colour), as a data URL. */
function png(rgb) {
  const w = 8;
  const raw = Buffer.alloc((w * 3 + 1) * w);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) raw.set(rgb, y * (w * 3 + 1) + 1 + x * 3);
  const crc = (buf) => {
    let c = ~0;
    for (const byte of buf) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(w, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const file = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${file.toString('base64')}`;
}

try {
  const gm = await gmSetup(b, s, R, { viaUi: false });
  await newNight(gm, s);
  const pctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const join = async (displayName, ticker, avatarData) => (await api(pctx.request, s.base, 'POST', '/api/join', { displayName, ticker, color: '#2f7d32', avatarData })).body;
  const ann = await join('Ann Photo', 'ANN', png([200, 40, 40]));
  await join('Ben Plain', 'BEN', null);
  R.check(!!ann.deviceToken, 'join', 'a player can join with a photo', JSON.stringify(ann).slice(0, 120));
  await api(gm.req, s.base, 'POST', '/api/night/start');
  const players = (await api(gm.req, s.base, 'GET', '/api/night')).body.players;
  const annP = players.find((p) => p.displayName === 'Ann Photo');
  R.check(!!annP?.avatarPath, 'join', 'the photo is stored', String(annP?.avatarPath));

  // Seat both at a table (the floor plan draws avatars on the GM Seating screen and the TV close-up).
  const t1 = (await api(gm.req, s.base, 'POST', '/api/tables', { name: 'Kitchen', seats: 4 })).body.id;
  for (const [i, p] of players.entries()) await api(gm.req, s.base, 'POST', `/api/tables/${t1}/seat`, { seat: i + 1, playerId: p.id });

  // TV standings
  const tvCtx = await b.newContext({ viewport: { width: 1600, height: 900 } });
  const tv = await tvCtx.newPage();
  R.watch(tv, 'tv');
  await tv.goto(s.base + '/display');
  await sleep(2500);
  const rows = await tv.evaluate(() =>
    [...document.querySelectorAll('.standings tr')].map((tr) => ({ name: tr.textContent ?? '', img: !!tr.querySelector('.av img'), text: tr.querySelector('.av')?.textContent?.trim() ?? '' })),
  );
  const ar = rows.find((r) => r.name.includes('Ann Photo'));
  const br = rows.find((r) => r.name.includes('Ben Plain'));
  R.check(!!ar?.img, 'tv', 'TV standings: the player with a photo shows it', JSON.stringify(ar));
  R.check(!!br && !br.img && br.text === 'BP', 'tv', 'TV standings: a player without one keeps initials', JSON.stringify(br));
  await tv.screenshot({ path: `${s.dir}/shots/01-tv.png` });

  // GM seating floor plan
  await gm.page.reload();
  await gm.page.evaluate(() => (location.hash = '/seating'));
  await sleep(1500);
  const gmImgs = await gm.page.locator(`img[src="${annP.avatarPath}"]`).count();
  R.check(gmImgs >= 1, 'gm', 'GM Seating: the seated player shows their photo', String(gmImgs));

  // Phone leaderboard (the swipe-right page) shows the photo
  const bctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await bctx.addInitScript((tok) => localStorage.setItem('gn_device', tok), ann.deviceToken);
  const bp = await bctx.newPage();
  R.watch(bp, 'ann-phone');
  await bp.goto(s.base + '/play');
  await bp.locator('button.app').first().waitFor({ timeout: 15000 });
  await sleep(800);
  const phoneImgs = await bp.locator(`img[src="${annP.avatarPath}"]`).count();
  R.check(phoneImgs >= 1, 'phone', 'phone leaderboard: the photo shows', String(phoneImgs));

  // Finale podium
  await api(gm.req, s.base, 'POST', '/api/night/end');
  // The collapse runs first (10 s), then 3rd, 2nd, 1st 5 s apart.
  let pod = 0;
  for (let i = 0; i < 40 && !pod; i++) {
    await sleep(1000);
    pod = await tv.locator(`.finale img[src="${annP.avatarPath}"]`).count();
  }
  R.check(pod >= 1, 'tv', 'TV finale podium: the photo shows', String(pod));
  await tv.screenshot({ path: `${s.dir}/shots/02-finale.png` });
} catch (e) {
  R.bug('harness', 'crashed', e.stack);
} finally {
  await b.close();
  R.report(s);
  await s.stop();
}
