import type { GmAuth } from '../services/gm';
import { castAwardVote, pickAward } from '../services/awards';
import { checkAttempts, noteAttempt } from '../auth/attempts';
import { controlFinale } from '../services/finaleControl';
import type { FastifyInstance } from 'fastify';
import { gmSendHint, readHint } from '../services/hints';
import { readGift, setHandicapOffset } from '../services/handicap';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { join as joinPath } from 'node:path';
import { HttpError, notFound, type Ctx } from '../context';
import { cancelRequest, decideRequest, join, joinInfo, requestRejoin, requestStatus } from '../services/join';
import { markLeft, overrideTicker, playerFromDevice } from '../services/players';
import { priceSeries } from '../services/market';
import { playerBuy, playerCover, playerSell, playerShort } from '../services/trading';
import { castBallot, openVoteEarly } from '../services/votes';
import { haltSecurity, logReroll, recordMood, relistSecurity, sendNotification, setOffset } from '../services/field';
import { createRule, deleteRule, listRules, updateRule } from '../services/rules';
import { addProp, assignSeat, clearSeats, createTable, deleteProp, deleteTable, updateProp, updateTable } from '../services/seating';
import { createClaim, decideClaim, getBoard, saveBoard, setBoardSettings } from '../services/boards';
import { chatMessages, gmChatMessages, gmChats, markChatRead, myChats, reactChat, sendChat, startChat, useWiretap } from '../services/chat';
import { musicAction, setAudioSettings } from '../services/music';
import { AMBIENT_MAX_MB, deleteSound, listSounds, parseRange, playSound, soundFileMime, updateSound, uploadSound, uploadSoundStream } from '../services/sounds';
import { PACK_MAX_MB, importSoundPack } from '../services/soundPack';
import { minterGet, minterSync } from '../services/minter';
import { answerOverrun, dismissPrompt } from '../services/prompts';
import { statement } from '../services/recap';
import { nightSummaryPdf, statementPdf } from '../services/pdf';
import { nightSummary, playerCards } from '../services/nightReport';
import { zip } from '../services/zip';
import { getNight, type PlayerRow } from '../services/state';
import { CSV_KINDS, exportNightCsv, exportNightJson, listNights } from '../services/exports';
import { replayFinale, skipFinale } from '../services/night';
import { createChallenge, decideProposal, readChallenge, reassignChallenge, resolveChallenge, respondChallenge, usePeek, claimChallenge, notYetChallenge } from '../services/espionage';
import { audit, auditNames, auditTail } from '../services/audit';
import {
  createSubGm,
  deactivateSubGm,
  listGms,
  listOwnSessions,
  login,
  logout,
  needsSetup,
  setDeviceType,
  setSessionPaused,
  setupMaster,
  unlockWithPin,
} from '../services/gm';
import { addAdjustment, applyNightAction, createNight, updateNightInfo, updateSettings, type NightAction } from '../services/night';
import { computeNightState, currentNight } from '../services/state';
import { gmView, publicView, subGmView } from '../services/views';
import { acceptBet, cancelBet, offerBet, voidBet } from '../services/betting';
import { GM_COOKIE } from '../sockets';
import { requireGm } from './guard';
import {
  createLibraryGame,
  deleteLibraryGame,
  exportPack,
  importPack,
  listLibrary,
  updateLibraryGame,
} from '../services/library';
import {
  cancelGame,
  correctResult,
  getGame,
  leaderTap,
  enterScores,
  scheduleGame,
  startGame,
  submitResult,
  suggestedHours,
  updateScheduledGame,
} from '../services/games';

type Body = Record<string, unknown>;
/** User-facing text (copy/en.json) for server-rendered output such as the PDF statement. */
const COPY = JSON.parse(readFileSync(new URL('../../../../copy/en.json', import.meta.url), 'utf8')) as {
  brand: { company: string; tagline: string };
  achievements: Record<string, { name: string }>;
  awards: Record<string, { name: string }>;
};
const NIGHT_ACTIONS: Record<string, NightAction> = {
  'open-joins': 'openJoins',
  start: 'start',
  pause: 'pause',
  resume: 'resume',
  'close-trading': 'closeTrading',
  end: 'end',
  archive: 'archive',
};

