/**
 * Preflight for a live update (scripts/update.sh runs it inside the NEW image before swapping): takes a copy of the
 * live database, applies this version's migrations to a scratch copy and builds every view of the current night.
 * Exit 0 = safe to swap; anything else = keep the running version. The live database is never touched.
 *
 *   node node_modules/tsx/dist/cli.mjs packages/server/src/tools/preflight.ts /data/backups/pre-update-….sqlite
 */
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db';
import { MIGRATIONS } from '../db/migrations';
import { nullBus, type Ctx } from '../context';
import { computeNightState, currentNight } from '../services/state';
import { gmView, playerView, publicView, subGmView } from '../services/views';

const src = process.argv[2];
if (!src) {
  console.error('usage: preflight.ts <database copy>');
  process.exit(2);
}
const dir = mkdtempSync(join(tmpdir(), 'zs-preflight-'));
const file = join(dir, 'check.sqlite');
let code = 0;
try {
  copyFileSync(src, file);
  const db = openDb(file);
  const ctx: Ctx = { db, now: Date.now, bus: nullBus, config: { port: 0, host: '', dataDir: dir, mediaDir: dir, secureCookies: false } };
  const n = currentNight(ctx);
  const out: Record<string, unknown> = { ok: true, schema: db.pragma('user_version', { simple: true }), latest: MIGRATIONS.length, night: n ? { id: n.id, status: n.status } : null };
  if (n) {
    const st = computeNightState(ctx, n.id)!;
    const gv = gmView(ctx, st);
    subGmView(gv);
    publicView(ctx, st);
    let players = 0;
    for (const p of st.players) {
      playerView(ctx, st, p.id);
      players++;
    }
    out.players = players;
  }
  db.close();
  console.log(JSON.stringify(out));
} catch (e) {
  console.error(JSON.stringify({ ok: false, error: (e as Error).message }));
  code = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exit(code);
