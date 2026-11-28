# Browser test harnesses (not part of the install or `npm test`)

Scripts that drive real browsers against a real server. They need **Playwright with Chromium** available to Node
(the dev sandbox had it preinstalled globally, v1.63; elsewhere: `npm i -g playwright@1.63.0 && npx playwright install chromium`,
then run with `NODE_PATH=$(npm root -g)`). Output (server data, screenshots, JSON reports) goes to `e2e/.out/` (gitignored),
or to `$E2E_OUT`. Build the client first (`npm run build`): the servers serve `packages/client/dist`.

## Quick way
`npm run check -- --e2e` runs the quick set (tables, seating, seats, features, swipe, bets) after the type checks,
unit tests and build, and prints one line per step; `--e2e all` runs every harness below except the 60× night;
`--e2e risk,poker` runs named ones. Full output: `e2e/.out/check.log`.

**New checks:** start from `lib/night.mjs` (`testNight(name, { players, tables, game })` sets up a night in one call)
and `lib/audit.mjs` (`layoutProblems(page)` lists anything crossing, overlapping or cut off). See `tables/run.mjs`.

## Human-behaviour bug rounds (`rounds/`)
Each round starts its own fresh server (ports from 8200 up), plays out what real people do, and writes
`e2e/.out/out/<round>.json` (bugs, passed checks, console/page errors, server errors).

```sh
NODE_PATH=$(npm root -g) node e2e/rounds/r01-join.mjs
for r in e2e/rounds/r*.mjs; do NODE_PATH=$(npm root -g) node $r; done   # all ten, ~35 min
```

| Round | Covers |
|---|---|
| r01-join | double-tap Join, duplicate/reserved/junk names and tickers, refreshes, second tab, late join + double Approve, rejoin, join spam |
| r02-network | phones offline then back, server kill -9 + restart, two devices for one player, denied rejoin, refresh while pending, sign-out, offline across a pause |
| r03-trading | triple-tap Buy, odd amounts, lockout, Max/cap, trading while paused, stale tap after close |
| r04-votes (60×) | incoming call inside another app, landscape, answer/decline + refresh, change vote, double vote, ignored call, late vote |
| r05-gmgames | double Start, junk scores, wizard open/close/double submit, all tied, all DNF, cancel (index dip), start while paused, correction, library delete |
| r06-multigm | two GM devices at once (start, scores, same and different results), remote pause + PIN, Sub GM screens, stale settings forms, logout |
| r07-lifecycle (60×) | pause junk and spam, End with a game running, double End, refresh mid-finale, statements, archive + old phones/TV |
| r08-messages | trade-in and buy spam, tip taps, memo reject/reassign, peek twice, long/HTML messages, Minter mashing, tip to a leaver |
| r09-junk | RTL names, fake/huge photos, script/markdown injection everywhere, junk settings, broken pack file, 2 MB payload, nonsense API calls |
| r10-load (60×) | 14 phones + 2 GMs + TV, simultaneous buys, score storms, group refresh, Wi-Fi drops, crash under load, latency |
| tables (`e2e/tables/run.mjs`) | Built on `lib/night.mjs`: auto Catan board, props (palette, no bottle, drag, corner resize, turn knob), table turn knob + ⟲ button, colour swatches + ✕, labels upright, board view, TV floor + close-ups at 1920/1280, the result removes the auto board; `lib/audit.mjs` finds nothing crossing, overlapping or cut off on GM 1280/1920, GM phone and the TV |
| seating (`e2e/seating/run.mjs`) | table resize handles and limits, moving tables, drag players onto seats, swap, unseat, dropdown fallback, TV floor dots + table close-up |
| seat-move (`e2e/seating/seats.mjs`) | Drag an empty seat around its table on GM Seating: saved on the server, stays around the table, never on top of another seat, seated players unaffected, TV mirrors it, "Even out seats" resets |
| swipe-pages (`e2e/swipe/pages.mjs`) | Phone home screen: swipe right to the full-screen leaderboard, short drag snaps back, no overscroll, dots and swipe return home, dock hides on the leaderboard, no Standings app, taps still open apps |
| bets (`e2e/bets/bets.mjs`) | Player-to-player bets through the real screens: offer on one phone, take on another, the 5-gold limit, live bets in the GM Bets screen and the feed, payout when the GM records the result |
| r11-account-switch | sign out and in as someone else in one tab with a second tab open: lands on home, Minter counts for the right account, tabs never mix accounts |
| features (`e2e/features/run.mjs`) | Oct 28 round: gold 0.01/TV 0.1, Dashboard timeline + length edit, time guards, schedule drag + clashes, seating timing, chat + GM read, wiretap, Minter rework, upload progress |
| pwa (`e2e/features/pwa.mjs`) | iPhone home-screen app: manifest + icons served, iPhone tags on /play only, Add to Home Screen hint only in iPhone Safari, joining from the home-screen app |
| ttr (`e2e/boards/ttr.mjs`) | Ticket to Ride USA + Europe boards in the real app: library entries, render on laptop/phone, final scores saved, tie keeps no crown, recap on phones |
| monopoly (`e2e/boards/monopoly.mjs`) | Monopoly board in the real app: library entry ("Assets" crown), properties given on the board are saved, crown follows assets, bankruptcy, phone width, call time, recap on phones |
| boards (`e2e/boards/run.mjs`) | Risk board end to end: tab appears, edits save and move the crown, re-roll spends once, eliminator takes territories, second GM syncs, result pre-fill, recap on phones |
| sched (`e2e/features/sched.mjs`) | Schedule timeline drag: earlier, later, earlier again all land where dropped |
| oct29 (`e2e/features/oct29.mjs`) | Oct 29 round: early vote + call closes after voting, phone short (not own stock), Risk phone app + battle approved on the GM board + GM Battle panel, FLAC upload, end-of-night package zip and phone cards |

