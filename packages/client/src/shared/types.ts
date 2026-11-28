/** Shapes sent by the server (see packages/server/src/services/views.ts). */
export interface NightInfo {
  id: number;
  name: string;
  date: string;
  status: 'setup' | 'joins_open' | 'live' | 'paused' | 'ended' | 'archived';
  tradingClosed: boolean;
  lengthMinutes: number;
  nightMs: number;
  currentQuarter: number | null;
  quarters: { n: number; startMin: number; endMin: number; windowEndMin: number }[];
  tickSeconds: number;
  lastTickAt: number | null;
  serverTime: number;
  pauseUntil: number | null;
  recapUntil: number | null;
  recapDone: boolean;
  /** End of night: the finale clock (elapsed = now − start; frozen at pausedEl while paused) and where each part starts. */
  finaleCtl?: { start: number; pausedEl: number | null } | null;
  finaleSegments?: { at: number; label: string }[] | null;
  /** `investCapH` null = no investment cap. */
  rules: { feeFrac: number; investCapH: number | null; lockoutMinutes: number; minTradeH: number; endSellProfitFeeFrac: number };
}
export interface PlayerInfo {
  id: number;
  displayName: string;
  ticker: string;
  color: string | null;
  avatarPath: string | null;
  left: boolean;
}
export interface Standing {
  playerId: number;
  netWorthH: number;
  rank: number;
}
export interface Security {
  id: string;
  kind: 'player' | 'index' | 'crypto' | 'event' | 'dead';
  ticker: string;
  playerId: number | null;
  price: number;
  history: number[];
  /** GM halted trading in this stock: it can't be traded and its price is frozen. */
  halted?: boolean;
}
export interface GameInfo {
  id: number;
  name: string;
  mode: 'competitive' | 'team' | 'coop';
  status: 'scheduled' | 'active' | 'final' | 'cancelled';
  color: string | null;
  plannedStart: number | null;
  plannedDurationHours: number | null;
  startedAt: number | null;
  endedAt: number | null;
  hours: number | null;
  rerollsAllowed: boolean;
  participants: { playerId: number; placement: number | null; dnf: boolean; team: string | null }[];
  leaderId: number | null;
  tableId: number | null;
  leadMode: LeadMode;
  leadLabel: string | null;
  scores: Record<number, number>;
  leadFixed: boolean;
  /** GM board module key (packages/client/src/gm/boards/<key>); null = generic score entry. */
  board: string | null;
}
export type LeadMode = 'high' | 'low' | 'manual';
export interface FeedItem {
  id: number;
  type: string;
  message: string;
  data: Record<string, unknown>;
  gmOnly: boolean;
  createdAt: number;
}
export interface LibraryGame {
  id: number;
  name: string;
  minPlayers: number;
  maxPlayers: number;
  defaultDuration: number;
  mode: 'competitive' | 'team' | 'coop';
  rerollsAllowed: boolean;
  soundTheme: string | null;
  ruleEntryId: number | null;
  icon: string | null;
  color: string | null;
  leadMode: LeadMode | null;
  leadLabel: string | null;
}
export interface LedgerRow {
  playerId: number;
  stakeH: number;
  resultsH: number;
  adjustmentsH: number;
  bountiesH: number;
  achievementsH: number;
  tradeFlowH: number;
  cashH: number;
  netWorthH: number;
}
export interface PublicState {
  night: NightInfo | null;
  players: PlayerInfo[];
  standings: Standing[];
  market: Security[];
  games: GameInfo[];
  feed: FeedItem[];
  vote?: { quarter: number; open: boolean; windowEndsNms: number | null } | null;
  minter?: { leaderboard: { playerId: number; minted: number }[] };
  finale?: Finale | null;
}
export type RecapSlide =
  | { id: 'top_trade' | 'best_investment' | 'worst_investment'; playerId: number; ticker: string; profitH: number }
  | { id: 'most_predicted'; playerId: number; votes: number }
  | { id: 'long_reigns'; count: number }
  | { id: 'mood'; cheeriest: number; moodiest: number }
  | { id: 'hours'; leaders: { playerId: number; hours: number }[] }
  | { id: 'espionage'; sent: number; accepted: number; completed: number; exposed: number }
  | { id: 'minter'; playerId: number; minted: number }
  | { id: 'achievements'; items: { playerId: number; type: string }[] }
  | { id: 'award'; awardId: string; playerId: number; votes: number | null };
