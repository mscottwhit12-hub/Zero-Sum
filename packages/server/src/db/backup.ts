/** Consistent database copies for the live-update safety nets (see ../safety.ts). No other server imports here. */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';

/** How often a running night is copied, and how many copies of each kind are kept. */
export const AUTO_BACKUP_MS = 5 * 60_000;
export const KEEP: Record<string, number> = { startup: 5, 'pre-migration': 10, auto: 12, shutdown: 5, 'pre-update': 10 };

const stamp = (t: number) => new Date(t).toISOString().replace(/[:.]/g, '-').replace('Z', '');

/** A consistent copy of the database to `<dir>/<label>-<time>.sqlite`; prunes the oldest copies of that label. */
export function backupDb(db: Database.Database, dir: string, label: string, now = Date.now()): string | null {
  if (db.memory) return null;
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${label}-${stamp(now)}.sqlite`);
  if (existsSync(file)) rmSync(file);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  prune(dir, label);
  return file;
}

function prune(dir: string, label: string): void {
  const keep = KEEP[label] ?? 10;
  const mine = readdirSync(dir)
    .filter((f) => f.startsWith(`${label}-`) && f.endsWith('.sqlite') && /^\d/.test(f.slice(label.length + 1)))
    .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t || b.f.localeCompare(a.f));
  for (const x of mine.slice(keep)) rmSync(join(dir, x.f), { force: true });
}
