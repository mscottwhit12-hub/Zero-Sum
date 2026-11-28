// Nov 28 (Tate): react to chat messages with the usual texting set. Two real phones: Ann sends, Ben taps the bubble
// and picks 😂, Ann sees it live; Ben changes to 😡, then taps his chip to take it back; the GM chat reader shows who
// reacted. Also checks the bubble still looks like a bubble at 360 px.
import { api, browser, dev, gmRoute, gmSetup, makeRound, newNight, openApp, phone, sleep, startServer } from '../rounds/lib.mjs';

const R = makeRound('reactions');
const s = await startServer('reactions', { scale: 1 });
const b = await browser();
try {
  const gm = await gmSetup(b, s, R, { viaUi: false });
  await newNight(gm, s);
  const ann = await phone(b, s, R, 'Ann', 'ANN');
  const ben = await phone(b, s, R, 'Ben', 'BEN');
  await api(gm.req, s.base, 'POST', '/api/night/start');
  const chat = (await dev(ann, s, 'POST', '/api/me/chats', { members: [ben.id] })).body.chat;
  await dev(ann, s, 'POST', `/api/me/chats/${chat.id}/messages`, { text: 'Sell BEN before the result.' });

  const openChat = async (p) => {
    await openApp(p.page, 'Messages');
    await p.page.getByRole('tab', { name: /Chats/ }).click().catch(() => {});
    await sleep(400);
    await p.page.locator('button.row-btn').first().click();
    await sleep(800);
  };
  await openChat(ann);
  await openChat(ben);
  await ben.page.setViewportSize({ width: 360, height: 780 });

  // Ben taps the bubble: the reaction bar shows the six usual reactions.
  await ben.page.locator('button.bubble', { hasText: 'Sell BEN' }).click();
  await sleep(300);
  const bar = await ben.page.locator('.rbar .remoji').allTextContents();
  R.check(bar.join('') === '👍❤️😂😮😢😡', 'react', 'tapping a message shows 👍 ❤️ 😂 😮 😢 😡', bar.join(' '));
  await ben.page.screenshot({ path: `${s.dir}/shots/01-bar.png` });
  await ben.page.locator('.rbar .remoji', { hasText: '😂' }).click();
  await sleep(1000);
  R.check((await ben.page.locator('.rchip.on', { hasText: '😂' }).count()) === 1, 'react', 'Ben sees his 😂 under the message');
  R.check((await ann.page.locator('.rchip', { hasText: '😂' }).count()) === 1, 'live', 'Ann sees Ben’s 😂 live');
  const title = await ann.page.locator('.rchip', { hasText: '😂' }).getAttribute('title');
  R.check(title === 'Ben', 'live', 'the chip says who reacted', String(title));

  // Change to 😡 (one reaction each), then tap the chip to take it back.
  await ben.page.locator('button.bubble', { hasText: 'Sell BEN' }).click();
  await ben.page.locator('.rbar .remoji', { hasText: '😡' }).click();
  await sleep(1000);
  const chips = await ann.page.locator('.rchip').allTextContents();
  R.check(chips.join('') === '😡', 'react', 'a new pick replaces the old one', chips.join(' '));
  await ben.page.locator('.rchip', { hasText: '😡' }).click();
  await sleep(1000);
  R.check((await ann.page.locator('.rchip').count()) === 0, 'react', 'tapping your own chip takes it back');

  // GM chat reader shows who reacted.
  await ben.page.locator('button.bubble', { hasText: 'Sell BEN' }).click();
  await ben.page.locator('.rbar .remoji', { hasText: '👍' }).click();
  await sleep(800);
  await gm.page.reload();
  await sleep(800);
  await gmRoute(gm.page, 'chats');
  await sleep(1000);
  await gm.page.locator('button.row-btn').first().click();
  await sleep(1000);
  const gmRow = (await gm.page.locator('tr', { hasText: 'Sell BEN' }).textContent()) ?? '';
  R.check(/👍 Ben/.test(gmRow), 'gm', 'the GM chat reader shows “👍 Ben”', gmRow.slice(0, 120));

  // The bubble still looks like a bubble (rounded, padded) and nothing spills sideways at 360 px.
  const look = await ben.page.evaluate(() => {
    const el = document.querySelector('button.bubble');
    const cs = getComputedStyle(el);
    return { radius: parseFloat(cs.borderTopLeftRadius), pad: parseFloat(cs.paddingLeft), wide: document.documentElement.scrollWidth <= window.innerWidth + 1 };
  });
  R.check(look.radius >= 12 && look.pad >= 8 && look.wide, 'layout', 'the tappable bubble keeps its bubble look at 360 px', JSON.stringify(look));
  await ben.page.screenshot({ path: `${s.dir}/shots/02-chips.png` });
} catch (e) {
  R.bug('harness', 'crashed', e.stack);
} finally {
  await b.close();
  R.report(s);
  await s.stop();
}