export function registerRoutes(app: FastifyInstance, ctx: Ctx) {
  const cookieOpts = { path: '/', httpOnly: true, sameSite: 'lax' as const, secure: ctx.config.secureCookies }; // no maxAge: a session cookie, so the GM signs in again after closing the browser
  const body = (b: unknown) => (b ?? {}) as Body;

  app.get('/api/health', async () => ({ ok: true, time: ctx.now() }));

  // ---- first run
  app.get('/api/setup/status', async () => ({ needsSetup: needsSetup(ctx) }));
  app.post('/api/setup', async (req, reply) => {
    const b = body(req.body);
    setupMaster(ctx, { name: b.name, password: b.password, pin: b.pin });
    const { token, auth } = login(ctx, { name: b.name, password: b.password, deviceType: b.deviceType ?? 'laptop' });
    reply.setCookie(GM_COOKIE, token, cookieOpts);
    return { gm: { name: auth.name, role: auth.role, deviceType: auth.deviceType } };
  });

  // ---- GM auth & devices
  app.post('/api/gm/login', async (req, reply) => {
    const b = body(req.body);
    // Brake guessing: per name from this address, and per address overall (someone trying many names).
    const keys = [`login:${req.ip}:${String(b.name ?? '').trim().toLowerCase()}`, `login-ip:${req.ip}`];
    for (const k of keys) checkAttempts(ctx, k);
    let r: ReturnType<typeof login>;
    try {
      r = login(ctx, { name: b.name, password: b.password, deviceType: b.deviceType });
    } catch (e) {
      if (e instanceof HttpError && e.code === 'bad_credentials') for (const k of keys) noteAttempt(ctx, k, false);
      throw e;
    }
    for (const k of keys) noteAttempt(ctx, k, true);
    const { token, auth } = r;
    reply.setCookie(GM_COOKIE, token, cookieOpts);
    return { gm: { name: auth.name, role: auth.role, deviceType: auth.deviceType } };
  });
  app.post('/api/gm/logout', async (req, reply) => {
    logout(ctx, requireGm(ctx, req, { allowPaused: true }));
    reply.clearCookie(GM_COOKIE, { path: '/' });
    return { ok: true };
  });
  app.get('/api/gm/me', async (req) => {
    const a = requireGm(ctx, req, { allowPaused: true });
    return { gm: { id: a.gmId, name: a.name, role: a.role, deviceType: a.deviceType, paused: a.paused, sessionId: a.sessionId } };
  });
  app.post('/api/gm/device-type', async (req) => {
    setDeviceType(ctx, requireGm(ctx, req), body(req.body).deviceType);
    return { ok: true };
  });
  app.get('/api/gm/sessions', async (req) => ({ sessions: listOwnSessions(ctx, requireGm(ctx, req)) }));
  app.post<{ Params: { id: string } }>('/api/gm/sessions/:id/pause', async (req) => {
    setSessionPaused(ctx, requireGm(ctx, req), Number(req.params.id), true);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/gm/sessions/:id/resume', async (req) => {
    setSessionPaused(ctx, requireGm(ctx, req), Number(req.params.id), false);
    return { ok: true };
  });
  app.post('/api/gm/unlock', async (req) => {
    const auth = requireGm(ctx, req, { allowPaused: true });
    const key = `pin:${auth.gmId}`; // per GM, so another device of theirs can't be used to keep guessing
    checkAttempts(ctx, key);
    try {
      unlockWithPin(ctx, auth, body(req.body).pin);
    } catch (e) {
      if (e instanceof HttpError && e.code === 'bad_pin') noteAttempt(ctx, key, false);
      throw e;
    }
    noteAttempt(ctx, key, true);
    return { ok: true };
  });
  app.get('/api/gm/gms', async (req) => ({ gms: (requireGm(ctx, req), listGms(ctx)) }));
  app.post('/api/gm/gms', async (req) => {
    const b = body(req.body);
    return { id: createSubGm(ctx, requireGm(ctx, req, { master: true }), { name: b.name, password: b.password, pin: b.pin }) };
  });
  app.delete<{ Params: { id: string } }>('/api/gm/gms/:id', async (req) => {
    deactivateSubGm(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id));
    return { ok: true };
  });
  app.get<{ Querystring: { limit?: string } }>('/api/gm/audit', async (req) => {
    requireGm(ctx, req, { master: true });
    return { entries: auditTail(ctx, Math.min(500, Number(req.query.limit ?? 100))), names: auditNames(ctx) };
  });

  // ---- night
  app.get('/api/night', async (req) => {
    const n = currentNight(ctx);
    if (!n) return { night: null };
    const st = computeNightState(ctx, n.id)!;
    let gm: GmAuth | null = null;
    try {
      gm = requireGm(ctx, req);
    } catch {
      /* public */
    }
    if (!gm) return publicView(ctx, st);
    return gm.role === 'master' ? gmView(ctx, st) : subGmView(gmView(ctx, st));
  });
  app.post('/api/nights', async (req) => {
    const b = body(req.body);
    const n = createNight(ctx, requireGm(ctx, req, { master: true }), { name: b.name, date: b.date, lengthMinutes: b.lengthMinutes, settings: b.settings });
    return { id: n.id, status: n.status };
  });
  app.patch('/api/night', async (req) => {
    const b = body(req.body);
    const n = updateNightInfo(ctx, requireGm(ctx, req, { master: true }), { name: b.name, lengthMinutes: b.lengthMinutes });
    return { id: n.id, name: n.name, lengthMinutes: n.length_minutes };
  });
  app.post<{ Params: { action: string } }>('/api/night/:action', async (req, reply) => {
    const action = NIGHT_ACTIONS[req.params.action];
    if (!action) return reply.code(404).send({ error: 'not_found' });
    const n = applyNightAction(ctx, requireGm(ctx, req, { master: true }), action, { pauseMinutes: body(req.body).minutes });
    return { status: n.status, tradingClosed: !!n.trading_closed };
  });
  app.patch('/api/night/settings', async (req) => {
    updateSettings(ctx, requireGm(ctx, req, { master: true }), req.body);
    const n = currentNight(ctx)!;
    return gmView(ctx, computeNightState(ctx, n.id)!).gm.settings;
  });
  app.post('/api/night/adjustments', async (req) => {
    const b = body(req.body);
    return addAdjustment(ctx, requireGm(ctx, req, { master: true }), { playerId: b.playerId, gold: b.gold, reason: b.reason });
  });
}


