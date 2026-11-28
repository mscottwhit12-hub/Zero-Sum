/**
 * Chaos night (API + sockets, no browser): a Master, a sub-GM and 10 players hammer a whole night at test speed with
 * random — and often silly — actions, while the server is restarted (graceful and kill -9) mid-night. Checks, all
 * night long:
 *   - no 5xx answers and no server errors in the log
 *   - no hidden fields in anything a player or the TV receives (and nothing secret in a sub-GM's view)
 *   - cash never negative, prices finite and inside their kind's band, the night clock never goes backwards
 *   - nothing written is lost across restarts (trades, tips, chats, challenges, results)
 *   - the end of the night works: finale, every statement + PDF + cards, the GM package and exports
 *   SEED=7 MINUTES=12 SCALE=30 NODE_PATH=$(npm root -g) node e2e/fuzz/run.mjs     (or: npm run check -- --e2e fuzz)
 */
import { io } from 'socket.io-client';
import { makeRound, sleep, startServer } from '../rounds/lib.mjs';

const SEED = Number(process.env.SEED ?? 1);
const MINUTES = Number(process.env.MINUTES ?? 8);
const SCALE = Number(process.env.SCALE ?? 30);
const NAME = `fuzz-${SEED}`;
let seed = SEED * 2654435761 >>> 0;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const chance = (p) => rnd() < p;
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const R = makeRound(NAME);
const s = await startServer(NAME, { scale: SCALE });

const FORBIDDEN = ['"drift"', '"causes"', '"fair"', '"target"', '"impulses"', '"shock"', '"lastFair"', '"leaverFair"', '"credential_hash"', '"pin_hash"', '"token_hash"', 'goldHidden', 'gold_hidden'];
const GM_ONLY = ['"indexTerms"', '"gmOffset"', '"moodTerm"', '"ledger"', '"overrides"', '"baseline"', '"bias"', '"jitter"'];
const stats = { calls: 0, ok: 0, refused: 0, err5xx: 0, frames: 0, restarts: 0, byAction: {} };
const seen5xx = new Set();
const refusals = {};
let down = false;

