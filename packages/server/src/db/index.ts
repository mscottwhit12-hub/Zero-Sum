import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { MIGRATIONS } from './migrations';
import { backupDb } from './backup';

export type DB = Database.Database;

/**
 * Opens (or creates) the database and applies pending migrations. Use ':memory:' for tests.
 * With `backupDir`, an existing database is copied there before any schema change (live-update safety).
 */
export function openDb(file: string, opts: { backupDir?: string } = {}): DB {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  const current = db.pragma('user_version', { simple: true }) as number;
  if (opts.backupDir && current > 0 && current < MIGRATIONS.length) backupDb(db, opts.backupDir, 'pre-migration');
  migrate(db);
  return db;
}

/** Each migration runs in its own transaction: a failure leaves the database exactly as it was. */
export function migrate(db: DB): number {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    try {
      db.transaction(() => {
        db.exec(MIGRATIONS[v]!);
        db.pragma(`user_version = ${v + 1}`);
      })();
    } catch (e) {
      throw new Error(`Database migration ${v + 1} failed; the database was left unchanged (still at version ${v}). ${(e as Error).message}`);
    }
  }
  return MIGRATIONS.length;
}

/** JSON helpers for TEXT columns. */
export const j = {
  parse<T>(s: string | null | undefined, fallback: T): T {
    if (!s) return fallback;
    try {
      return JSON.parse(s) as T;
    } catch {
      return fallback;
    }
  },
  str(v: unknown): string {
    return JSON.stringify(v ?? null);
  },
};