// ---------------------------------------------------------------- library, schedule, games
export function registerGameRoutes(app: FastifyInstance, ctx: Ctx) {
  type Id = { Params: { id: string } };
  const b = (x: unknown) => (x ?? {}) as Record<string, unknown>;

  // Library (setup → Master; anyone GM can read)
  app.get('/api/library', async (req) => (requireGm(ctx, req), { games: listLibrary(ctx) }));
  app.post('/api/library', async (req) => ({ game: createLibraryGame(ctx, requireGm(ctx, req, { master: true }), b(req.body) as never) }));
  app.patch<Id>('/api/library/:id', async (req) => ({ game: updateLibraryGame(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), b(req.body) as never) }));
  app.delete<Id>('/api/library/:id', async (req) => {
    deleteLibraryGame(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id));
    return { ok: true };
  });
  app.get('/api/library/export', async (req, reply) => {
    requireGm(ctx, req);
    reply.header('content-disposition', 'attachment; filename="game-pack.json"');
    return exportPack(ctx);
  });
  app.post('/api/library/import', async (req) => importPack(ctx, requireGm(ctx, req, { master: true }), req.body));

  // Schedule (Master)
  app.post('/api/games', async (req) => ({ game: scheduleGame(ctx, requireGm(ctx, req, { master: true }), b(req.body)) }));
  app.patch<Id>('/api/games/:id', async (req) => ({ game: updateScheduledGame(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), b(req.body)) }));
  app.post<Id>('/api/games/:id/cancel', async (req) => {
    cancelGame(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id));
    return { ok: true };
  });

  // Field actions (Master or Sub)
  app.post<Id>('/api/games/:id/start', async (req) => ({ game: startGame(ctx, requireGm(ctx, req), Number(req.params.id), b(req.body)) }));
  app.get<Id>('/api/games/:id/prefill', async (req) => {
    requireGm(ctx, req);
    const g = getGame(ctx, Number(req.params.id));
    return { suggestedHours: suggestedHours(ctx, g) ?? g.planned_duration_hours ?? 1 };
  });
  app.post<Id>('/api/games/:id/result', async (req) => {
    const x = b(req.body);
    return submitResult(ctx, requireGm(ctx, req), Number(req.params.id), { participants: x.participants, actualHours: x.actualHours, coopWon: x.coopWon });
  });
  app.post<Id>('/api/games/:id/correct', async (req) => {
    const x = b(req.body);
    return correctResult(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), { participants: x.participants, actualHours: x.actualHours, coopWon: x.coopWon });
  });
  app.post<Id>('/api/games/:id/leader', async (req) => leaderTap(ctx, requireGm(ctx, req), Number(req.params.id), b(req.body).playerId));
  app.post<Id>('/api/games/:id/scores', async (req) => enterScores(ctx, requireGm(ctx, req), Number(req.params.id), b(req.body)));
}