export interface Finale {
  podium: { playerId: number; goldH: number; rank: number }[];
  slides: RecapSlide[];
  timing: { collapseSeconds: number; podiumStepSeconds: number; recapSlideSeconds: number };
}
export interface StatementTrade {
  at: number;
  side: 'buy' | 'sell' | 'short' | 'cover';
  ticker: string;
  sharesH: number;
  price: number;
  cashH: number;
  feeH: number;
  profitH: number | null;
  forced: boolean;
}
export interface Statement {
  night: { name: string; date: string };
  player: { id: number; displayName: string; ticker: string };
  goldH: number;
  rank: number | null;
  players: number;
  rankStart: number | null;
  rankBest: number | null;
  bestTrade: StatementTrade | null;
  worstTrade: StatementTrade | null;
  tradingResultH: number;
  correctVotes: number;
  votesCast: number;
  achievements: string[];
  /** Award ids won (trophies by rank, voted and GM awards); names in copy `awards.<id>.name`. */
  awards?: string[];
  nftsMinted: number;
  trades: StatementTrade[];
  stats: StatementStats;
}
export interface StatementStats {
  netWorthLine: { t: number; v: number }[];
  games: { name: string; placement: number | null; dnf: boolean; players: number; goldH: number }[];
  gameGoldH: number;
  tradeCount: number;
  feesH: number;
  bestShortH: number | null;
  ownStock: { ticker: string; line: { t: number; p: number }[]; high: number; low: number; close: number } | null;
  biggestBacker: { name: string; sharesH: number } | null;
  bountiesH: number;
  rerollsUsed: number;
  minterRank: number | null;
  playHours: number;
  idleHours: number;
  chatMessages: number;
  title: string;
}
export interface SeatingTable {
  id: number;
  name: string;
  seats: number;
  x: number;
  y: number;
  /** size as fractions of the floor-plan width */
  w: number;
  h: number;
  /** Where each seat sits around the table: 0–1 fractions along its edge (clockwise from the top-left), index = seat − 1. null = evenly spaced. */
  seatPos: number[] | null;
  /** Degrees on the floor plan, multiples of 15 (0 = as drawn). */
  rotation?: number;
  /** '#rrggbb', or null = the theme's table colour. */
  color?: string | null;
  /** Pictures on the table, in its own frame: x, y from the centre as fractions of its width/height; w = fraction of its width. */
  props?: { id: number; kind: string; x: number; y: number; w: number; rotation: number; gameId: number | null }[];
  assignments: { seat: number; playerId: number }[];
  gameId: number | null;
}
export interface SoundInfo {
  id: number;
  name: string;
  kind: 'ambient' | 'cue' | 'soundboard';
  theme: string | null;
  /** Lowercase tags; music tracks (kind 'ambient') are picked by them. */
  tags: string[];
  credit: string | null;
  sourceUrl: string | null;
  license: string | null;
  url: string;
}
/** What the TV plays (server → TV). */
export interface TvMusic {
  key: string;
  source: 'off' | 'manual' | 'game' | 'rule' | 'none';
  tag: string | null;
  tracks: { id: number; name: string; url: string }[];
  repeat: boolean;
  skip: number;
  /** Up next, before the tag pool. `qv` is the queue version the TV sends back when it takes the head. */
  queue?: { id: number; name: string; url: string }[];
  qv?: number;
  /** The last "Play now" (acted on when `seq` changes). */
  play?: { id: number; name: string; url: string; seq: number } | null;
  /** GM pause. */
  paused?: boolean;
  /** The last seek (acted on when `seq` changes, only on that track). */
  seek?: { id: number; t: number; seq: number } | null;
  /** Bumped by Back. */
  back?: number;
  volume: number;
  crossfadeMs: number;
  /** Event and Soundboard sounds, 0–1. */
  sfxVolume?: number;
  /** Event sounds the Master switched off. */
  eventsOff?: string[];
  /** Uploaded replacements for event sounds (event id → file). */
  cueUrls?: Record<string, string>;
}
export type RuleKey = 'setup' | 'joins_open' | 'live' | 'final_round' | 'paused' | 'ended';
export interface AudioSettings {
  volume: number;
  crossfadeSeconds: number;
  rules: Record<RuleKey, string>;
  sfxVolume: number;
  eventsOff: string[];
}
/** The GM console's view of the music. */
export interface GmMusic {
  mode: 'off' | 'auto' | 'manual';
  tags: string[];
  repeat: boolean;
  source: 'off' | 'manual' | 'game' | 'rule' | 'none';
  tag: string | null;
  matching: number;
  now: { id: number; name: string; tags: string[] } | null;
  queue?: { id: number; name: string }[];
  paused?: boolean;
  /** Where the TV was in the track when this view was built (`age` ms ago); live updates come as `music:pos`. */
  pos?: MusicPos & { age?: number } | null;
}
/** The TV's place in the track: seconds in, length (null = unknown), paused. */
export interface MusicPos {
  id: number;
  t: number;
  d: number | null;
  paused: boolean;
  at?: number;
}
export interface Ambient {
  url: string;
  theme: string;
  gameId: number;
}
export interface TvState extends PublicState {
  tv?: { seating: SeatingTable[]; ambient: Ambient | null; music: TvMusic };
}
export interface RuleEntry {
  id: number;
  gameName: string | null;
  title: string;
  body: string;
  link: string | null;
  updatedAt: number;
  games: { id: number; name: string }[];
}
export interface GmExtras {
  ledger: LedgerRow[];
  stocks: { securityId: string; gmOffset: number; moodTerm: number }[];
  indexTerms?: { growth: number; drop: number; extra: number };
  settings: { resolved: Record<string, unknown>; overrides: Record<string, unknown> };
  library: LibraryGame[];
  hours: Record<number, number>;
  tickCount: number;
  feed: FeedItem[];
  requests: PendingRequest[];
  vote: (VoteInfo & { ballotsCast: number; eligible: number }) | null;
  mood: { playerId: number; mood: number; selfAssessment: number; bias?: number; jitter?: number }[];
  challenges: GmChallenge[];
  awards?: GmAwards | null;
  notifications: { id: number; to: string; message: string; readCount: number; createdAt: number }[];
  rerolls: Record<number, number>;
  seating: SeatingTable[];
  /** Board settings set by the Master: board key -> setting -> value (defaults come from each board's def). */
  boardSettings: Record<string, Record<string, number>>;
  sounds: SoundInfo[];
  ambient: { current: Ambient | null; off: boolean };
  music: GmMusic;
  audio: AudioSettings;
  prompts: { closeTradingAt: number | null; endNight: boolean; overrun: { gameId: number; name: string; extendMinutes: number } | null };
  /** Tips sent tonight (GM-written; source 'gm' or 'memo' = a challenge reward). */
  tips: { id: number; playerId: number; text: string; source: string; gmId: number | null; nightMs: number; createdAt: number; read: boolean }[];
  /** Sub-GM challenge offers: pending ones wait for the Master. */
  proposals: ChallengeProposal[];
  /** Every bet tonight. */
  bets: BetInfo[];
  handicap: {
    autoEnabled: boolean;
    intervalMinutes: number;
    nextEvalNms: number;
    players: { playerId: number; auto: number; offset: number; effective: number; reasons: Record<string, unknown> | null; lastNms: number | null }[];
    log: { id: number; playerId: number; nightMs: number; auto: number; offset: number; effective: number; trigger: string; reasons: Record<string, unknown>; giftH: number; tips: string[] }[];
  };
}
export interface VoteInfo {
  quarter: number;
  open: boolean;
  windowEndsNms: number | null;
  quarterEndsNms: number | null;
  myTarget: number | null;
}
export type RewardType = 'gold' | 'reroll' | 'peek' | 'dead_clue' | 'custom' | 'hint' | 'wiretap' | 'minter_boost' | 'high_roller';
export type BetStatus = 'open' | 'accepted' | 'settled' | 'tie' | 'void' | 'cancelled' | 'expired';
export interface BetInfo {
  id: number;
  gameId: number;
  kind: 'win' | 'place';
  subjectId: number;
  topN: number | null;
  oddsA: number;
  oddsB: number;
  stakeH: number;
  winH: number;
  offererId: number;
  takerId: number | null;
  targetId: number | null;
  status: BetStatus;
  winnerId: number | null;
  ticket: boolean;
  note: string | null;
  createdAt: number;
}
export interface Reward {
  type: RewardType;
  gold?: number;
  /** custom: what the reward is; hint: the tip itself (players get it only once the challenge succeeds) */
  text?: string;
  /** wiretap: one random message from any chat, or between two players the holder picks */
  mode?: 'any' | 'pair';
}
export interface ChatMessage {
  id: number;
  threadId: number;
  playerId: number;
  text: string;
  createdAt: number;
  /** Reactions grouped by emoji (who reacted with each). */
  reactions?: { emoji: string; playerIds: number[] }[];
}
export interface ChatThread {
  id: number;
  kind: 'dm' | 'group';
  name: string | null;
  members: number[];
  last: ChatMessage | null;
  unread: number;
  count: number;
}
export interface WiretapResult {
  message: ChatMessage;
  thread: { kind: 'dm' | 'group'; name: string | null; members: number[] };
}
export type ChallengeStatus = 'sent' | 'read' | 'accepted' | 'rejected' | 'succeeded' | 'failed' | 'reassigned';
export interface ChallengeProposal {
  id: number;
  playerId: number;
  gmId: number | null;
  /** The sub-GM who wrote it. */
  by: string;
  text: string;
  reward: Reward;
  reassignFrom: number | null;
  status: 'pending' | 'approved' | 'declined';
  createdAt: number;
  decidedAt: number | null;
}
export interface GmChallenge {
  id: number;
  playerId: number;
  status: ChallengeStatus;
  text: string;
  reward: Reward;
  createdAt: number;
  reassignedFrom: number | null;
  /** Set while the agent's "I did it" claim waits for a GM. */
  claimedAt: number | null;
  claimNote: string | null;
  /** When a GM last said "not yet" to a claim. */
  notYetAt: number | null;
}
export interface PeekTrade {
  securityId: string;
  side: string;
  sharesH: number;
  price: number;
  createdAt: number;
}
export interface MyChallenge {
  id: number;
  status: ChallengeStatus;
  text: string;
  reward: Reward;
  createdAt: number;
  resolvedAt: number | null;
  claimedAt: number | null;
  claimNote: string | null;
  notYetAt: number | null;
  peek: { used: boolean; targetId: number | null; trades: PeekTrade[] } | null;
  wiretap: { mode: 'any' | 'pair'; result: WiretapResult | null } | null;
}
export interface WhoAmI {
  name: string;
  role: 'master' | 'sub';
  deviceType: 'phone' | 'laptop';
  paused: boolean;
}
export interface GmState extends PublicState {
  whoami?: WhoAmI;
  /** Absent when this device is remotely paused (it then gets the public view only). */
  gm?: GmExtras;
}

