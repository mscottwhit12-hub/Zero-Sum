import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb } from '../src/db';
import { MIGRATIONS } from '../src/db/migrations';
import { backupDb, heartbeat, OUTAGE_MIN_MS, readBuildId, recordOutage } from '../src/safety';
import { computeNightState, currentNight } from '../src/services/state';
import { tickOnce } from '../src/tickLoop';
import { call, liveNight, makeApp } from './helpers';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'zs-safety-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('live-update safety (Nov 28)', () => {
  it('copies the database before a schema change, and keeps a bounded number of copies', () => {
    const dir = tmp();
    const file = join(dir, 'game-night.sqlite');
    // An "old version" database: migrations applied up to 20 only.
    const old = new Database(file);
    old.pragma('journal_mode = WAL');
    for (let v = 0; v < 20; v++) old.exec(MIGRATIONS[v]!);
    old.pragma('user_version = 20');
    old.close();
    const db = openDb(file, { backupDir: join(dir, 'backups') });
    expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
    const copies = readdirSync(join(dir, 'backups'));
    expect(copies.filter((f) => f.startsWith('pre-migration-'))).toHaveLength(1);
    const copy = new Database(join(dir, 'backups', copies[0]!), { readonly: true });
    expect(copy.pragma('user_version', { simple: true })).toBe(20);
    copy.close();
    // Opening again: nothing to migrate, no new copy.
    db.close();
    openDb(file, { backupDir: join(dir, 'backups') }).close();
    expect(readdirSync(join(dir, 'backups')).filter((f) => f.startsWith('pre-migration-'))).toHaveLength(1);
    // Pruning: 'auto' keeps 12.
    const db2 = openDb(file);
    for (let i = 0; i < 15; i++) backupDb(db2, join(dir, 'backups'), 'auto', Date.UTC(2026, 10, 28, 20, i));
    expect(readdirSync(join(dir, 'backups')).filter((f) => f.startsWith('auto-'))).toHaveLength(12);
    db2.close();
  });

  it('a failed migration leaves the database untouched and says so', () => {
    MIGRATIONS.push('CREATE TABLE broken (;');
    try {
      expect(() => openDb(':memory:')).toThrow(/migration \d+ failed; the database was left unchanged/);
    } finally {
      MIGRATIONS.pop();
    }
  });

  it('downtime during a live night is excluded from the night clock (graceful stop or crash)', async () => {
    const t = await makeApp();
    const { gm } = await liveNight(t, 3);
    t.clock.advance(10 * 60_000);
    tickOnce(t.ctx);
    const before = computeNightState(t.ctx, currentNight(t.ctx)!.id)!.nightMs;
    // The server goes away for 90 s, then starts again.
    t.clock.advance(90_000);
    expect(recordOutage(t.ctx)).toBe(90_000);
    const after = computeNightState(t.ctx, currentNight(t.ctx)!.id)!.nightMs;
    expect(after - before).toBe(0);
    // Running again: the clock moves on normally; a second start right away records nothing.
    expect(recordOutage(t.ctx)).toBe(0);
    t.clock.advance(5000);
    tickOnce(t.ctx);
    expect(computeNightState(t.ctx, currentNight(t.ctx)!.id)!.nightMs - after).toBe(5000);
    // Small jitter is not an outage.
    t.clock.advance(OUTAGE_MIN_MS - 1);
    expect(recordOutage(t.ctx)).toBe(0);
    // A paused night records nothing (pause already stops the clock).
    expect((await call(t, gm, 'POST', '/api/night/pause')).statusCode).toBe(200);
    t.clock.advance(60_000);
    expect(recordOutage(t.ctx)).toBe(0);
    expect(t.ctx.db.prepare("SELECT COUNT(*) c FROM night_pause WHERE reason = 'outage'").get()).toEqual({ c: 1 });
  });

  it('build id: env override, then dist/build.json, else none', () => {
    const dir = tmp();
    expect(readBuildId(dir, '')).toBeNull();
    writeFileSync(join(dir, 'build.json'), JSON.stringify({ id: 'abc-1' }));
    expect(readBuildId(dir, '')).toBe('abc-1');
    expect(readBuildId(dir, 'override-2')).toBe('override-2');
  });

  it('heartbeat only stamps a live night', async () => {
    const t = await makeApp();
    await liveNight(t, 1);
    const n = currentNight(t.ctx)!;
    heartbeat(t.ctx, n);
    expect((t.ctx.db.prepare('SELECT alive_at FROM night WHERE id = ?').get(n.id) as { alive_at: number }).alive_at).toBe(t.clock.t);
  });
});

