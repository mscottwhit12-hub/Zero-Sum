import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { buildApp } from './app';
import type { Config } from './context';
import { openDb } from './db';
import { startTickLoop } from './tickLoop';
import { seedLibraryOnce, seedClassics } from './services/library';
import { loadBlocklist } from './services/players';
import { seedRulesOnce } from './services/rules';
import { loopIntervalMs, parseTimeScale, scaledClock } from './timeScale';
import { AUTO_BACKUP_MS, backupDb, heartbeat, readBuildId, recordOutage } from './safety';
import { currentNight } from './services/state';

const clientDir = process.env.CLIENT_DIR ?? fileURLToPath(new URL('../../client/dist', import.meta.url));
const dataDir = process.env.DATA_DIR ?? join(process.cwd(), 'data');
const config: Config = {
  port: Number(process.env.PORT ?? 8080),
  host: process.env.HOST ?? '0.0.0.0',
  dataDir,
  mediaDir: process.env.MEDIA_DIR ?? join(process.cwd(), 'media'),
  secureCookies: process.env.SECURE_COOKIES === '1',
  buildId: readBuildId(clientDir),
  backupDir: process.env.BACKUP_DIR ?? join(dataDir, 'backups'),
};

// Live-update safety (see safety.ts): a copy before any schema change, and one on every start.
const db = openDb(join(config.dataDir, 'game-night.sqlite'), { backupDir: config.backupDir });
backupDb(db, config.backupDir!, 'startup');
const timeScale = parseTimeScale(process.env.ZS_TIME_SCALE);
// ZS_TIME_ANCHOR (test only): keep a scaled clock continuous across restarts (restart drills at test speed).
const anchor = Number(process.env.ZS_TIME_ANCHOR) || undefined;
const { app, ctx } = await buildApp({ db, config, logger: true, clientDir, now: scaledClock(timeScale, Date.now, anchor) });
if (timeScale !== 1) app.log.warn(`TEST MODE: ZS_TIME_SCALE=${timeScale}. The server clock runs ${timeScale}x real time. Do not use with a real night.`);
seedLibraryOnce(ctx, process.env.SAMPLE_LIBRARY ?? fileURLToPath(new URL('../../../assets/sample-library.json', import.meta.url)));
// Classic games with GM boards (Risk, …): added once, so existing installs get them too.
seedClassics(ctx, process.env.CLASSICS_LIBRARY ?? fileURLToPath(new URL('../../../assets/classics.json', import.meta.url)));
seedRulesOnce(ctx, process.env.HOUSE_RULES ?? fileURLToPath(new URL('../../../assets/house-rules.json', import.meta.url)));
loadBlocklist(process.env.NAME_BLOCKLIST ?? fileURLToPath(new URL('../../../assets/name-blocklist.txt', import.meta.url)));
// Downtime while a night was live (an update, a crash, a power cut) becomes a pause: nothing is lost from the clock.
const outage = recordOutage(ctx);
if (outage) app.log.warn(`Server was down ${Math.round(outage / 1000)} s during a live night; that time is excluded from the night clock.`);
const stop = startTickLoop(ctx, loopIntervalMs(timeScale));
// A copy of the database every few minutes while a night is running.
const autoBackup = setInterval(() => {
  try {
    const n = currentNight(ctx);
    if (n && (n.status === 'live' || n.status === 'paused')) backupDb(db, config.backupDir!, 'auto');
  } catch (e) {
    app.log.error(e, 'auto backup failed');
  }
}, AUTO_BACKUP_MS);
await app.listen({ port: config.port, host: config.host });

let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  // Tell every screen this is a restart (they show "updating" instead of an error), stamp the night, copy the database.
  try {
    ctx.bus.all('server:restarting', {});
  } catch {
    /* screens reconnect anyway */
  }
  stop();
  clearInterval(autoBackup);
  try {
    heartbeat(ctx, currentNight(ctx));
    backupDb(db, config.backupDir!, 'shutdown');
  } catch (e) {
    app.log.error(e, 'shutdown backup failed');
  }
  await new Promise((r) => setTimeout(r, 150)); // let the restart notice leave the building
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
