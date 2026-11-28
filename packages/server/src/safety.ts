/**
 * Live-update safety nets (Nov 28): nothing a running night has done may be lost when the server is updated or
 * restarts mid-night.
 *  - Database copies: on every start, before any schema change, every few minutes while a night runs, and on shutdown
 *    (data/backups/, oldest pruned per kind). `VACUUM INTO` gives a consistent, compact copy while the server runs.
 *  - Downtime never counts as night time: while a night is live the server stamps `night.alive_at` every second; on
 *    start, the gap since the last stamp is recorded as a pause (reason 'outage'), so the night clock, quarters, votes
 *    and the Minter carry on exactly where they stopped.
 *  - Build id: the client bundle's id, so open phones / TV / GM screens know a new version is live and reload safely.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Ctx } from './context';
import { currentNight, type NightRow } from './services/state';

export { AUTO_BACKUP_MS, backupDb, KEEP } from './db/backup';

/** Gaps shorter than this are normal loop jitter, not downtime. */
export const OUTAGE_MIN_MS = 1500;
/** Called every loop step: a live night's "still running" stamp. */
export function heartbeat(ctx: Ctx, n: NightRow | null | undefined): void {
  if (n?.status === 'live' && n.started_at) ctx.db.prepare('UPDATE night SET alive_at = ? WHERE id = ?').run(ctx.now(), n.id);
}

/** On start: a live night's downtime (last stamp → now) becomes a closed pause. Returns the ms recorded. */
export function recordOutage(ctx: Ctx): number {
  const n = currentNight(ctx);
  if (!n || n.status !== 'live' || !n.started_at || n.alive_at == null) return 0;
  const now = ctx.now();
  const gap = now - n.alive_at;
  if (gap < OUTAGE_MIN_MS) return 0;
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO night_pause (night_id, started_at, ended_at, reason) VALUES (?,?,?, 'outage')").run(n.id, n.alive_at, now);
    ctx.db.prepare('UPDATE night SET alive_at = ? WHERE id = ?').run(now, n.id);
  })();
  return gap;
}

/** The client bundle's build id (written by the same client build that made the bundle), or an override for tests. */
export function readBuildId(clientDir: string | undefined, override?: string): string | null {
  if (override) return override;
  if (!clientDir) return null;
  try {
    return (JSON.parse(readFileSync(join(clientDir, 'build.json'), 'utf8')) as { id?: string }).id ?? null;
  } catch {
    return null;
  }
}
