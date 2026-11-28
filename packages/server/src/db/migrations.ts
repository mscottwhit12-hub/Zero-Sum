/**
 * Schema migrations. Applied in order; PRAGMA user_version tracks the last applied.
 * Conventions: gold columns are integer hundredths (_h); shares are integer hundredths (_h);
 * wall-clock times are epoch ms; night-clock times (pause excluded) are *_nms.
 */
export const MIGRATIONS: string[] = [
  /* 1 — initial schema (spec §23 + server bookkeeping) */ `
  CREATE TABLE game_master (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    role TEXT NOT NULL CHECK (role IN ('master','sub')),
    credential_hash TEXT NOT NULL,
    pin_hash TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE gm_session (
    id INTEGER PRIMARY KEY,
    gm_id INTEGER NOT NULL REFERENCES game_master(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    device_type TEXT NOT NULL CHECK (device_type IN ('phone','laptop')),
    paused INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE night (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('setup','joins_open','live','paused','ended','archived')),
    trading_closed INTEGER NOT NULL DEFAULT 0,
    length_minutes INTEGER NOT NULL,
    current_quarter INTEGER,
    started_at INTEGER,
    paused_at INTEGER,
    ended_at INTEGER,
    tick_count INTEGER NOT NULL DEFAULT 0,
    last_tick_at INTEGER,
    settings TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE night_pause (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    started_at INTEGER NOT NULL,
    ended_at INTEGER
  );

  CREATE TABLE player (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    display_name TEXT NOT NULL COLLATE NOCASE,
    avatar_path TEXT,
    color TEXT,
    ticker TEXT NOT NULL COLLATE NOCASE,
    reroll_tokens_left INTEGER NOT NULL,
    got_stake INTEGER NOT NULL DEFAULT 0,
    joined_at INTEGER NOT NULL,
    left_at INTEGER,
    UNIQUE (night_id, display_name),
    UNIQUE (night_id, ticker)
  );
  CREATE TABLE device (
    id INTEGER PRIMARY KEY,
    player_id INTEGER NOT NULL REFERENCES player(id),
    token_hash TEXT NOT NULL UNIQUE,
    approved_by_gm_id INTEGER REFERENCES game_master(id),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE device_request (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER REFERENCES player(id),
    token_hash TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('rejoin','late_join')),
    payload TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied')),
    created_at INTEGER NOT NULL
  );

  CREATE TABLE rule_entry (
    id INTEGER PRIMARY KEY,
    game_name TEXT,
    title TEXT NOT NULL,
    body_markdown TEXT NOT NULL DEFAULT '',
    link TEXT,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE library_game (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    min_players INTEGER NOT NULL,
    max_players INTEGER NOT NULL,
    default_duration REAL NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('competitive','team','coop')),
    rerolls_allowed INTEGER NOT NULL DEFAULT 0,
    sound_theme TEXT,
    rule_entry_id INTEGER REFERENCES rule_entry(id),
    icon TEXT,
    color TEXT
  );
  CREATE TABLE game_table (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    name TEXT NOT NULL,
    seats INTEGER NOT NULL,
    map_x REAL NOT NULL DEFAULT 0,
    map_y REAL NOT NULL DEFAULT 0
  );
  CREATE TABLE game (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    library_game_id INTEGER REFERENCES library_game(id),
    name TEXT NOT NULL,
    table_id INTEGER REFERENCES game_table(id),
    mode TEXT NOT NULL CHECK (mode IN ('competitive','team','coop')),
    planned_start INTEGER,
    planned_duration_hours REAL,
    assigned_gm_id INTEGER REFERENCES game_master(id),
    status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','active','final','cancelled')),
    started_at INTEGER,
    ended_at INTEGER,
    paused_seconds INTEGER NOT NULL DEFAULT 0,
    actual_duration_hours REAL,
    rerolls_allowed INTEGER NOT NULL DEFAULT 0,
    coop_won INTEGER
  );
  CREATE TABLE game_participant (
    game_id INTEGER NOT NULL REFERENCES game(id) ON DELETE CASCADE,
    player_id INTEGER NOT NULL REFERENCES player(id),
    team_label TEXT,
    seat_number INTEGER,
    placement INTEGER,
    dnf INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (game_id, player_id)
  );
  CREATE TABLE leader_tap (
    id INTEGER PRIMARY KEY,
    game_id INTEGER NOT NULL REFERENCES game(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    gm_id INTEGER REFERENCES game_master(id),
    night_ms INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE adjustment (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    gold_h INTEGER NOT NULL,
    reason TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'manual' CHECK (kind IN ('manual','late_join','espionage')),
    gm_id INTEGER REFERENCES game_master(id),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE reroll_use (
    id INTEGER PRIMARY KEY,
    player_id INTEGER NOT NULL REFERENCES player(id),
    game_id INTEGER NOT NULL REFERENCES game(id),
    gm_id INTEGER REFERENCES game_master(id),
    created_at INTEGER NOT NULL
  );

  CREATE TABLE security (
    id TEXT NOT NULL,
    night_id INTEGER NOT NULL REFERENCES night(id),
    kind TEXT NOT NULL CHECK (kind IN ('player','index','crypto','event','dead')),
    player_id INTEGER REFERENCES player(id),
    ticker TEXT NOT NULL,
    price REAL NOT NULL,
    gm_offset REAL NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY (night_id, id)
  );
  CREATE TABLE price (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL,
    security_id TEXT NOT NULL,
    tick INTEGER NOT NULL,
    price REAL NOT NULL,
    fair REAL,
    target REAL,
    causes TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX price_by_sec ON price(night_id, security_id, tick);
  CREATE TABLE impulse (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL,
    security_id TEXT NOT NULL,
    frac REAL NOT NULL,
    cause TEXT NOT NULL,
    move_baseline INTEGER NOT NULL DEFAULT 0,
    consumed_tick INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX impulse_pending ON impulse(night_id, consumed_tick);
  CREATE TABLE trade (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL,
    player_id INTEGER NOT NULL REFERENCES player(id),
    security_id TEXT NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('buy','sell')),
    shares_h INTEGER NOT NULL,
    price REAL NOT NULL,
    cash_h INTEGER NOT NULL,
    fee_h INTEGER NOT NULL DEFAULT 0,
    basis_h INTEGER,
    forced INTEGER NOT NULL DEFAULT 0,
    tick INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE lot (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL,
    player_id INTEGER NOT NULL REFERENCES player(id),
    security_id TEXT NOT NULL,
    shares_h INTEGER NOT NULL,
    cost_basis_h INTEGER NOT NULL,
    created_nms INTEGER NOT NULL,
    unlock_nms INTEGER NOT NULL
  );

  CREATE TABLE vote_round (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    quarter INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open','closed','resolved','void')),
    opened_at INTEGER NOT NULL,
    closed_at INTEGER,
    drift TEXT,
    UNIQUE (night_id, quarter)
  );
  CREATE TABLE ballot (
    vote_round_id INTEGER NOT NULL REFERENCES vote_round(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    target_player_id INTEGER NOT NULL REFERENCES player(id),
    weight REAL NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (vote_round_id, player_id)
  );
  CREATE TABLE bounty_payout (
    id INTEGER PRIMARY KEY,
    vote_round_id INTEGER NOT NULL REFERENCES vote_round(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    gold_h INTEGER NOT NULL,
    paid_at INTEGER NOT NULL
  );
  CREATE TABLE mood_reading (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    gm_id INTEGER REFERENCES game_master(id),
    mood INTEGER NOT NULL CHECK (mood BETWEEN 1 AND 5),
    self_assessment INTEGER NOT NULL CHECK (self_assessment BETWEEN 1 AND 5),
    tick INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE challenge (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER REFERENCES player(id),
    gm_id INTEGER REFERENCES game_master(id),
    text TEXT NOT NULL,
    reward TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL CHECK (status IN ('sent','read','accepted','rejected','succeeded','failed','reassigned')),
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE TABLE achievement (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    type TEXT NOT NULL,
    game_id INTEGER REFERENCES game(id),
    gold_h INTEGER NOT NULL DEFAULT 0,
    gold_hidden INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE (night_id, player_id, type)
  );
  CREATE TABLE sound (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    file_path TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('ambient','cue','soundboard')),
    theme TEXT
  );
  CREATE TABLE notification (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    target TEXT NOT NULL,
    message TEXT NOT NULL,
    sent_by_gm_id INTEGER REFERENCES game_master(id),
    read_by TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE minter_state (
    player_id INTEGER NOT NULL REFERENCES player(id),
    night_id INTEGER NOT NULL REFERENCES night(id),
    minted REAL NOT NULL DEFAULT 0,
    currency REAL NOT NULL DEFAULT 0,
    tiers TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (player_id, night_id)
  );
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY,
    night_id INTEGER,
    gm_id INTEGER REFERENCES game_master(id),
    action TEXT NOT NULL,
    entity TEXT NOT NULL,
    entity_id TEXT,
    before TEXT,
    after TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE feed_event (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}',
    gm_only INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE standings_snapshot (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    data TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
  /* 2 — key/value bookkeeping (e.g. one-time library seed) */ `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  /* 3 — pause countdown */ `
  ALTER TABLE night ADD COLUMN pause_until INTEGER;
  `,
  /* 4 — espionage bookkeeping */ `
  ALTER TABLE challenge ADD COLUMN reveal_at INTEGER;
  ALTER TABLE challenge ADD COLUMN revealed INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE challenge ADD COLUMN reassigned_from INTEGER;
  ALTER TABLE challenge ADD COLUMN peek_target INTEGER;
  ALTER TABLE challenge ADD COLUMN read_at INTEGER;
  `,
  /* 5 — seating, minter bookkeeping, sound metadata */ `
  CREATE TABLE seat_assignment (
    night_id INTEGER NOT NULL REFERENCES night(id),
    table_id INTEGER NOT NULL REFERENCES game_table(id) ON DELETE CASCADE,
    seat INTEGER NOT NULL,
    player_id INTEGER NOT NULL REFERENCES player(id),
    PRIMARY KEY (night_id, player_id),
    UNIQUE (table_id, seat)
  );
  ALTER TABLE minter_state ADD COLUMN taps INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sound ADD COLUMN mime TEXT;
  ALTER TABLE sound ADD COLUMN created_at INTEGER;
  `,
  /* 6 — finale: server-timed recap, then phones unlock */ `
  ALTER TABLE night ADD COLUMN recap_until INTEGER;
  ALTER TABLE night ADD COLUMN recap_done INTEGER NOT NULL DEFAULT 0;
  `,
  /* 7 — score entry: crown from entered scores (library sets the mode, or the GM picks per game) */ `
  ALTER TABLE library_game ADD COLUMN lead_mode TEXT;
  ALTER TABLE library_game ADD COLUMN lead_label TEXT;
  ALTER TABLE game ADD COLUMN lead_mode TEXT NOT NULL DEFAULT 'manual';
  ALTER TABLE game ADD COLUMN lead_label TEXT;
  CREATE TABLE game_score (
    id INTEGER PRIMARY KEY,
    game_id INTEGER NOT NULL REFERENCES game(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    score REAL NOT NULL,
    gm_id INTEGER REFERENCES game_master(id),
    night_ms INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX game_score_game ON game_score(game_id, player_id, id);
  `,
  /* 8 — hint rewards, handicaps, anonymous gifts */ `
  CREATE TABLE adjustment_v8 (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    gold_h INTEGER NOT NULL,
    reason TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'manual' CHECK (kind IN ('manual','late_join','espionage','gift')),
    gm_id INTEGER REFERENCES game_master(id),
    created_at INTEGER NOT NULL,
    read_at INTEGER
  );
  INSERT INTO adjustment_v8 (id, night_id, player_id, gold_h, reason, kind, gm_id, created_at)
    SELECT id, night_id, player_id, gold_h, reason, kind, gm_id, created_at FROM adjustment;
  DROP TABLE adjustment;
  ALTER TABLE adjustment_v8 RENAME TO adjustment;
  CREATE TABLE hint_grant (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    hint_id TEXT NOT NULL,
    tier TEXT NOT NULL CHECK (tier IN ('common','rarer','rarest')),
    source TEXT NOT NULL,
    source_ref TEXT NOT NULL,
    cost_h INTEGER NOT NULL DEFAULT 0,
    gm_id INTEGER REFERENCES game_master(id),
    night_ms INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    read_at INTEGER,
    UNIQUE (night_id, player_id, source, source_ref)
  );
  CREATE TABLE handicap_manual (
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    offset INTEGER NOT NULL DEFAULT 0,
    gm_id INTEGER REFERENCES game_master(id),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (night_id, player_id)
  );
  CREATE TABLE handicap_eval (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    night_ms INTEGER NOT NULL,
    auto_level INTEGER NOT NULL,
    offset INTEGER NOT NULL,
    effective INTEGER NOT NULL,
    net_worth_h INTEGER NOT NULL,
    reasons TEXT NOT NULL DEFAULT '{}',
    trigger TEXT NOT NULL,
    gift_h INTEGER NOT NULL DEFAULT 0,
    hints TEXT NOT NULL DEFAULT '[]',
    credit_h INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX handicap_eval_night ON handicap_eval(night_id, player_id, id);
  ALTER TABLE player ADD COLUMN hint_tradein_nms INTEGER;
  `,
  /* 9 — resizable tables: size as fractions of the floor-plan width */ `
  ALTER TABLE game_table ADD COLUMN map_w REAL NOT NULL DEFAULT 0.2;
  ALTER TABLE game_table ADD COLUMN map_h REAL NOT NULL DEFAULT 0.12;
  `,
  /* 10 — per-game GM boards: library board key, saved board state (versioned), board settings, re-roll request ids */ `
  ALTER TABLE library_game ADD COLUMN board TEXT;
  CREATE TABLE game_board (
    game_id INTEGER PRIMARY KEY REFERENCES game(id) ON DELETE CASCADE,
    night_id INTEGER NOT NULL REFERENCES night(id),
    state TEXT NOT NULL,
    version INTEGER NOT NULL,
    recap TEXT,
    recap_sent INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE board_setting (
    board TEXT NOT NULL,
    name TEXT NOT NULL,
    value REAL NOT NULL,
    PRIMARY KEY (board, name)
  );
  ALTER TABLE reroll_use ADD COLUMN request_id TEXT;
  CREATE UNIQUE INDEX reroll_use_request ON reroll_use(request_id) WHERE request_id IS NOT NULL;
  `,
  /* 11 — the phone a player joined on (hashed permanent phone id), for auto-approved rejoins */ `
  ALTER TABLE player ADD COLUMN home_phone_hash TEXT;
  `,
  /* 12 — stored quarter plan after the night length changes mid-night (started quarters keep their times) */ `
  ALTER TABLE night ADD COLUMN quarter_plan TEXT;
  `,
  /* 13 — player chat (one-to-one + groups; every message kept with its time) and the wiretap memo reward */ `
  CREATE TABLE chat_thread (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    kind TEXT NOT NULL CHECK (kind IN ('dm','group')),
    name TEXT,
    created_by INTEGER REFERENCES player(id),
    created_at INTEGER NOT NULL
  );
  CREATE INDEX chat_thread_night ON chat_thread(night_id);
  CREATE TABLE chat_member (
    thread_id INTEGER NOT NULL REFERENCES chat_thread(id) ON DELETE CASCADE,
    player_id INTEGER NOT NULL REFERENCES player(id),
    last_read_id INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (thread_id, player_id)
  );
  CREATE INDEX chat_member_player ON chat_member(player_id);
  CREATE TABLE chat_message (
    id INTEGER PRIMARY KEY,
    thread_id INTEGER NOT NULL REFERENCES chat_thread(id) ON DELETE CASCADE,
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    text TEXT NOT NULL,
    client_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX chat_message_thread ON chat_message(thread_id, id);
  CREATE INDEX chat_message_night ON chat_message(night_id, id);
  CREATE UNIQUE INDEX chat_message_client ON chat_message(player_id, client_id) WHERE client_id IS NOT NULL;
  ALTER TABLE challenge ADD COLUMN wiretap_message_id INTEGER;
  ALTER TABLE challenge ADD COLUMN wiretap_pair TEXT;
  `,
  /* 14 — NFT Minter idle features: upgrades, managers, investors (JSON) */ `
  ALTER TABLE minter_state ADD COLUMN extra TEXT NOT NULL DEFAULT '{}';
  `,
  /* 15 — GM opens a quarter's vote early (own window end, night-clock ms) */ `
  ALTER TABLE vote_round ADD COLUMN window_end_nms INTEGER;
  `,
  /* 16 — live-standings bias per scored game: {playerId: band units}, kept after the game (JSON) */ `
  ALTER TABLE game ADD COLUMN live_levels TEXT;
  `,
  /* 17 — shorts (inverse shares): short lots with their entry price; trades flag short open/cover */ `
  ALTER TABLE lot ADD COLUMN short INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE lot ADD COLUMN entry REAL;
  ALTER TABLE trade ADD COLUMN short INTEGER NOT NULL DEFAULT 0;
  `,
  /* 18 — player-submitted board entries (Risk battles) waiting for a GM to approve or reject */ `
  CREATE TABLE board_claim (
    id INTEGER PRIMARY KEY,
    game_id INTEGER NOT NULL REFERENCES game(id),
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','void')),
    gm_id INTEGER,
    created_at INTEGER NOT NULL,
    decided_at INTEGER
  );
  CREATE INDEX board_claim_game ON board_claim(game_id, status);
  `,
  /* 19 — seat positions: where each seat sits around its table, as fractions (0–1) along the table's edge, clockwise from the top-left. NULL = evenly spaced. */ `
  ALTER TABLE game_table ADD COLUMN seat_pos TEXT;
  `,
  /* 20 — every phone a player is trusted on (hashed permanent phone ids): the one they joined on, plus any phone a GM approved a rejoin from */ `
  CREATE TABLE player_phone (
    player_id INTEGER NOT NULL REFERENCES player(id) ON DELETE CASCADE,
    phone_hash TEXT NOT NULL,
    PRIMARY KEY (player_id, phone_hash)
  );
  INSERT OR IGNORE INTO player_phone (player_id, phone_hash) SELECT id, home_phone_hash FROM player WHERE home_phone_hash IS NOT NULL;
  `,
  /* 21 — player-to-player bets on game outcomes. Stakes are held and paid through the gold adjustments (kind 'bet'). */ `
  CREATE TABLE adjustment_v21 (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    gold_h INTEGER NOT NULL,
    reason TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'manual' CHECK (kind IN ('manual','late_join','espionage','gift','bet')),
    gm_id INTEGER REFERENCES game_master(id),
    created_at INTEGER NOT NULL,
    read_at INTEGER
  );
  INSERT INTO adjustment_v21 (id, night_id, player_id, gold_h, reason, kind, gm_id, created_at, read_at)
    SELECT id, night_id, player_id, gold_h, reason, kind, gm_id, created_at, read_at FROM adjustment;
  DROP TABLE adjustment;
  ALTER TABLE adjustment_v21 RENAME TO adjustment;
  CREATE TABLE bet (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    game_id INTEGER NOT NULL REFERENCES game(id),
    offerer_id INTEGER NOT NULL REFERENCES player(id),
    taker_id INTEGER REFERENCES player(id),
    target_id INTEGER REFERENCES player(id),
    kind TEXT NOT NULL CHECK (kind IN ('win','place')),
    subject_id INTEGER NOT NULL REFERENCES player(id),
    top_n INTEGER,
    odds_a INTEGER NOT NULL,
    odds_b INTEGER NOT NULL,
    stake_h INTEGER NOT NULL,
    win_h INTEGER NOT NULL,
    ticket_id INTEGER REFERENCES challenge(id),
    status TEXT NOT NULL CHECK (status IN ('open','accepted','settled','tie','void','cancelled','expired')),
    winner_id INTEGER REFERENCES player(id),
    note TEXT,
    created_at INTEGER NOT NULL,
    accepted_at INTEGER,
    settled_at INTEGER
  );
  CREATE INDEX bet_night ON bet(night_id, status);
  CREATE INDEX bet_game ON bet(game_id, status);
  `,
  /* 22 — Kingfall waits 15 s (a GM input mistake can be fixed): leader_tap remembers which tap's Kingfall already fired.
     Every tap that exists now is marked fired, so nothing that already happened can fire again. */ `
  ALTER TABLE leader_tap ADD COLUMN kingfall_fired INTEGER NOT NULL DEFAULT 0;
  UPDATE leader_tap SET kingfall_fired = 1;
  `,
  /* 23 — music tags and credits on sounds (tags = JSON array of lowercase strings; a legacy ambient theme becomes a tag) */ `
  ALTER TABLE sound ADD COLUMN tags TEXT;
  ALTER TABLE sound ADD COLUMN credit TEXT;
  ALTER TABLE sound ADD COLUMN source_url TEXT;
  ALTER TABLE sound ADD COLUMN license TEXT;
  UPDATE sound SET tags = json_array(lower(theme)) WHERE kind = 'ambient' AND theme IS NOT NULL AND theme <> '';
  `,
  /* 24 — gold held by a board for a game (poker played for gold): held at buy-in through the gold adjustments
     (new kind 'game_stake'), paid out at the result, refunded if the game is cancelled. game_board.gold keeps the
     board's latest cash-out table. */ `
  CREATE TABLE adjustment_v24 (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    gold_h INTEGER NOT NULL,
    reason TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'manual' CHECK (kind IN ('manual','late_join','espionage','gift','bet','game_stake')),
    gm_id INTEGER REFERENCES game_master(id),
    created_at INTEGER NOT NULL,
    read_at INTEGER
  );
  INSERT INTO adjustment_v24 (id, night_id, player_id, gold_h, reason, kind, gm_id, created_at, read_at)
    SELECT id, night_id, player_id, gold_h, reason, kind, gm_id, created_at, read_at FROM adjustment;
  DROP TABLE adjustment;
  ALTER TABLE adjustment_v24 RENAME TO adjustment;
  CREATE TABLE board_gold (
    game_id INTEGER NOT NULL REFERENCES game(id),
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    held_h INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'held' CHECK (status IN ('held','settled','refunded')),
    paid_h INTEGER,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (game_id, player_id)
  );
  CREATE INDEX board_gold_night ON board_gold(night_id, status);
  ALTER TABLE game_board ADD COLUMN gold TEXT;
  `,
  /* 25 — table rotation on the floor plan, in degrees (multiples of 15; QoL list). */ `
  ALTER TABLE game_table ADD COLUMN rotation INTEGER NOT NULL DEFAULT 0;
  `,
  /* 26 — table props (QoL list): pictures on a table, in the table's own frame; game_id = placed by a running game. */ `
  CREATE TABLE table_prop (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    table_id INTEGER NOT NULL REFERENCES game_table(id),
    kind TEXT NOT NULL,
    x REAL NOT NULL DEFAULT 0,
    y REAL NOT NULL DEFAULT 0,
    w REAL NOT NULL,
    rotation INTEGER NOT NULL DEFAULT 0,
    game_id INTEGER REFERENCES game(id),
    created_at INTEGER NOT NULL
  );
  CREATE INDEX table_prop_table ON table_prop(table_id);
  `,
  /* 27 — table colour (QoL list; '#rrggbb' or null = theme); the bottle prop was dropped. */ `
  ALTER TABLE game_table ADD COLUMN color TEXT;
  DELETE FROM table_prop WHERE kind = 'bottle';
  `,
  /* 28 — challenge claims (Challenges app): a player says "I did it" (optional note); the GM approves, says "not yet", or fails it. */ `
  ALTER TABLE challenge ADD COLUMN claimed_at INTEGER;
  ALTER TABLE challenge ADD COLUMN claim_note TEXT;
  ALTER TABLE challenge ADD COLUMN not_yet_at INTEGER;
  `,
  /* 29 — end-of-night awards: the Q4 awards vote (opened at night-clock ms; net worth at opening for the comeback
     award), players' votes (no self-votes; never shown who voted for whom) and GM picks (player_id NULL = not given). */ `
  ALTER TABLE night ADD COLUMN awards_open_nms INTEGER;
  ALTER TABLE night ADD COLUMN awards_closed INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE night ADD COLUMN awards_base TEXT;
  CREATE TABLE award_vote (
    night_id INTEGER NOT NULL REFERENCES night(id),
    award_id TEXT NOT NULL,
    voter_id INTEGER NOT NULL REFERENCES player(id),
    target_id INTEGER NOT NULL REFERENCES player(id),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (night_id, award_id, voter_id)
  );
  CREATE TABLE award_pick (
    night_id INTEGER NOT NULL REFERENCES night(id),
    award_id TEXT NOT NULL,
    player_id INTEGER REFERENCES player(id),
    gm_id INTEGER,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (night_id, award_id)
  );
  `,
  /* 30 — GM-written tips (no pool, no tiers: hint_grant.text holds the words; old columns kept for old nights);
     sub-GM challenge offers waiting for the Master; live-update safety (server heartbeat so downtime is excluded
     from the night clock, and why a pause span exists). */ `
  ALTER TABLE hint_grant ADD COLUMN text TEXT;
  CREATE TABLE challenge_proposal (
    id INTEGER PRIMARY KEY,
    night_id INTEGER NOT NULL REFERENCES night(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    gm_id INTEGER REFERENCES game_master(id),
    text TEXT NOT NULL,
    reward TEXT NOT NULL,
    reassign_from INTEGER REFERENCES challenge(id),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
    created_at INTEGER NOT NULL,
    decided_at INTEGER,
    decided_by INTEGER REFERENCES game_master(id),
    challenge_id INTEGER REFERENCES challenge(id)
  );
  ALTER TABLE night ADD COLUMN alive_at INTEGER;
  ALTER TABLE night_pause ADD COLUMN reason TEXT;
  `,
  /* 31 — chat reactions (one per person per message). */ `
  CREATE TABLE chat_reaction (
    message_id INTEGER NOT NULL REFERENCES chat_message(id),
    player_id INTEGER NOT NULL REFERENCES player(id),
    emoji TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, player_id)
  );
  `,
];