export interface Holding {
  securityId: string;
  /** Short position (inverse share): gains when the price falls; loss capped at the stake. */
  short?: boolean;
  sharesH: number;
  costBasisH: number;
  valueH: number;
  lots: { sharesH: number; unlockNms: number; entry?: number }[];
}
export interface Me {
  id: number;
  displayName: string;
  ticker: string;
  cashH: number;
  netWorthH: number;
  rank: number | null;
  rerollsLeft: number;
  /** null = no investment cap (only cash limits a trade). */
  capRemainingH: number | null;
  holdings: Holding[];
  achievements: { type: string; createdAt: number }[];
  messages: { id: number; message: string; createdAt: number; read: boolean }[];
  /** Unread player-chat messages. */
  chatUnread: number;
  /** Running Risk games this player is in (phone Risk app): live standings + their own battle entries. */
  boardGames?: PlayerBoardGame[];
  trades: { securityId: string; side: 'buy' | 'sell'; short?: number; sharesH: number; price: number; cashH: number; feeH: number; forced: number; createdAt: number }[];
  vote: VoteInfo | null;
  challenges: MyChallenge[];
  /** The Q4 awards vote (null until it opens). */
  awards?: { open: boolean; endsNms: number; questions: { awardId: string; myTarget: number | null }[] } | null;
  tips: { id: number; text: string; createdAt: number; read: boolean }[];
  gifts: { id: number; goldH: number; createdAt: number; read: boolean }[];
  /** Bets between players: offers you can see, live bets, results, the limit, and unused High Roller tickets. */
  bets: { enabled: boolean; limitH: number; ticketLimitH: number; tickets: number; list: BetInfo[] };
}
export interface PlayerState extends PublicState {
  me?: Me;
}
export interface PendingRequest {
  id: number;
  kind: 'rejoin' | 'late_join';
  playerId: number | null;
  displayName: string;
  ticker: string | null;
  createdAt: number;
}

