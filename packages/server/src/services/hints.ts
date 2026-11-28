/**
 * Tips: anonymous notes a GM writes by hand (Nov 28: no pool, no tiers, nothing automatic). They reach the phone's
 * Messages inbox. Sources: a GM sends one, or a challenge with a tip reward succeeds (written when it was sent).
 * Every grant is idempotent on (player, source, source_ref), so retries never double-send.
 */
import { bad, conflict, notFound, type Ctx } from '../context';
import { audit } from './audit';
import type { GmAuth } from './gm';
import { currentNight, nightMs, type NightRow, type PlayerRow } from './state';

export type HintSource = 'memo' | 'gm';
/** Longest tip a GM can write. */
export const TIP_MAX = 500;

interface GrantRow {
  id: number;
  player_id: number;
  hint_id: string;
  text: string | null;
  source: string;
  gm_id: number | null;
  night_ms: number;
  created_at: number;
  read_at: number | null;
}

/** A GM's tip text: trimmed, required, capped. */
export function tipText(v: unknown): string {
  const text = typeof v === 'string' ? v.trim().slice(0, TIP_MAX) : '';
  if (!text) throw bad('empty_tip', 'Write the tip first.');
  return text;
}

/** Delivers a tip if this (source, ref) hasn't reached this player yet. Returns the grant id, or null if already sent. */
export function grantHint(ctx: Ctx, n: NightRow, playerId: number, text: string, source: HintSource, ref: string, gmId: number | null = null): number | null {
  if (ctx.db.prepare('SELECT 1 FROM hint_grant WHERE night_id = ? AND player_id = ? AND source = ? AND source_ref = ?').get(n.id, playerId, source, ref)) return null;
  const r = ctx.db
    .prepare("INSERT INTO hint_grant (night_id, player_id, hint_id, tier, text, source, source_ref, cost_h, gm_id, night_ms, created_at) VALUES (?,?, 'gm', 'common', ?,?,?, 0, ?,?,?)")
    .run(n.id, playerId, text, source, ref, gmId, nightMs(ctx, n), ctx.now());
  const id = Number(r.lastInsertRowid);
  ctx.bus.player(playerId, 'hint:new', { id });
  return id;
}

export function readHint(ctx: Ctx, player: PlayerRow, id: number): void {
  const r = ctx.db.prepare('UPDATE hint_grant SET read_at = COALESCE(read_at, ?) WHERE id = ? AND player_id = ?').run(ctx.now(), id, player.id);
  if (!r.changes) throw notFound();
  ctx.bus.refresh(player.night_id);
}

/** Any GM (Master or sub-GM): send a tip they write. */
export function gmSendHint(ctx: Ctx, actor: GmAuth, input: { playerId?: unknown; text?: unknown }): { id: number } {
  const n = currentNight(ctx);
  if (!n || !['live', 'paused'].includes(n.status)) throw conflict('bad_night_state', 'Tips can be sent while the night is running.');
  const playerId = Number(input.playerId);
  if (!ctx.db.prepare('SELECT 1 FROM player WHERE id = ? AND night_id = ? AND left_at IS NULL').get(playerId, n.id)) throw notFound('player_not_found');
  const text = tipText(input.text);
  const count = (ctx.db.prepare("SELECT COUNT(*) c FROM hint_grant WHERE night_id = ? AND source = 'gm'").get(n.id) as { c: number }).c;
  const id = grantHint(ctx, n, playerId, text, 'gm', `gm:${count + 1}`, actor.gmId);
  if (id == null) throw conflict('try_again');
  audit(ctx, { nightId: n.id, gmId: actor.gmId, action: 'hint.send', entity: 'player', entityId: playerId, after: { text, grantId: id } });
  ctx.bus.refresh(n.id);
  return { id };
}

// ---------------------------------------------------------------- views

export function playerHints(ctx: Ctx, n: NightRow, playerId: number) {
  return (ctx.db.prepare('SELECT * FROM hint_grant WHERE night_id = ? AND player_id = ? ORDER BY id DESC').all(n.id, playerId) as GrantRow[]).map((g) => ({
    id: g.id,
    text: g.text ?? '',
    createdAt: g.created_at,
    read: g.read_at != null,
  }));
}

export function gmHintLog(ctx: Ctx, nightId: number) {
  return (ctx.db.prepare('SELECT * FROM hint_grant WHERE night_id = ? ORDER BY id DESC LIMIT 200').all(nightId) as GrantRow[]).map((g) => ({
    id: g.id,
    playerId: g.player_id,
    text: g.text ?? g.hint_id,
    source: g.source,
    gmId: g.gm_id,
    nightMs: g.night_ms,
    createdAt: g.created_at,
    read: g.read_at != null,
  }));
}
