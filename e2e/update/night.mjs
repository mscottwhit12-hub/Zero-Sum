// Update drill helper: drives a real night over HTTP (no browser) and snapshots what must survive an update.
//   node night.mjs setup <base> <state.json>     master, night, 4 players, start, a few trades, a tip
//   node night.mjs snap <base> <state.json>      → JSON: status, night clock, players, trades, tips, chats
//   node night.mjs act <base> <state.json>       one more trade + tip (proves the new version accepts writes)
//   node night.mjs downtime <base> <seconds>     → longest run of failed /api/health polls (ms) while it watches
import { readFileSync, writeFileSync } from 'node:fs';

const [cmd, base, file] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function req(method, path, body, headers = {}) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: r.status, body: json, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0] };
}
const gm = (st) => ({ cookie: st.cookie });
const must = (r, what) => {
  if (r.status !== 200) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  return r.body;
};

if (cmd === 'setup') {
  const s = await req('POST', '/api/setup', { name: 'Boss', password: 'correct horse', pin: '1234', deviceType: 'laptop' });
  must(s, 'setup');
  const st = { cookie: s.cookie, players: [] };
  must(await req('POST', '/api/nights', { name: 'Drill night', lengthMinutes: 300 }, gm(st)), 'night');
  must(await req('POST', '/api/night/open-joins', {}, gm(st)), 'open joins');
  for (const [n, t] of [['Ann', 'ANN'], ['Ben', 'BEN'], ['Cat', 'CAT'], ['Dee', 'DEE']]) {
    const j = must(await req('POST', '/api/join', { displayName: n, ticker: t }), `join ${n}`);
    st.players.push({ name: n, id: j.playerId, token: j.deviceToken });
  }
  must(await req('POST', '/api/night/start', {}, gm(st)), 'start');
  await sleep(1200);
  for (const p of st.players.slice(0, 3)) must(await req('POST', '/api/trade/buy', { securityId: 'index', gold: 2 }, { 'x-device-token': p.token }), `buy ${p.name}`);
  must(await req('POST', '/api/tips', { playerId: st.players[0].id, text: 'Drill tip before the update.' }, gm(st)), 'tip');
  writeFileSync(file, JSON.stringify(st));
  console.log(JSON.stringify({ ok: true, players: st.players.length }));
} else if (cmd === 'snap' || cmd === 'act') {
  const st = JSON.parse(readFileSync(file, 'utf8'));
  if (cmd === 'act') {
    must(await req('POST', '/api/trade/buy', { securityId: 'crypto', gold: 1 }, { 'x-device-token': st.players[3].token }), 'buy after');
    must(await req('POST', '/api/tips', { playerId: st.players[1].id, text: 'Drill tip after the update.' }, gm(st)), 'tip after');
  }
  const n = must(await req('GET', '/api/night', undefined, gm(st)), 'night');
  const x = must(await req('GET', '/api/export/night.json', undefined, gm(st)), 'export');
  const count = (k) => (Array.isArray(x[k]) ? x[k].length : -1);
  console.log(
    JSON.stringify({
      status: n.night?.status,
      nightMs: n.night?.nightMs,
      players: count('players'),
      trades: count('trades'),
      tips: count('tips'),
      adjustments: count('adjustments'),
      espionage: count('espionage'),
      chat: count('chat'),
      cash: (n.gm?.ledger ?? []).map((l) => l.cashH).join(','),
    }),
  );
} else if (cmd === 'downtime') {
  const until = Date.now() + Number(file) * 1000;
  let worst = 0;
  let downSince = null;
  const report = () => {
    if (downSince != null) worst = Math.max(worst, Date.now() - downSince);
    console.log(JSON.stringify({ worstDownMs: worst, stillDown: downSince != null }));
    process.exit(0);
  };
  process.on('SIGTERM', report);
  while (Date.now() < until) {
    let up = false;
    try {
      up = (await fetch(base + '/api/health', { signal: AbortSignal.timeout(800) })).ok;
    } catch {}
    const now = Date.now();
    if (!up && downSince == null) downSince = now;
    if (up && downSince != null) {
      worst = Math.max(worst, now - downSince);
      downSince = null;
    }
    await sleep(100);
  }
  report();
} else {
  console.error('usage: night.mjs setup|snap|act|downtime <base> <state.json|seconds>');
  process.exit(2);
}