type ClaimStatus = 'pending' | 'approved' | 'rejected' | 'void';
export interface RiskBoardGame {
  gameId: number;
  name: string;
  board: 'risk';
  players: { id: number; territories: number; armies: number; out: boolean }[];
  /** Every battle on the board, newest first (GM-entered and approved player entries). */
  battles?: { t: number; attackerId: number; defenderId: number; territories: number; attackerLosses: number | null; defenderLosses: number | null; byPlayer: boolean }[];
  myClaims: {
    id: number;
    status: ClaimStatus;
    createdAt: number;
    payload: { attackerId: number; defenderId: number; territories: number; attackerLosses: number | null; defenderLosses: number | null; rounds: number | null };
  }[];
}
export type CatanAction = 'settlement' | 'city' | 'longestRoad' | 'largestArmy';
export interface CatanBoardGame {
  gameId: number;
  name: string;
  board: 'catan';
  target: number;
  players: { id: number; settlements: number; cities: number; longestRoad: boolean; largestArmy: boolean; points: number }[];
  myClaims: { id: number; status: ClaimStatus; createdAt: number; payload: { playerId: number; action: CatanAction } }[];
}
export type PlayerBoardGame = RiskBoardGame | CatanBoardGame;

/** End-of-night awards on the GM console (tallies per player only; never who voted for whom). */
export interface AwardResult {
  awardId: string;
  kind: 'vote' | 'gm';
  winner: number | null;
  votes: number | null;
  counts: { playerId: number; votes: number }[];
  tied: number[];
  /** 'tie' / 'none' (voted award after closing), 'pick' (GM award with no winner yet). */
  needsGm: 'tie' | 'none' | 'pick' | null;
  picked: boolean;
  suggestion: { playerId: number; why: string } | null;
}
export interface GmAwards {
  opened: boolean;
  open: boolean;
  endsNms: number | null;
  voters: number;
  eligible: number;
  results: AwardResult[];
}