**Known false positives** (checked by hand; not app bugs; `npm run check` shows them as "known" and doesn't fail on them, list in `scripts/check.mjs` `KNOWN`): r03 "selling locked…" and "past the invest cap" (the app
correctly answers "one trade per tick" / "not enough gold"); r05 "Start disabled while paused" (timing; it is disabled);
r06 "paused laptop shows the PIN lock" (text check misses the PIN placeholder; it does lock); r09 `{"market":null}` → 200
(null resets a settings section by design). (r10 "hourly handicap check" is no longer one: since Nov 28 a restarted test
server keeps its 60× clock via `ZS_TIME_ANCHOR`.)

## Simulated game night at 60× (`night/`)
10 phones, 1 GM switching between laptop and phone, the TV; 2× 4-player Catan, then 6-player Risk alongside more Catan.
Catan uses real data (median 71 turns from 251 colonist.io games); Risk is modelled (`night/models.mjs`).

```sh
mkdir -p e2e/.out/night e2e/.out/night-data
ZS_TIME_SCALE=60 DATA_DIR=e2e/.out/night-data MEDIA_DIR=e2e/.out/night-media PORT=8097 npm start &   # test-only clock
NODE_PATH=$(npm root -g) node e2e/night/run.mjs e2e/.out/night test-data/packs/catan-risk.json   # ~10 min
```
Writes `result.json` (plan, results, issues, console errors, hidden-field leak scan of every frame, latency, final state,
the GM night export, statements), `events.log` and `shots/`. `SEED=` changes the night. Never point it at a real night's data.

## Live updates (`update/`)
- `update/run.mjs` (in the quick set): a mid-night restart into a rebuilt client, as the screens see it: "updating"
  cover, idle screens reload by themselves, typists keep their text and get an "Update ready" button, the phone
  reopens its app, the clock skips the downtime, nothing lost; then a kill -9 with the same build (no reloads).
- `update/drill.sh` (Docker; not in `--e2e all`): `scripts/update.sh` for real against a live night: good update,
  broken build, bad migration (preflight), crash on start (automatic rollback), `--rollback`, kill -9, `--status`.
  This sandbox has no Docker Hub, so it builds `Dockerfile.drill` from a local base image `gn-drill-base:1`.

## Chaos night (`fuzz/`)
`SEED=7 MINUTES=11 SCALE=30 node fuzz/run.mjs`: a Master, a sub-GM and 10 players fire random (often junk) API calls
for a whole night at test speed, with a graceful restart and a kill -9 in the middle. Fails on any 5xx, server error,
hidden field reaching a player / the TV / a sub-GM, negative cash, a price outside its band, the night clock going
backwards, anything lost across a restart, or a broken end of night (statements, PDFs, cards, package). Prints the
refusal reasons so silly-but-valid refusals can be told from real ones.

