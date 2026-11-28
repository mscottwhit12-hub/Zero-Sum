/**
 * End-of-night awards (engine/src/awards.ts has the list). Bragging rights only: no gold.
 *  - The awards vote opens by itself at the start of the last quarter (Q4) and stays open awards.voteMinutes on the
 *    night clock, or until every active player has voted on every voted award. No self-votes; one vote per award
 *    (changeable while open). Who voted for whom is never shown to anyone, GMs included.
 *  - At opening, everyone's net worth is noted: The Jensen Huang suggestion = most gained since then.
 *  - GMs pick the GM awards, and break ties / fill voted awards nobody voted on (after the vote closes).
 *    A GM award with no pick uses its suggestion (Jensen Huang: biggest Q4 gain; JD's #1 Guy: a player named Seth).
 */
import { AWARDS, VOTE_AWARDS, awardDef, tallyAward } from '@gn/engine';
import { j } from '../db';
import { bad, conflict, notFound, type Ctx } from '../context';
import { audit } from './audit';
import { pushFeed } from './feed';
import type { GmAuth } from './gm';
import { computeNightState, currentNight, getNight, type NightRow, type NightState, type PlayerRow } from './state';

interface AwardNight {
  awards_open_nms: number | null;
  awards_closed: number;
  awards_base: string | null;
}
const awardNight = (ctx: Ctx, nightId: number) =>
  ctx.db.prepare('SELECT awards_open_nms, awards_closed, awards_base FROM night WHERE id = ?').get(nightId) as AwardNight | undefined;
const votesOf = (ctx: Ctx, nightId: number) =>
  (ctx.db.prepare('SELECT award_id, voter_id, target_id FROM award_vote WHERE night_id = ?').all(nightId) as { award_id: string; voter_id: number; target_id: number }[]).map((v) => ({
    awardId: v.award_id,
    voterId: v.voter_id,
    targetId: v.target_id,
  }));
const picksOf = (ctx: Ctx, nightId: number) =>
  new Map((ctx.db.prepare('SELECT award_id, player_id FROM award_pick WHERE night_id = ?').all(nightId) as { award_id: string; player_id: number | null }[]).map((p) => [p.award_id, p.player_id]));
const activeIds = (st: NightState) => st.players.filter((p) => p.left_at == null).map((p) => p.id);

/** Every active player has voted on every voted award (players with nobody else to vote for don't count). */
function everyoneVoted(ctx: Ctx, st: NightState) {
  const active = activeIds(st);
  if (active.length < 2) return true;
  const done = ctx.db.prepare('SELECT voter_id, COUNT(*) c FROM award_vote WHERE night_id = ? GROUP BY voter_id').all(st.night.id) as { voter_id: number; c: number }[];
  const full = new Set(done.filter((d) => d.c >= VOTE_AWARDS.length).map((d) => d.voter_id));
  return active.every((id) => full.has(id));
}

function close(ctx: Ctx, n: NightRow) {
  ctx.db.prepare('UPDATE night SET awards_closed = 1 WHERE id = ?').run(n.id);
  pushFeed(ctx, n.id, 'vote', 'feed.awards_closed', {});
  ctx.bus.all('awards:update', { open: false });
  ctx.bus.refresh(n.id);
}

/** Tick step (night live): open at the start of the last quarter; close at the time limit or once everyone voted. */
export function awardsStep(ctx: Ctx, n: NightRow) {
  const a = awardNight(ctx, n.id);
  if (!a || a.awards_closed) return;
  const st = computeNightState(ctx, n.id)!;
  if (a.awards_open_nms == null) {
    const last = st.quarters[st.quarters.length - 1];
    if (!last || st.nightMs < last.startMin * 60_000 || st.nightMs >= last.endMin * 60_000) return;
    const base = Object.fromEntries(st.standings.map((r) => [Number(r.playerId), r.netWorthH]));
    ctx.db.prepare('UPDATE night SET awards_open_nms = ?, awards_base = ? WHERE id = ?').run(Math.round(st.nightMs), j.str(base), n.id);
    pushFeed(ctx, n.id, 'vote', 'feed.awards_open', {});
    ctx.bus.all('awards:call', {});
    ctx.bus.refresh(n.id);
    return;
  }
  if (st.nightMs >= a.awards_open_nms + st.settings.awards.voteMinutes * 60_000 || everyoneVoted(ctx, st)) close(ctx, n);
}

