/**
 * Sound effects catalogue (data only; the sounds themselves are synthesized in the browser, `client/src/shared/sfx.ts`).
 *  - EVENT_SOUNDS: played on the TV when something happens (most follow a public feed entry). Each can be switched off
 *    or replaced by an uploaded file (a sound of kind 'cue' with theme = the event id) in GM → Sounds.
 *  - BOARD_SOUNDS: built-in Soundboard buttons (any GM taps one; it plays on the TV).
 *  - PHONE_SOUNDS: each phone's own events, only while the app is open on screen (the phone has a Sound switch).
 * Ids are stable: they are stored in settings and in uploaded cue sounds.
 */

export interface SfxDef {
  id: string;
  label: string;
}
export interface EventSfxDef extends SfxDef {
  group: 'night' | 'games' | 'market' | 'votes' | 'challenges' | 'players' | 'finale';
  /** The public feed message that plays it (server side), if any. */
  feed?: string[];
}

export const EVENT_SOUNDS: EventSfxDef[] = [
  { id: 'joins_open', label: 'Joins open', group: 'night', feed: ['feed.joins_open'] },
  { id: 'night_start', label: 'Night starts', group: 'night', feed: ['feed.night_live'] },
  { id: 'intermission', label: 'Intermission (pause)', group: 'night' },
  { id: 'resume', label: 'Resume after a pause', group: 'night', feed: ['feed.resumed'] },
  { id: 'final_round', label: 'Final quarter starts', group: 'night' },
  { id: 'trading_closed', label: 'Trading closes (bell)', group: 'night', feed: ['feed.trading_closed'] },
  { id: 'collapse', label: 'Night ends (collapse)', group: 'night' },
  { id: 'night_end', label: 'Finale starts', group: 'night' },
  { id: 'game_start', label: 'Game starts', group: 'games', feed: ['feed.game_started'] },
  { id: 'game_result', label: 'Game result', group: 'games', feed: ['feed.game_result'] },
  { id: 'crown_change', label: 'Crown changes hands', group: 'games', feed: ['feed.dethroned'] },
  { id: 'kingfall', label: 'Kingfall', group: 'games', feed: ['feed.kingfall'] },
  { id: 'reroll', label: 'Re-roll (dice)', group: 'games', feed: ['feed.reroll'] },
  { id: 'achievement', label: 'Achievement', group: 'games' },
  { id: 'stock_halted', label: 'Stock halted (alarm)', group: 'market', feed: ['feed.stock_halted'] },
  { id: 'stock_relisted', label: 'Stock relisted', group: 'market', feed: ['feed.stock_relisted'] },
  { id: 'vote_open', label: 'Poll opens (ring)', group: 'votes', feed: ['feed.vote_open'] },
  { id: 'vote_resolved', label: 'Poll result', group: 'votes', feed: ['feed.vote_resolved'] },
  { id: 'awards_open', label: 'Awards vote opens', group: 'votes', feed: ['feed.awards_open'] },
  { id: 'awards_closed', label: 'Awards vote closes', group: 'votes', feed: ['feed.awards_closed'] },
  { id: 'challenge_sent', label: 'Challenge sent', group: 'challenges', feed: ['feed.memo'] },
  { id: 'challenge_accepted', label: 'Challenge accepted', group: 'challenges', feed: ['feed.memo_accepted'] },
  { id: 'challenge_declined', label: 'Challenge declined', group: 'challenges', feed: ['feed.memo_rejected'] },
  { id: 'spy_caught', label: 'Spy caught', group: 'challenges', feed: ['feed.espionage_fail'] },
  { id: 'bet_accepted', label: 'Bet accepted', group: 'players', feed: ['feed.bet_accepted'] },
  { id: 'bet_settled', label: 'Bet settled', group: 'players', feed: ['feed.bet_settled', 'feed.bet_tie'] },
  { id: 'player_joined', label: 'Player joins', group: 'players', feed: ['feed.joined', 'feed.late_join', 'feed.returned'] },
  { id: 'player_left', label: 'Player leaves', group: 'players', feed: ['feed.left'] },
  { id: 'finale_place', label: 'Finale: 3rd and 2nd revealed', group: 'finale' },
  { id: 'finale_drumroll', label: 'Finale: drumroll before 1st', group: 'finale' },
  { id: 'finale_reveal', label: 'Finale: 1st revealed', group: 'finale' },
  { id: 'finale_slide', label: 'Finale: each slide', group: 'finale' },
];
export const EVENT_SOUND_IDS = EVENT_SOUNDS.map((e) => e.id);

/** Feed message → event sound id. */
export const FEED_SOUND: Record<string, string> = Object.fromEntries(EVENT_SOUNDS.flatMap((e) => (e.feed ?? []).map((f) => [f, e.id])));

export const BOARD_SOUNDS: SfxDef[] = [
  { id: 'ding', label: 'Ding' },
  { id: 'buzzer', label: 'Wrong buzzer' },
  { id: 'drumroll', label: 'Drumroll' },
  { id: 'rimshot', label: 'Rimshot' },
  { id: 'gong', label: 'Gong' },
  { id: 'sad_trombone', label: 'Sad trombone' },
  { id: 'slide_up', label: 'Slide whistle up' },
  { id: 'slide_down', label: 'Slide whistle down' },
  { id: 'boing', label: 'Boing' },
  { id: 'countdown', label: '3-2-1 countdown' },
  { id: 'ticktock', label: 'Tick-tock' },
  { id: 'heartbeat', label: 'Heartbeat' },
  { id: 'siren', label: 'Siren' },
  { id: 'sting', label: 'Dramatic sting' },
  { id: 'fanfare', label: 'Victory fanfare' },
  { id: 'levelup', label: 'Level up' },
  { id: 'coin', label: 'Coin' },
  { id: 'crickets', label: 'Crickets' },
  { id: 'laser', label: 'Laser' },
  { id: 'whoosh', label: 'Whoosh' },
];
export const BOARD_SOUND_IDS = BOARD_SOUNDS.map((e) => e.id);

export const PHONE_SOUNDS: SfxDef[] = [
  { id: 'phone_trade', label: 'Trade done' },
  { id: 'phone_message', label: 'Message' },
  { id: 'phone_tip', label: 'Anonymous tip' },
  { id: 'phone_gift', label: 'Gift' },
  { id: 'phone_challenge', label: 'New challenge' },
  { id: 'phone_reward', label: 'Challenge won' },
  { id: 'phone_ring', label: 'Incoming call' },
];