// ---------------------------------------------------------------- players: join, devices, trading
export function registerPlayerRoutes(app: FastifyInstance, ctx: Ctx) {
  type Id = { Params: { id: string } };
  const b = (x: unknown) => (x ?? {}) as Record<string, unknown>;
  const device = (req: { headers: Record<string, unknown> }) => {
    const p = playerFromDevice(ctx, req.headers['x-device-token'] as string | undefined);
    if (!p) throw new HttpError(401, 'unknown_device');
    return p;
  };

  // Public join flow
  app.get('/api/join', async () => joinInfo(ctx));
  app.post('/api/join', async (req) => {
    const x = b(req.body);
    const r = join(ctx, { displayName: x.displayName, ticker: x.ticker, color: x.color, avatarData: x.avatarData, phoneId: x.phoneId });
    return { deviceToken: r.deviceToken, pending: r.pending, playerId: r.player?.id ?? null };
  });
  app.post('/api/join/rejoin', async (req) => requestRejoin(ctx, b(req.body).playerId, b(req.body).phoneId));
  app.get('/api/join/status', async (req) => requestStatus(ctx, req.headers['x-device-token']));
  app.post('/api/join/cancel', async (req) => cancelRequest(ctx, req.headers['x-device-token']));

  // Player (device token)
  app.get('/api/me', async (req) => {
    const p = device(req);
    return { player: { id: p.id, displayName: p.display_name, ticker: p.ticker } };
  });
  // Chart history for one stock (device auth): ?minutes=10|30|60|120|240|480, or omit for the whole night.
  app.get<Id & { Querystring: { minutes?: string } }>('/api/market/:id/history', async (req) => {
    const p = device(req);
    const m = req.query.minutes;
    return priceSeries(ctx, p.night_id, req.params.id, m === undefined || m === '' || m === 'all' ? null : Number(m));
  });
  // The same series for the GM Market screen's stock detail.
  app.get<Id & { Querystring: { minutes?: string } }>('/api/gm/market/:id/history', async (req) => {
    requireGm(ctx, req);
    const n = currentNight(ctx);
    if (!n) throw notFound('no_night');
    const m = req.query.minutes;
    return priceSeries(ctx, n.id, req.params.id, m === undefined || m === '' || m === 'all' ? null : Number(m));
  });
  app.post('/api/trade/buy', async (req) => playerBuy(ctx, device(req), { securityId: b(req.body).securityId, gold: b(req.body).gold }));
  app.post('/api/trade/sell', async (req) => playerSell(ctx, device(req), { securityId: b(req.body).securityId, shares: b(req.body).shares }));
  app.post('/api/trade/short', async (req) => playerShort(ctx, device(req), { securityId: b(req.body).securityId, gold: b(req.body).gold }));
  app.post('/api/trade/cover', async (req) => playerCover(ctx, device(req), { securityId: b(req.body).securityId, shares: b(req.body).shares }));
  app.post<Id>('/api/me/messages/:id/read', async (req) => {
    const p = device(req);
    const row = ctx.db.prepare('SELECT read_by FROM notification WHERE id = ? AND night_id = ?').get(Number(req.params.id), p.night_id) as { read_by: string } | undefined;
    if (!row) return { ok: false };
    const read = new Set(JSON.parse(row.read_by) as number[]);
    read.add(p.id);
    ctx.db.prepare('UPDATE notification SET read_by = ? WHERE id = ?').run(JSON.stringify([...read]), Number(req.params.id));
    ctx.bus.refresh(p.night_id);
    return { ok: true };
  });

  // Avatars (stored under DATA_DIR/uploads/avatars)
  app.get<{ Params: { file: string } }>('/uploads/avatars/:file', async (req, reply) => {
    const f = req.params.file;
    if (!/^[a-f0-9]{24}\.(png|jpg|webp)$/.test(f)) return reply.code(404).send();
    try {
      const data = readFileSync(joinPath(ctx.config.dataDir, 'uploads', 'avatars', f));
      const type = f.endsWith('.png') ? 'image/png' : f.endsWith('.jpg') ? 'image/jpeg' : 'image/webp';
      return reply.header('content-type', type).header('cache-control', 'public, max-age=31536000, immutable').send(data);
    } catch {
      return reply.code(404).send();
    }
  });

  // GM: approvals (field action), player management (Master)
  app.post<Id>('/api/requests/:id/approve', async (req) => decideRequest(ctx, requireGm(ctx, req), Number(req.params.id), true));
  app.post<Id>('/api/requests/:id/deny', async (req) => decideRequest(ctx, requireGm(ctx, req), Number(req.params.id), false));
  app.post<Id>('/api/players/:id/leave', async (req) => {
    markLeft(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), b(req.body).left !== false);
    return { ok: true };
  });
  app.patch<Id>('/api/players/:id', async (req) => {
    overrideTicker(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), b(req.body).ticker);
    return { ok: true };
  });

  // Phase 6 — player actions
  app.post('/api/vote', async (req) => castBallot(ctx, device(req), b(req.body).targetId));
  app.post('/api/me/bets', async (req) => offerBet(ctx, device(req), b(req.body) as never));
  app.post<Id>('/api/me/bets/:id/accept', async (req) => acceptBet(ctx, device(req), Number(req.params.id)));
  app.post<Id>('/api/me/bets/:id/cancel', async (req) => cancelBet(ctx, device(req), Number(req.params.id)));
  app.post<Id>('/api/bets/:id/void', async (req) => voidBet(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), b(req.body).reason));
  app.post<Id>('/api/me/challenges/:id/read', async (req) => readChallenge(ctx, device(req), Number(req.params.id)));
  app.post<Id>('/api/me/tips/:id/read', async (req) => (readHint(ctx, device(req), Number(req.params.id)), { ok: true }));
  app.post<Id>('/api/me/gifts/:id/read', async (req) => {
    const p = device(req);
    readGift(ctx, p.id, p.night_id, Number(req.params.id));
    return { ok: true };
  });
  app.post<Id>('/api/me/challenges/:id/respond', async (req) => respondChallenge(ctx, device(req), Number(req.params.id), b(req.body).accept === true));
  app.post('/api/me/awards/vote', async (req) => castAwardVote(ctx, device(req), b(req.body).awardId, b(req.body).targetId));
  app.post('/api/awards/pick', async (req) => pickAward(ctx, requireGm(ctx, req, { master: true }), b(req.body).awardId, b(req.body).playerId ?? null, b(req.body).reset === true));
  app.post<Id>('/api/me/challenges/:id/claim', async (req) => claimChallenge(ctx, device(req), Number(req.params.id), b(req.body).note));
  // Player chat (device auth) + wiretap reward
  app.get('/api/me/chats', async (req) => ({ chats: myChats(ctx, device(req)) }));
  app.post('/api/me/chats', async (req) => ({ chat: startChat(ctx, device(req), b(req.body)) }));
  app.get<Id & { Querystring: { before?: string } }>('/api/me/chats/:id', async (req) => chatMessages(ctx, device(req), Number(req.params.id), req.query.before));
  app.post<Id>('/api/me/chats/:id/messages', async (req) => ({ message: sendChat(ctx, device(req), Number(req.params.id), b(req.body)) }));
  app.post<Id>('/api/me/chats/:id/read', async (req) => markChatRead(ctx, device(req), Number(req.params.id), b(req.body).upTo));
  app.post<{ Params: { id: string; msg: string } }>('/api/me/chats/:id/messages/:msg/react', async (req) => reactChat(ctx, device(req), Number(req.params.id), Number(req.params.msg), b(req.body).emoji));
  app.post<Id>('/api/me/challenges/:id/wiretap', async (req) => useWiretap(ctx, device(req), Number(req.params.id), b(req.body)));
  app.get('/api/gm/chats', async (req) => {
    requireGm(ctx, req);
    const n = currentNight(ctx);
    return { chats: n ? gmChats(ctx, n.id) : [] };
  });
  app.get<Id & { Querystring: { before?: string } }>('/api/gm/chats/:id', async (req) => {
    requireGm(ctx, req);
    const n = currentNight(ctx);
    return gmChatMessages(ctx, n?.id ?? -1, Number(req.params.id), req.query.before);
  });
  app.post<Id>('/api/me/challenges/:id/peek', async (req) => usePeek(ctx, device(req), Number(req.params.id), b(req.body).targetPlayerId));

  // Phase 6 — GM field actions (any GM) and Master-only market offset
  app.post('/api/mood', async (req) => recordMood(ctx, requireGm(ctx, req), b(req.body) as never));
  app.post('/api/rerolls', async (req) => logReroll(ctx, requireGm(ctx, req), b(req.body) as never));
  app.post('/api/notifications', async (req) => sendNotification(ctx, requireGm(ctx, req, { master: true }), b(req.body) as never));
  app.post<Id>('/api/securities/:id/halt', async (req) => haltSecurity(ctx, requireGm(ctx, req, { master: true }), decodeURIComponent(req.params.id)));
  app.post<Id>('/api/securities/:id/relist', async (req) => relistSecurity(ctx, requireGm(ctx, req, { master: true }), decodeURIComponent(req.params.id)));
  app.patch<Id>('/api/securities/:id/offset', async (req) => setOffset(ctx, requireGm(ctx, req, { master: true }), decodeURIComponent(req.params.id), b(req.body).offset));
  app.post('/api/challenges', async (req) => createChallenge(ctx, requireGm(ctx, req), b(req.body) as never));
  // Any GM writes and sends a tip (Nov 28: sub-GMs too).
  app.post('/api/tips', async (req) => gmSendHint(ctx, requireGm(ctx, req), b(req.body)));
  app.patch<Id>('/api/handicap/:id', async (req) => setHandicapOffset(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), b(req.body)));
  // A sub-GM's challenge offer: the Master sends it as written or declines it.
  app.post<Id>('/api/challenges/proposals/:id/decide', async (req) => decideProposal(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), b(req.body).approve === true));
  app.post<Id>('/api/challenges/:id/reassign', async (req) => reassignChallenge(ctx, requireGm(ctx, req), Number(req.params.id), b(req.body).playerId));
  app.post<Id>('/api/challenges/:id/resolve', async (req) => resolveChallenge(ctx, requireGm(ctx, req), Number(req.params.id), b(req.body).success === true));
  app.post<Id>('/api/challenges/:id/not-yet', async (req) => notYetChallenge(ctx, requireGm(ctx, req), Number(req.params.id)));

  // Phase 7 — rulebook (read: anyone; edit: Master)
  app.get('/api/rules', async () => ({ rules: listRules(ctx) }));
  app.post('/api/rules', async (req) => createRule(ctx, requireGm(ctx, req, { master: true }), b(req.body)));
  app.patch<Id>('/api/rules/:id', async (req) => updateRule(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), b(req.body)));
  app.delete<Id>('/api/rules/:id', async (req) => deleteRule(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id)));

  // Per-game GM boards (any GM plays a board; settings are Master only)
  app.get<Id>('/api/games/:id/board', async (req) => getBoard(ctx, requireGm(ctx, req), Number(req.params.id)));
  app.post<Id>('/api/games/:id/claims', async (req) => ({ claim: createClaim(ctx, device(req), Number(req.params.id), b(req.body)) }));
  app.post<Id>('/api/claims/:id/decide', async (req) => ({ claim: decideClaim(ctx, requireGm(ctx, req), Number(req.params.id), b(req.body).approve === true) }));
  app.put<Id>('/api/games/:id/board', async (req) => saveBoard(ctx, requireGm(ctx, req), Number(req.params.id), b(req.body)));
  app.patch<{ Params: { key: string } }>('/api/boards/:key/settings', async (req) => ({ settings: setBoardSettings(ctx, requireGm(ctx, req, { master: true }), req.params.key, b(req.body)) }));

  // Phase 7 — seating (Master; GM + TV only)
  app.post('/api/tables', async (req) => createTable(ctx, requireGm(ctx, req, { master: true }), b(req.body)));
  app.patch<Id>('/api/tables/:id', async (req) => updateTable(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), b(req.body)));
  app.delete<Id>('/api/tables/:id', async (req) => deleteTable(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id)));
  app.post<Id>('/api/tables/:id/props', async (req) => addProp(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), b(req.body)));
  app.patch<Id>('/api/props/:id', async (req) => updateProp(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), b(req.body)));
  app.delete<Id>('/api/props/:id', async (req) => deleteProp(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id)));
  app.post<Id>('/api/tables/:id/seat', async (req) => assignSeat(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), b(req.body)));
  app.post('/api/seats/clear', async (req) => clearSeats(ctx, requireGm(ctx, req, { master: true })));

  // Phase 7 — sounds (upload: Master; soundboard: any GM). Files are local (MEDIA_DIR/sounds).
  app.get('/api/sounds', async (req) => (requireGm(ctx, req), { sounds: listSounds(ctx) }));
  app.post('/api/sounds', { bodyLimit: 42 * 1024 * 1024 }, async (req) => uploadSound(ctx, requireGm(ctx, req, { master: true }), b(req.body)));
  // Big files (music up to AMBIENT_MAX_MB): the raw audio as the request body, details in the query string, streamed to disk.
  app.addContentTypeParser(/^audio\/[\w.+-]+/, (_req, payload, done) => done(null, payload));
  app.post('/api/sounds/file', { bodyLimit: (AMBIENT_MAX_MB + 8) * 1024 * 1024 }, async (req) =>
    uploadSoundStream(ctx, requireGm(ctx, req, { master: true }), (req.query ?? {}) as Record<string, unknown>, req.headers['content-type'], req.body as NodeJS.ReadableStream),
  );
  app.delete<Id>('/api/sounds/:id', async (req) => deleteSound(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id)));
  app.patch<Id>('/api/sounds/:id', async (req) => updateSound(ctx, requireGm(ctx, req, { master: true }), Number(req.params.id), b(req.body)));
  // Sound pack: the raw zip as the request body (a zip of audio + manifest.json). Master only.
  app.addContentTypeParser('application/zip', { parseAs: 'buffer', bodyLimit: PACK_MAX_MB * 1024 * 1024 }, (_req, body, done) => done(null, body));
  app.post('/api/sounds/pack', { bodyLimit: PACK_MAX_MB * 1024 * 1024 }, async (req) => importSoundPack(ctx, requireGm(ctx, req, { master: true }), req.body));
  // Music (tag-driven background tracks on the TV) and its audio settings: Master only.
  app.post('/api/music', async (req) => musicAction(ctx, requireGm(ctx, req, { master: true }), b(req.body)));
  app.put('/api/audio/settings', async (req) => setAudioSettings(ctx, requireGm(ctx, req, { master: true }), b(req.body)));
  app.post('/api/sounds/play', async (req) => playSound(ctx, requireGm(ctx, req), b(req.body)));
  // Sound files, with HTTP Range support (Safari needs it; it also lets long tracks start, seek and loop without a full download).
  app.get<{ Params: { file: string } }>('/media/sounds/:file', async (req, reply) => {
    const f = req.params.file;
    if (!/^[a-f0-9]{24}\.(mp3|ogg|wav|m4a|flac)$/.test(f)) return reply.code(404).send();
    const mime = soundFileMime(ctx, f);
    if (!mime) return reply.code(404).send();
    const path = joinPath(ctx.config.mediaDir, 'sounds', f);
    let size: number;
    try {
      size = statSync(path).size;
    } catch {
      return reply.code(404).send();
    }
    reply.header('content-type', mime).header('cache-control', 'public, max-age=31536000, immutable').header('accept-ranges', 'bytes');
    const range = parseRange(req.headers.range, size);
    if (range === 'invalid') return reply.code(416).header('content-range', `bytes */${size}`).send();
    if (range) {
      return reply
        .code(206)
        .header('content-range', `bytes ${range.start}-${range.end}/${size}`)
        .header('content-length', range.end - range.start + 1)
        .send(createReadStream(path, { start: range.start, end: range.end }));
    }
    return reply.header('content-length', size).send(createReadStream(path));
  });

  // Phase 7 — NFT Minter (player device; fun only)
  app.get('/api/minter', async (req) => minterGet(ctx, device(req)));
  app.post('/api/minter/sync', async (req) => minterSync(ctx, device(req), b(req.body)));

  // Phase 8 — prompts, finale, statements, exports, archive
  app.post('/api/night/prompts/dismiss', async (req) => dismissPrompt(ctx, requireGm(ctx, req), b(req.body).prompt));
  app.post('/api/night/vote-early', async (req) => {
    const gm = requireGm(ctx, req);
    const n = currentNight(ctx);
    if (!n) throw notFound('no_night');
    const r = openVoteEarly(ctx, n);
    audit(ctx, { nightId: n.id, gmId: gm.gmId, action: 'vote.open_early', entity: 'vote', entityId: r.quarter, after: r });
    return r;
  });
  app.post('/api/night/overrun', async (req) => answerOverrun(ctx, requireGm(ctx, req, { master: true }), b(req.body)));
  app.post('/api/night/finale/skip', async (req) => skipFinale(ctx, requireGm(ctx, req, { master: true })));
  app.post('/api/night/finale/replay', async (req) => replayFinale(ctx, requireGm(ctx, req, { master: true })));
  app.post('/api/night/finale/control', async (req) => controlFinale(ctx, requireGm(ctx, req, { master: true }), b(req.body).action));
  app.get('/api/me/statement', async (req) => statement(ctx, device(req)));
  app.get('/api/me/statement.pdf', async (req, reply) => {
    const s = statement(ctx, device(req));
    const pdf = await statementPdf(s, { firm: COPY.brand.company, title: 'Final Account Statement', footer: COPY.brand.tagline }, (type) => COPY.achievements[type]?.name ?? type, (id) => COPY.awards[id]?.name ?? id);
    const file = `statement-${s.night.date}-${s.player.ticker}.pdf`;
    return reply.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="${file}"`).send(pdf);
  });
  // Shareable image cards (SVG; the phone turns them into PNGs to save).
  app.get<{ Params: { n: string } }>('/api/me/cards/:n', async (req, reply) => {
    const s = statement(ctx, device(req));
    const i = Number(req.params.n.replace(/\.svg$/, '')) - 1;
    const svg = playerCards(s, s.stats, COPY.brand.company)[i];
    if (!svg) return reply.code(404).send({ error: 'not_found' });
    return reply.header('content-type', 'image/svg+xml').header('cache-control', 'no-store').send(svg);
  });
  // GM end-of-night package: every player's statement PDF and cards, the night summary, and the data exports.
  app.get<{ Querystring: { night?: string } }>('/api/export/package.zip', async (req, reply) => {
    const gm = requireGm(ctx, req, { master: true });
    const data = exportNightJson(ctx, gm, req.query.night);
    const n = getNight(ctx, data.night.id)!;
    if (!['ended', 'archived'].includes(n.status)) return reply.code(409).send({ error: 'night_not_over', message: 'The package is ready after the night ends.' });
    const base = `${data.night.date}-${data.night.name.replace(/[^\w-]+/g, '_')}`;
    const files: { name: string; data: Buffer | string }[] = [];
    const titles: { name: string; title: string }[] = [];
    for (const p of ctx.db.prepare('SELECT * FROM player WHERE night_id = ? ORDER BY id').all(n.id) as PlayerRow[]) {
      const s = statement(ctx, p);
      titles.push({ name: p.display_name, title: s.stats.title });
      const who = `${p.ticker}-${p.display_name.replace(/[^\w-]+/g, '_')}`;
      files.push({ name: `players/${who}/statement.pdf`, data: await statementPdf(s, { firm: COPY.brand.company, title: 'Final Account Statement', footer: COPY.brand.tagline }, (type) => COPY.achievements[type]?.name ?? type, (id) => COPY.awards[id]?.name ?? id) });
      playerCards(s, s.stats, COPY.brand.company).forEach((svg, i) => files.push({ name: `players/${who}/card-${i + 1}.svg`, data: svg }));
    }
    files.unshift({ name: 'night-summary.pdf', data: await nightSummaryPdf(nightSummary(ctx, n), titles, { firm: COPY.brand.company }) });
    files.push({ name: 'data/night.json', data: JSON.stringify(data, null, 2) });
    for (const k of CSV_KINDS) {
      const r = exportNightCsv(ctx, gm, k, n.id);
      files.push({ name: `data/${r.name}`, data: '\uFEFF' + r.csv });
    }
    return reply.header('content-type', 'application/zip').header('content-disposition', `attachment; filename="${base}-package.zip"`).send(zip(files));
  });
  app.get('/api/nights', async (req) => ({ nights: listNights(ctx, requireGm(ctx, req)) }));
  app.get<{ Querystring: { night?: string } }>('/api/export/night.json', async (req, reply) => {
    const data = exportNightJson(ctx, requireGm(ctx, req, { master: true }), req.query.night);
    const file = `${data.night.date}-${data.night.name.replace(/[^\w-]+/g, '_')}.json`;
    return reply.header('content-type', 'application/json').header('content-disposition', `attachment; filename="${file}"`).send(JSON.stringify(data, null, 2));
  });
  app.get<{ Params: { kind: string }; Querystring: { night?: string } }>('/api/export/:kind.csv', async (req, reply) => {
    if (!(CSV_KINDS as readonly string[]).includes(req.params.kind)) return reply.code(404).send({ error: 'not_found' });
    const r = exportNightCsv(ctx, requireGm(ctx, req, { master: true }), req.params.kind, req.query.night);
    return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${r.name}"`).send('\uFEFF' + r.csv);
  });
}