/** Player: vote on one award (changeable while the vote is open). */
export function castAwardVote(ctx: Ctx, player: PlayerRow, awardId: unknown, targetId: unknown) {
  const st = computeNightState(ctx, player.night_id)!;
  if (st.night.status !== 'live') throw conflict('voting_paused', 'Voting is paused.');
  if (player.left_at != null) throw conflict('player_left');
  const a = awardNight(ctx, player.night_id);
  if (!a || a.awards_open_nms == null || a.awards_closed) throw conflict('awards_closed', 'The awards vote is closed.');
  if (typeof awardId !== 'string' || !VOTE_AWARDS.includes(awardId)) throw bad('bad_award');
  const target = st.players.find((p) => p.id === Number(targetId) && p.left_at == null);
  if (!target) throw bad('bad_target');
  if (target.id === player.id) throw bad('no_self_vote', "You can't vote for yourself.");
  ctx.db
    .prepare('INSERT INTO award_vote (night_id, award_id, voter_id, target_id, created_at) VALUES (?,?,?,?,?) ON CONFLICT (night_id, award_id, voter_id) DO UPDATE SET target_id = excluded.target_id, created_at = excluded.created_at')
    .run(player.night_id, awardId, player.id, target.id, ctx.now());
  if (everyoneVoted(ctx, st)) close(ctx, st.night);
  else ctx.bus.refresh(player.night_id);
  return { awardId, targetId: target.id };
}

/** What each award comes to right now. `needsGm`: a voted award with a tie or no votes and no GM pick yet. */
export function awardResults(ctx: Ctx, nightId: number) {
  const n = getNight(ctx, nightId);
  if (!n) throw notFound('no_night');
  const st = computeNightState(ctx, nightId)!;
  const a = awardNight(ctx, nightId)!;
  const votes = votesOf(ctx, nightId);
  const picks = picksOf(ctx, nightId);
  const nameOf = (id: number) => st.players.find((p) => p.id === id)?.display_name ?? '';
  const base = j.parse<Record<string, number>>(a.awards_base, {});
  // Jensen Huang: most net worth gained since the awards vote opened (start of Q4).
  const gains = a.awards_open_nms == null ? [] : st.standings.map((r) => ({ playerId: Number(r.playerId), gainH: r.netWorthH - (base[String(Number(r.playerId))] ?? r.netWorthH) })).sort((x, y) => y.gainH - x.gainH);
  const seth = st.players.find((p) => p.left_at == null && /^seth\b/i.test(p.display_name.trim()));
  const suggestion: Record<string, { playerId: number; why: string } | null> = {
    'jensen-huang': gains[0] && gains[0].gainH > 0 ? { playerId: gains[0].playerId, why: `+${(gains[0].gainH / 100).toFixed(2)} gold since Q4 began` } : null,
    'jd-guy': seth ? { playerId: seth.id, why: `${nameOf(seth.id)} is in tonight` } : null,
  };
  return AWARDS.filter((d) => d.kind !== 'trophy').map((d) => {
    const pick = picks.has(d.id) ? picks.get(d.id)! : undefined; // null = GM chose "not given"
    if (d.kind === 'vote') {
      const t = tallyAward(votes, d.id);
      const counts = [...t.counts].map(([playerId, c]) => ({ playerId, votes: c })).sort((x, y) => y.votes - x.votes || x.playerId - y.playerId);
      const decided = t.top.length === 1 ? t.top[0]! : null;
      const winner = pick !== undefined ? pick : decided;
      const needsGm = !!a.awards_closed && pick === undefined && decided == null ? (t.top.length > 1 ? 'tie' : 'none') : null;
      return { awardId: d.id, kind: d.kind, winner, votes: winner != null ? (t.counts.get(winner) ?? 0) : null, counts, tied: t.top.length > 1 ? t.top : [], needsGm, picked: pick !== undefined, suggestion: null };
    }
    const sug = suggestion[d.id] ?? null;
    const winner = pick !== undefined ? pick : (sug?.playerId ?? null);
    return { awardId: d.id, kind: d.kind, winner, votes: null, counts: [], tied: [], needsGm: winner == null && pick === undefined ? 'pick' : null, picked: pick !== undefined, suggestion: sug };
  });
}
export type AwardResult = ReturnType<typeof awardResults>[number];