## Visual sweep (`sweep/`)
A busy night, then every GM screen (Master laptop layout 768/1280 and phone layout 360/430, sub-GM 360/390/1280), every
phone app (360/430) and the TV (1280/1920): no sideways scroll, nothing past the right edge, no cut-off button, label
or bottom-bar tab text, floor-plan audit. Screenshots in `.out/out/sweep/shots`. `ACCEPTED` in the script lists the one
by-design exception (the Market price-offset input on a phone needs a sideways swipe of the table).

## Music and sound effects (`features/music.mjs`)
Real audio in Chromium (generated WAV tracks; the page's `Audio` and `AudioContext` are wrapped to see what plays): Play
now, seek, pause/play, the queue (add, reorder, Skip takes the head, it empties), Back (previous / restart), the
Dashboard bar, a Soundboard sound on top of the music without the music's volume moving, an event sound switched off
and on, separate volumes, "Try on this device", a TV reload carrying on mid-track, a phone trade sound and its switch.

## No zoom and photos (`features/nozoom.mjs`, `features/photos.mjs`)
`nozoom`: iPhone 13 emulation on every page: the viewport is locked and no element is left on `touch-action: auto`
(which would allow double-tap zoom); a double tap leaves the page at 100%. `photos`: a player who joined with a photo
shows it on the TV standings, GM Seating, the phone leaderboard and the finale podium; one without keeps initials.

## Last runs
- Nov 1 (TV theme v7): `seating/run.mjs` 21/21, `seating/seats.mjs` 13/13, `features/run.mjs` 22/22, all with 0 console and server errors. Client svelte-check 0 errors (3 known warnings); `npm test --workspaces` 438 + 136 + 128 + 4.
- Nov 1 (Uno, Parcheesi, Sorry!, Yahtzee): `boards/no2.mjs` 17/17; `boards/clue.mjs` 10/10 and `boards/scrabble.mjs` 8/8 still green. svelte-check 0 errors (3 known warnings); `npm test --workspaces` 641 + 136 + 128 + 4.
- Nov 1 (stock halt): `features/halt.mjs` 8/8; `features/run.mjs` 22/22. Tests: engine 139, server 130, client 641, 4.
- Nov 1 (Kingfall grace): `features/run.mjs` 22/22, `rounds/r05-gmgames.mjs` 28 checks (known false positive only). Tests: engine 141, server 134, client 641, 4. Headless sim still runs.
- Nov 1 (GM restyle + 360 fix): `features/run.mjs` 22/22, `boards/clue.mjs` 10/10; every GM screen and board 360 px wide. Tests: client 641, engine 139, server 130, 4.
- Nov 2 (Soundboard 1): `features/run.mjs` 22/22; scratch check: pack import 2 added / re-import 0, TV plays and reports now playing, Sounds 360 px fits, 0 errors. Tests: client 658, engine 141, server 168, 4.
- Nov 3 (poker + gold): `boards/poker.mjs` 9/9 (incl. 360 px); scratch end-to-end gold game: 3 × 20 gold held → cash 0, net worth 20; result paid +10/−10/0 by chips. Tests: client 825, engine 141, server 177, 4.
- Nov 5 (Catan app): `boards/catan.mjs` 13/13 incl. phone app (log → GM approves → points → approved; app gone after result). Tests: client 827, engine 141, server 179, 4.
- Nov 5 (security + Minter): features 22/22, r11 5/5, catan 13/13, poker 9/9, 0 CSP violations; scratch late-game Minter: 0 drops in 384 samples (old build 4 drops of ~1.4 M). Tests: client 828, engine 141, server 185, 4.
- Nov 5 (QoL small + medium): features 22/22, Risk board 13/13; scratch checks 10/10 (seating warning + fix, board table, tuning, TV call, crop, finale control + TV follows). Tests: client 830, engine 141, server 190, 4.
- Nov 3 (sound rename, 1 GB music, mood 10%): `features/sounds3.mjs` 7/7; `features/run.mjs` 22/22. Tests: engine 141, server 172, client 658, 4.
- Nov 5 (table props): scratch props run 10/10 (auto Catan board, add/drag/resize/turn, TV floor + close-up, board cleared at result), 0 errors. Tests: client 831, engine 141, server 193, 4.
- Nov 5 (table colour + visual audit): scratch geometry audit at GM 360/768/1280/1920, board view, TV floor + close-up 1920/1280 (only known long-name/edge items left); props 10/10, colour 5/5; `features/run.mjs` 22/22, `seating/run.mjs` 21/21, `seating/seats.mjs` 13/13, 0 errors. Tests: client 831, engine 141, server 194, 4.
- Nov 6 (drag-to-turn + mood rework): scratch turn run 8/8, scratch mood run 4/4 (noise in every price record, mood-1 player ±2.97 fading), 0 errors; `seating/run.mjs` 21/21, `seating/seats.mjs` 13/13, `features/run.mjs` 22/22. Tests: client 831, engine 145, server 194, 4.
- Nov 6 (`npm run check -- --e2e all`, every harness but the 60× night): 30 harnesses, 0 real bugs, 0 page errors, 0 server errors; 6 known false positives (r03 ×2, r05, r06, r09, r10). Fixed 3 outdated checks (swipe short drag slow, oct29 Risk battle text, r09 opens Advanced). Tests: client 831, engine 145, server 194, 4.
- Nov 27 (challenges + awards; `npm run check -- --e2e all`): 32 harnesses incl. new `challenges` 26/26 and `awards` 20/20, 0 real bugs, 0 page errors, 0 server errors; 6 known false positives. Tests: client 831, engine 145, server 198, sim 4.
- Nov 28 (sub-GM console): `npm run check -- --e2e all`: 37 harnesses, 0 real bugs (known false positives only), `subgm/run.mjs` 18/18; r06 check updated for the Desk redirect. Tests: client 831, engine 145, server 199, sim 4.
- Nov 28 (bug-hunt campaign, GM-written tips + safety nets): `fuzz/run.mjs` seeds 11–16, ≈168k calls, 12 restarts, 0 5xx, 0 bugs; every harness twice (`sweep` 129/129 after the GM narrow-screen fixes, r10 13/13); 3 deep nights at 60×, 0 leaks, 0 server errors; sim 400 runs (12p 9/9, 20p 7/9). Harness fixes: r10 wallet race, deep-night scanner + overlay handling, features upload bar, timeline drag tick measurement. Tests: client 831, engine 142, server 203, sim 4.
- Nov 28 (music player + sound effects): new `features/music.mjs` 36/36 (real audio); `sounds` 7/7, `sweep` 129/129, `features` 22/22, `update` 29/29, `fuzz` (18.7k calls, 2 restarts, 0 5xx), r10 13/13, `subgm` 23/23, `challenges` 26/26, `awards` 20/20, `tables` 31/31. Tests: client 848, engine 142, server 213, sim 4.
- Nov 28 (no zoom + photos everywhere): new `features/nozoom.mjs` 9/9 and `features/photos.mjs` 7/7; quick set (13 harnesses) all green, plus `sweep` 129/129, `pwa` 11/11, r01 31/31, `catan` 13/13, `sched` 3/3. Tests: client 848, engine 142, server 213, sim 4.
- Nov 28 (sub-GM challenges go straight out): `subgm` 21/21, `challenges` 26/26, `fuzz` 0 bugs (20.1k calls, 2 restarts, 0 5xx). Tests: client 848, engine 142, server 214, sim 4.
- Nov 28 (unlimited investment switch): `sweep` 129/129, r03 21/21 and r09 26/26 (known false positives only), `features` 22/22, `bets` 9/9; scratch browser check: the switch saves and the phone Wallet shows "No limit". Tests: client 848, engine 143, server 215, sim 4.
- Nov 28 (chat reactions): new `features/reactions.mjs` 8/8; `features` 22/22, `sweep` 129/129, `update` 29/29 (migration 31 on a live copy), `fuzz` 0 bugs (19.5k calls, 2 restarts, 0 5xx). Tests: client 848, engine 143, server 216, sim 4.