async function req(method, path, body, { cookie, token } = {}) {
  stats.calls++;
  const headers = body === undefined ? {} : { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  if (token) headers['x-device-token'] = token;
  let r;
  try {
    r = await fetch(s.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  } catch (e) {
    if (!down) R.note?.(`network error ${method} ${path}: ${e.message}`);
    return { status: 0, body: {} };
  }
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  if (r.status >= 500) {
    stats.err5xx++;
    const key = `${method} ${path.replace(/\d+/g, ':n')} ${r.status}`;
    if (!seen5xx.has(key)) {
      seen5xx.add(key);
      R.bug('5xx', `${key}`, `${JSON.stringify(body)?.slice(0, 300)} → ${text.slice(0, 300)}`);
    }
  } else if (r.status >= 400) {
    stats.refused++;
    const key = `${method} ${path.replace(/\d+/g, ':n').replace(/\?.*/, '')} → ${json.error ?? r.status}`;
    refusals[key] = (refusals[key] ?? 0) + 1;
  }
  else stats.ok++;
  return { status: r.status, body: json, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0] };
}

// ── setup ────────────────────────────────────────────────────────────
const master = (await req('POST', '/api/setup', { name: 'Boss', password: 'correct horse', pin: '1234', deviceType: 'laptop' })).cookie;
const M = (m, p, b) => req(m, p, b, { cookie: master });
await M('POST', '/api/nights', { name: `Chaos ${SEED}`, lengthMinutes: 300 });
await M('POST', '/api/night/open-joins');
await M('POST', '/api/gm/gms', { name: 'Jo', password: 'jo password 1', pin: '4321' });
const sub = (await req('POST', '/api/gm/login', { name: 'Jo', password: 'jo password 1', deviceType: 'phone' })).cookie;
const S = (m, p, b) => req(m, p, b, { cookie: sub });
const NAMES = ['Ann', 'Ben', 'Cat', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jon', 'Kim', 'Lou'];
const players = [];
const join = async (name) => {
  const r = await req('POST', '/api/join', { displayName: name, ticker: name.toUpperCase().slice(0, 4) });
  if (r.body.deviceToken) players.push({ name, id: r.body.playerId, token: r.body.deviceToken, left: false, pending: r.body.pending });
};
for (const n of NAMES.slice(0, 10)) await join(n);
await M('POST', '/api/night/start');
const P = (p, m, path, b) => req(m, path, b, { token: p.token });

// ── sockets: everything players / TV / sub-GM receive is scanned ─────
const sockets = [];
function scan(who, ev, data, list) {
  stats.frames++;
  const txt = JSON.stringify(data ?? '');
  for (const k of list) {
    if (txt.includes(k)) R.bug('leak', `${who} received ${k} in "${ev}"`, txt.slice(Math.max(0, txt.indexOf(k) - 120), txt.indexOf(k) + 120));
  }
}
function watch(who, auth, extraHeaders, list) {
  const so = io(s.base, { path: '/socket.io', transports: ['websocket'], auth, extraHeaders, reconnectionDelay: 300, reconnectionDelayMax: 1000 });
  so.onAny((ev, data) => scan(who, ev, data, list));
  sockets.push(so);
}
for (const p of players.slice(0, 4)) watch(`player ${p.name}`, { role: 'player', deviceToken: p.token }, undefined, [...FORBIDDEN, ...GM_ONLY]);
watch('tv', { role: 'tv' }, undefined, [...FORBIDDEN, ...GM_ONLY]);
// The sub-GM's view keeps the keys but empties money/tuning; look for values that must never reach it.
watch('sub-gm', { role: 'gm' }, { cookie: sub }, [...FORBIDDEN, '"gmOffset":', '"moodTerm":', '"bias":', '"jitter":', '"cashH":']);

// ── state helpers ────────────────────────────────────────────────────
let gs = null;
const refresh = async () => {
  const r = await M('GET', '/api/night');
  if (r.status === 200) gs = r.body;
  return gs;
};
const active = () => players.filter((p) => !p.left && !p.pending);
const securities = () => (gs?.market ?? []).map((m) => m.id);
const games = (status) => (gs?.games ?? []).filter((g) => g.status === status);
const gm = () => (chance(0.65) ? M : S);
const junkNum = () => pick([-1, 0, 'abc', null, 1e12, NaN, '', 0.001]);
const text = () =>
  pick([
    'COIN leaks. Do not marry it.',
    'Watch the index when a game starts 📉',
    '<script>alert(1)</script>',
    "Robert'); DROP TABLE player;--",
    'x'.repeat(int(1, 700)),
    'Ünïcödé — “quotes” and \n new lines',
    '   ',
  ]);

// ── actions ──────────────────────────────────────────────────────────
const A = {
  async trade() {
    const p = pick(active());
    const sec = pick(securities());
    if (!p || !sec) return;
    const kind = pick(['buy', 'buy', 'sell', 'short', 'cover']);
    const body = kind === 'sell' || kind === 'cover' ? { securityId: sec, shares: chance(0.9) ? rnd() * 3 : junkNum() } : { securityId: sec, gold: chance(0.9) ? 0.5 + rnd() * 6 : junkNum() };
    await P(p, 'POST', `/api/trade/${kind}`, body);
  },
  async vote() {
    const p = pick(active());
    if (p) await P(p, 'POST', '/api/vote', { targetId: pick(active()).id });
  },
  async awardVote() {
    const p = pick(active());
    if (p) await P(p, 'POST', '/api/me/awards/vote', { awardId: pick(['kool-aid', 'sotu-clap', 'grifter', 'flock-off', 'nope']), targetId: pick(active()).id });
  },
  async chat() {
    const p = pick(active());
    if (!p) return;
    const others = active().filter((q) => q !== p);
    const r = await P(p, 'POST', '/api/me/chats', { members: others.slice(0, int(1, 3)).map((q) => q.id), name: chance(0.3) ? 'Cartel' : undefined });
    const id = r.body.chat?.id;
    if (id) for (let i = 0; i < int(1, 3); i++) await P(p, 'POST', `/api/me/chats/${id}/messages`, { text: text(), clientId: `c${SEED}${stats.calls}x${i}` });
  },
  async bet() {
    const p = pick(active());
    const g = pick([...games('active'), ...games('scheduled')]);
    if (!p || !g) return;
    const subj = pick(g.participants?.map((x) => x.playerId) ?? active().map((q) => q.id));
    const r = await P(p, 'POST', '/api/me/bets', { gameId: g.id, kind: pick(['win', 'place']), topN: int(2, 3), subjectId: subj, oddsA: int(1, 5), oddsB: int(1, 3), stake: pick([0.5, 1, 2, 5, 50]) });
    const other = pick(active().filter((q) => q !== p));
    if (r.body?.id && other && chance(0.6)) await P(other, 'POST', `/api/me/bets/${r.body.id}/accept`);
  },
  async minter() {
    const p = pick(active());
    if (p) await P(p, 'POST', '/api/minter/sync', { taps: int(0, 40), buys: chance(0.5) ? [pick(['laptop', 'rack', 'datacenter', 'orbital', 'bogus'])] : [] });
  },
  async game() {
    const ps = active();
    if (ps.length < 2) return;
    const who = [...ps].sort(() => rnd() - 0.5).slice(0, int(2, Math.min(6, ps.length)));
    const r = await gm()('POST', '/api/games', { name: pick(['Catan', 'Risk', 'Uno', 'Poker night', 'Darts']), participants: who.map((p) => p.id), leadMode: pick(['high', 'low', 'manual']), plannedDurationHours: pick([0.25, 0.5, 1, 1.5]) });
    const g = r.body.game;
    if (g && chance(0.85)) await gm()('POST', `/api/games/${g.id}/start`);
  },
  async scores() {
    const g = pick(games('active'));
    if (!g) return;
    if (g.leadMode === 'manual') await gm()('POST', `/api/games/${g.id}/leader`, { playerId: pick(g.participants).playerId });
    else await gm()('POST', `/api/games/${g.id}/scores`, { scores: g.participants.map((x) => ({ playerId: x.playerId, score: chance(0.95) ? int(0, 12) : 'abc' })) });
  },
  async result() {
    const g = pick(games('active'));
    if (!g) return;
    const order = [...g.participants].sort(() => rnd() - 0.5);
    if (chance(0.08)) return void (await gm()('POST', `/api/games/${g.id}/cancel`));
    await gm()('POST', `/api/games/${g.id}/result`, { actualHours: chance(0.95) ? 0.2 + rnd() * 1.8 : junkNum(), participants: order.map((x, i) => ({ playerId: x.playerId, placement: chance(0.1) ? i : i + 1, dnf: chance(0.05) })) });
  },
  async tip() {
    const p = pick(active());
    if (p) await gm()('POST', '/api/tips', { playerId: p.id, text: text() });
  },
  async challenge() {
    const p = pick(active());
    if (!p) return;
    const reward = pick([{ type: 'gold', gold: int(1, 5) }, { type: 'reroll' }, { type: 'peek' }, { type: 'hint', text: text() }, { type: 'wiretap', mode: pick(['any', 'pair']) }, { type: 'minter_boost' }, { type: 'high_roller' }, { type: 'custom', text: 'A drink on the house' }, { type: 'dead_clue' }]);
    await gm()('POST', '/api/challenges', { playerId: p.id, text: text(), reward });
  },
  async challengeFlow() {
    await refresh();
    for (const pr of (gs?.gm?.proposals ?? []).filter((x) => x.status === 'pending')) await M('POST', `/api/challenges/proposals/${pr.id}/decide`, { approve: chance(0.7) });
    for (const c of gs?.gm?.challenges ?? []) {
      const p = players.find((q) => q.id === c.playerId);
      if (!p) continue;
      if ((c.status === 'sent' || c.status === 'read') && chance(0.6)) await P(p, 'POST', `/api/me/challenges/${c.id}/respond`, { accept: chance(0.75) });
      else if (c.status === 'accepted' && c.claimedAt == null && chance(0.5)) await P(p, 'POST', `/api/me/challenges/${c.id}/claim`, { note: chance(0.5) ? text().slice(0, 200) : '' });
      else if (c.status === 'accepted' && c.claimedAt != null && chance(0.6)) {
        if (chance(0.25)) await gm()('POST', `/api/challenges/${c.id}/not-yet`);
        else await gm()('POST', `/api/challenges/${c.id}/resolve`, { success: chance(0.75) });
      } else if (c.status === 'rejected' && chance(0.3)) await gm()('POST', `/api/challenges/${c.id}/reassign`, { playerId: pick(active()).id });
      else if (c.status === 'succeeded' && c.reward?.type === 'peek' && chance(0.5)) await P(p, 'POST', `/api/me/challenges/${c.id}/peek`, { targetPlayerId: pick(active()).id });
      else if (c.status === 'succeeded' && c.reward?.type === 'wiretap' && chance(0.5)) {
        const two = active().filter((q) => q !== p);
        await P(p, 'POST', `/api/me/challenges/${c.id}/wiretap`, { a: two[0]?.id, b: two[1]?.id });
      }
    }
  },
  async mood() {
    const p = pick(active());
    if (p) await gm()('POST', '/api/mood', { playerId: p.id, mood: chance(0.95) ? int(1, 5) : 9, selfAssessment: int(1, 5) });
  },
  async masterStuff() {
    const r = rnd();
    const sec = pick(securities());
    if (r < 0.15 && sec) await M('POST', `/api/securities/${encodeURIComponent(sec)}/${chance(0.5) ? 'halt' : 'relist'}`);
    else if (r < 0.3) await M('PATCH', '/api/night/settings', pick([{ market: { feeFrac: rnd() * 0.08 } }, { market: { feeFrac: 'lots' } }, { betting: { maxStake: int(1, 10) } }, { handicap: { autoEnabled: chance(0.5) } }]));
    else if (r < 0.4) await M('POST', '/api/night/adjustments', { playerId: pick(active()).id, gold: pick([1, -1, 0, 'x']), reason: 'chaos' });
    else if (r < 0.5) await M('POST', '/api/notifications', { to: { all: true }, message: text() });
    else if (r < 0.6) await M('POST', '/api/night/vote-early');
    else if (r < 0.7) {
      // A late joiner who needs approving (or denying).
      const n = NAMES[int(10, 11)] + int(1, 99);
      await join(n);
      await refresh();
      for (const q of gs?.gm?.requests ?? []) await gm()('POST', `/api/requests/${q.id}/${chance(0.8) ? 'approve' : 'deny'}`);
      for (const p of players) if (p.pending && (gs?.players ?? []).some((x) => x.id === p.id)) p.pending = false;
    } else if (r < 0.75) {
      const p = pick(active());
      if (p && active().length > 6) {
        await M('POST', `/api/players/${p.id}/leave`);
        p.left = true;
      }
    } else if (r < 0.85) {
      const t = await M('POST', '/api/tables', { name: `T${int(1, 99)}`, seats: int(2, 8) });
      if (t.body.id) await M('POST', `/api/tables/${t.body.id}/seat`, { seat: 1, playerId: pick(active()).id });
    } else if (gs?.night?.status === 'live' && chance(0.3)) {
      await M('POST', '/api/night/pause');
      await sleep(400);
      await M('POST', '/api/night/resume');
    }
  },
  async reads() {
    const p = pick(active());
    if (!p) return;
    await P(p, 'GET', '/api/me/chats');
    await P(p, 'GET', `/api/market/${encodeURIComponent(pick(securities()) ?? 'index')}/history?minutes=${pick([10, 30, 60, 999, 'x'])}`);
    await S('GET', '/api/gm/chats');
  },
};
const WEIGHTS = [
  ['trade', 30], ['vote', 4], ['awardVote', 3], ['chat', 6], ['bet', 5], ['minter', 6], ['game', 3], ['scores', 8], ['result', 3],
  ['tip', 3], ['challenge', 3], ['challengeFlow', 4], ['mood', 3], ['masterStuff', 4], ['reads', 4],
];
const TOTAL = WEIGHTS.reduce((n, [, w]) => n + w, 0);
const choose = () => {
  let x = rnd() * TOTAL;
  for (const [k, w] of WEIGHTS) if ((x -= w) < 0) return k;
  return 'trade';
};

// ── invariants ───────────────────────────────────────────────────────
let lastNightMs = -1;
async function invariants(label) {
  const st = await refresh();
  if (!st?.night) return;
  const nm = st.night.nightMs;
  if (nm < lastNightMs - 50) R.bug('clock', `night clock went backwards (${label})`, `${lastNightMs} → ${nm}`);
  lastNightMs = Math.max(lastNightMs, nm);
  const bands = st.gm?.settings?.resolved?.market?.bands ?? {};
  for (const m of st.market ?? []) {
    if (!Number.isFinite(m.price) || m.price <= 0) R.bug('price', `${m.id} price ${m.price}`, label);
    const b = bands[m.kind];
    if (b && (m.price < b.min - 1e-6 || m.price > b.max + 1e-6)) R.bug('price', `${m.id} (${m.kind}) price ${m.price} outside band ${b.min}–${b.max}`, label);
  }
  for (const l of st.gm?.ledger ?? []) if (l.cashH < 0) R.bug('cash', `negative cash for player ${l.playerId}: ${l.cashH}`, label);
}
async function snapshot() {
  const x = (await M('GET', '/api/export/night.json')).body;
  return { trades: x.trades?.length, tips: x.tips?.length, chat: x.chat?.messages?.length, espionage: x.espionage?.length, games: x.games?.length, adjustments: x.adjustments?.length };
}
async function restart(kind) {
  const before = await snapshot();
  const ms = (await refresh())?.night?.nightMs ?? 0;
  const t = Date.now();
  down = true;
  if (kind === 'kill') await s.kill9();
  else await s.stop();
  await sleep(int(1500, 5000));
  await s.start();
  down = false;
  stats.restarts++;
  await sleep(1500);
  const after = await snapshot();
  for (const k of Object.keys(before)) if ((after[k] ?? 0) < (before[k] ?? 0)) R.bug('restart', `${kind}: ${k} went ${before[k]} → ${after[k]}`);
  const ms2 = (await refresh())?.night?.nightMs ?? 0;
  const wall = (Date.now() - t) * SCALE;
  if (ms2 - ms > wall - 1000 * SCALE) R.bug('restart', `${kind}: downtime counted on the night clock`, `clock +${ms2 - ms} ms vs wall×scale +${wall} ms`);
  R.ok(`${kind} restart: nothing lost (${JSON.stringify(after)})`);
}

// ── run ──────────────────────────────────────────────────────────────
const end = Date.now() + MINUTES * 60_000;
const restartAt = [0.35, 0.7].map((f) => Date.now() + f * MINUTES * 60_000);
let checks = 0;
let nextCheck = Date.now() + 4000;
try {
  await refresh();
  while (Date.now() < end) {
    if (restartAt.length && Date.now() > restartAt[0]) {
      restartAt.shift();
      await restart(stats.restarts === 0 ? 'graceful' : 'kill');
    }
    const k = choose();
    stats.byAction[k] = (stats.byAction[k] ?? 0) + 1;
    try {
      await A[k]();
    } catch (e) {
      R.bug('harness', `action ${k} threw`, e.stack?.slice(0, 400));
    }
    if (Date.now() > nextCheck) {
      await invariants(`check ${++checks}`);
      nextCheck = Date.now() + 4000;
      if (gs?.night?.status === 'ended') break;
    }
    await sleep(int(5, 60));
  }
  // ── end of night ───────────────────────────────────────────────────
  await refresh();
  for (const g of games('active')) await M('POST', `/api/games/${g.id}/cancel`);
  if (gs?.night?.status !== 'ended') {
    const e = await M('POST', '/api/night/end');
    R.check(e.status === 200, 'end', 'the night ends', JSON.stringify(e.body).slice(0, 200));
  }
  await sleep(3000);
  await M('POST', '/api/night/finale/skip');
  await sleep(2000);
  let bad = 0;
  for (const p of players.filter((q) => !q.pending)) {
    const a = await P(p, 'GET', '/api/me/statement');
    const b = await fetch(`${s.base}/api/me/statement.pdf`, { headers: { 'x-device-token': p.token } });
    const c = await fetch(`${s.base}/api/me/cards/1`, { headers: { 'x-device-token': p.token } });
    if (a.status !== 200 || b.status !== 200 || c.status !== 200) bad++, R.bug('end', `statement for ${p.name}: ${a.status}/${b.status}/${c.status}`, JSON.stringify(a.body).slice(0, 200));
  }
  R.check(bad === 0, 'end', 'every player gets a statement, a PDF and cards');
  const zip = await fetch(`${s.base}/api/export/package.zip`, { headers: { cookie: master } });
  R.check(zip.status === 200 && (await zip.arrayBuffer()).byteLength > 1000, 'end', 'the GM package downloads');
  for (const k of ['night.json']) R.check((await M('GET', `/api/export/${k}`)).status === 200, 'end', `export ${k}`);
  await invariants('end');
  R.check(stats.err5xx === 0, '5xx', `no 5xx answers in ${stats.calls} calls`);
  R.ok(`stats: ${JSON.stringify({ ...stats, byAction: undefined })}`);
  R.ok(`actions: ${JSON.stringify(stats.byAction)}`);
  R.ok(`refusals: ${JSON.stringify(Object.fromEntries(Object.entries(refusals).sort((a, b) => b[1] - a[1])))}`);
  console.log('top refusals:', Object.entries(refusals).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => `${v}× ${k}`).join('\n  '));
  console.log(`FUZZ seed ${SEED}: ${stats.calls} calls (${stats.ok} ok, ${stats.refused} refused, ${stats.err5xx} 5xx), ${stats.frames} socket frames scanned, ${stats.restarts} restarts`);
} catch (e) {
  R.bug('harness', 'fuzz crashed', e.stack);
} finally {
  for (const so of sockets) so.close();
  R.report(s);
  await s.stop();
}