/** GM: pick (or clear with playerId null = "not given"; `reset` removes the pick so the vote/suggestion counts again). */
export function pickAward(ctx: Ctx, actor: GmAuth, awardId: unknown, playerId: unknown, reset = false) {
  const n = currentNight(ctx);
  if (!n || n.status === 'archived' || n.recap_done) throw conflict('awards_locked', 'Awards are locked once the finale has played.');
  const def = typeof awardId === 'string' ? awardDef(awardId) : undefined;
  if (!def || def.kind === 'trophy') throw bad('bad_award');
  if (reset) {
    ctx.db.prepare('DELETE FROM award_pick WHERE night_id = ? AND award_id = ?').run(n.id, def.id);
  } else {
    const st = computeNightState(ctx, n.id)!;
    const target = playerId == null ? null : st.players.find((p) => p.id === Number(playerId));
    if (playerId != null && !target) throw bad('bad_target');
    if (def.kind === 'vote') {
      const a = awardNight(ctx, n.id)!;
      if (!a.awards_closed) throw conflict('vote_open', 'Wait for the vote to close.');
      const t = tallyAward(votesOf(ctx, n.id), def.id);
      if (t.top.length === 1) throw conflict('already_decided', 'The vote already decided this one.');
      if (target && t.top.length > 1 && !t.top.includes(target.id)) throw bad('not_tied', 'Pick one of the tied players.');
    }
    ctx.db
      .prepare('INSERT INTO award_pick (night_id, award_id, player_id, gm_id, created_at) VALUES (?,?,?,?,?) ON CONFLICT (night_id, award_id) DO UPDATE SET player_id = excluded.player_id, gm_id = excluded.gm_id, created_at = excluded.created_at')
      .run(n.id, def.id, target?.id ?? null, actor.gmId, ctx.now());
  }
  audit(ctx, { nightId: n.id, gmId: actor.gmId, action: 'awards.pick', entity: 'award', entityId: null, after: { awardId: def.id, playerId: reset ? 'reset' : (playerId ?? null) } });
  ctx.bus.gm('awards:update', {});
  ctx.bus.refresh(n.id);
  return { ok: true };
}

/** Player view: only while the vote is open or just closed; prompts by award id (the client has the words). */
export function awardsPlayerView(ctx: Ctx, st: NightState, playerId: number) {
  const a = awardNight(ctx, st.night.id);
  if (!a || a.awards_open_nms == null) return null;
  const mine = new Map(
    (ctx.db.prepare('SELECT award_id, target_id FROM award_vote WHERE night_id = ? AND voter_id = ?').all(st.night.id, playerId) as { award_id: string; target_id: number }[]).map((v) => [v.award_id, v.target_id]),
  );
  return {
    open: !a.awards_closed,
    endsNms: a.awards_open_nms + st.settings.awards.voteMinutes * 60_000,
    questions: VOTE_AWARDS.map((id) => ({ awardId: id, myTarget: mine.get(id) ?? null })),
  };
}

/** GM view: vote status and results (tallies per player, never who voted for whom). */
export function awardsGmView(ctx: Ctx, st: NightState) {
  const a = awardNight(ctx, st.night.id);
  if (!a) return null;
  const voters = (ctx.db.prepare('SELECT COUNT(DISTINCT voter_id) c FROM award_vote WHERE night_id = ?').get(st.night.id) as { c: number }).c;
  return {
    opened: a.awards_open_nms != null,
    open: a.awards_open_nms != null && !a.awards_closed,
    endsNms: a.awards_open_nms == null ? null : a.awards_open_nms + st.settings.awards.voteMinutes * 60_000,
    voters,
    eligible: activeIds(st).length,
    results: awardResults(ctx, st.night.id),
  };
}

/** Finale slides: one per award that has a winner (voted first, then GM awards). */
export function awardSlides(ctx: Ctx, nightId: number) {
  return awardResults(ctx, nightId)
    .filter((r) => r.winner != null)
    .map((r) => ({ id: 'award' as const, awardId: r.awardId, playerId: r.winner!, votes: r.kind === 'vote' ? r.votes : null }));
}

/** Award names a player won (for the statement and PDF): trophies by rank, then voted/GM awards. */
export function awardsWon(ctx: Ctx, nightId: number, playerId: number, rank: number | null): string[] {
  const won = rank != null && rank <= 3 ? [`gold-${rank}`] : [];
  for (const r of awardResults(ctx, nightId)) if (r.winner === playerId) won.push(r.awardId);
  return won;
}

/** For the End night prompt: awards still without a winner. */
export const awardsBlank = (ctx: Ctx, nightId: number) => awardResults(ctx, nightId).filter((r) => r.winner == null && !r.picked).map((r) => r.awardId);

