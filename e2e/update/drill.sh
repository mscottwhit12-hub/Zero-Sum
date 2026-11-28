#!/usr/bin/env bash
# Live-update drill: runs scripts/update.sh for real (Docker) against a live night, through every failure path.
# Needs a Docker daemon and the local base image gn-drill-base:1 (see Dockerfile.drill). Usage: e2e/update/drill.sh
#   1  A → B         good update mid-night: nothing lost, downtime excluded from the night clock, backups made
#   2  B → broken build      refused, B untouched
#   3  B → bad migration     preflight refuses, B untouched
#   4  B → crashes on start  swapped, didn't answer → B back automatically, nothing lost
#   5  B → F, --rollback     manual rollback returns to B with tonight's data
#   6  hard crash (kill -9)  Docker restarts it; downtime excluded
#   7  --status
set -Euo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
D="${DRILL_DIR:-$SRC/e2e/.out/update-drill}"
PORT="${DRILL_PORT:-18080}"
BASE="http://127.0.0.1:$PORT"
NIGHT="node $SRC/e2e/update/night.mjs"
PASS=0
FAIL=0
pass() { PASS=$((PASS + 1)); printf '  PASS %s\n' "$*"; }
fail() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$*"; }
check() { if eval "$1"; then pass "$2"; else fail "$2 ($1)"; fi; }
jget() { node -e "const j=JSON.parse(process.argv[1]);console.log(j[process.argv[2]])" "$1" "$2"; }
head_of() { git -C "$1" rev-parse --short HEAD; }
running_commit() { docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$(docker inspect -f '{{.Image}}' zs-drill)" 2>/dev/null | cut -c1-7; }
cid() { docker inspect -f '{{.Id}}' zs-drill 2>/dev/null; }
UPDATE() { (cd "$D/jellyfin/zero-sum" && ZS_HEALTH_WAIT=40 ./scripts/update.sh "$@"); }

# Author a commit on origin (work clone): $1 message, $2 a function that edits the work tree.
commit() {
  (cd "$D/work" && "$2" && git add -A && git commit -qm "$1" && git push -q origin HEAD:main)
  git -C "$D/work" rev-parse --short HEAD
}
edit_harmless() { printf '\n<!-- drill %s -->\n' "$RANDOM" >>README.md; }
edit_broken_build() { printf 'import "./does-not-exist-drill.js";\n' >>packages/client/src/play/main.ts; }
# A migration that fails on any existing database (the column already exists).
edit_bad_migration() { perl -0pi -e 's/\n\];\s*\z/\n  \x60ALTER TABLE player ADD COLUMN ticker TEXT;\x60,\n];\n/' packages/server/src/db/migrations.ts; }
edit_crash_on_start() { perl -0pi -e 's/^const clientDir = /if (!process.env.DRILL_OK) throw new Error("drill: crash on start");\nconst clientDir = /m' packages/server/src/main.ts; }
reset_origin() { (cd "$D/work" && git reset -q --hard "$1" && git push -qf origin HEAD:main); }

cleanup() { (cd "$D/jellyfin" 2>/dev/null && docker compose down -v >/dev/null 2>&1) || true; }
trap cleanup EXIT

echo "== setup in $D"
cleanup
rm -rf "$D"; mkdir -p "$D/jellyfin"
# Origin = a snapshot of this working tree (so the drill tests exactly what's here, committed or not).
mkdir "$D/snap"
(cd "$SRC" && git ls-files -co --exclude-standard -z | tar --null -T - -cf -) | tar -C "$D/snap" -xf -
git -C "$D/snap" init -q -b main && git -C "$D/snap" add -A && git -C "$D/snap" -c user.email=d@d -c user.name=drill commit -qm "A: current tree"
git clone -q --bare "$D/snap" "$D/origin.git"
git clone -q "$D/origin.git" "$D/work"; git -C "$D/work" config user.email d@d; git -C "$D/work" config user.name drill
git clone -q "$D/origin.git" "$D/jellyfin/zero-sum"
A="$(head_of "$D/work")"
cat >"$D/jellyfin/docker-compose.yml" <<YML
services:
  zero-sum:
    build:
      context: ./zero-sum
      dockerfile: e2e/update/Dockerfile.drill
      additional_contexts:
        deps: $SRC/node_modules
    container_name: zs-drill
    restart: unless-stopped
    ports:
      - "$PORT:8080"
    volumes:
      - ./data:/data
      - ./media:/media
YML
echo "== version A ($A) the old way (no label), live night"
(cd "$D/jellyfin" && docker compose up -d --build zero-sum >/dev/null 2>&1) || { echo "initial build failed"; exit 1; }
for _ in $(seq 1 60); do curl -sf "$BASE/api/health" >/dev/null && break; sleep 1; done
$NIGHT setup "$BASE" "$D/night.json" >/dev/null || { echo "night setup failed"; exit 1; }

# ---------------------------------------------------------------- 1 good update
echo "== 1 A → B: good update during the live night"
B="$(commit "B: harmless change" edit_harmless)"
BEFORE="$($NIGHT snap "$BASE" "$D/night.json")"
T0=$(date +%s%3N)
$NIGHT downtime "$BASE" 240 >"$D/down1.json" &
WATCH=$!
UPDATE >"$D/update1.log" 2>&1; RC=$?
kill $WATCH 2>/dev/null; wait $WATCH 2>/dev/null
AFTER="$($NIGHT snap "$BASE" "$D/night.json")"
T1=$(date +%s%3N)
check "[ $RC = 0 ]" "update.sh succeeded"
check "[ '$(running_commit)' = '$B' ]" "container runs B (label)"
check "[ '$(head_of "$D/jellyfin/zero-sum")' = '$B' ]" "repo at B"
for k in players trades tips adjustments espionage status; do check "[ '$(jget "$BEFORE" $k)' = '$(jget "$AFTER" $k)' ]" "$k unchanged across the update ($(jget "$BEFORE" $k))"; done
WALL=$((T1 - T0)); CLOCK=$(( $(jget "$AFTER" nightMs) - $(jget "$BEFORE" nightMs) ))
DOWN=$(jget "$(cat "$D/down1.json")" worstDownMs)
[ "$DOWN" -ge 1500 ] && check "grep -q 'Server was down' <(docker logs zs-drill 2>&1)" "server logged the outage (${DOWN} ms down)"
check "[ $CLOCK -le $((WALL - DOWN + 1300)) ]" "night clock skipped the downtime (clock +${CLOCK} ms, wall +${WALL} ms, down ${DOWN} ms)"
check "[ -n \"\$(ls $D/jellyfin/data/backups/ | grep pre-update-)\" ]" "pre-update database copy made"
check "[ -n \"\$(ls $D/jellyfin/data/backups/ | grep shutdown-)\" ]" "shutdown copy made by the old version"
check "$NIGHT act '$BASE' '$D/night.json' >/dev/null" "new version accepts trades and tips"
echo "     downtime: $(cat "$D/down1.json" 2>/dev/null || echo '?')"

# ---------------------------------------------------------------- 2 broken build
echo "== 2 B → broken build"
CID=$(cid)
commit "C: breaks the client build" edit_broken_build >/dev/null
UPDATE >"$D/update2.log" 2>&1; RC=$?
check "[ $RC != 0 ]" "update.sh refused"
check "grep -q 'The build failed' '$D/update2.log'" "says the build failed"
check "[ '$(cid)' = '$CID' ]" "same container still running"
check "[ '$(head_of "$D/jellyfin/zero-sum")' = '$B' ]" "repo back at B"
check "curl -sf $BASE/api/health >/dev/null" "still answering"
reset_origin "$B"

# ---------------------------------------------------------------- 3 bad migration
echo "== 3 B → migration that fails on tonight's data"
CID=$(cid)
commit "D: bad migration" edit_bad_migration >/dev/null
UPDATE >"$D/update3.log" 2>&1; RC=$?
check "[ $RC != 0 ]" "update.sh refused"
check "grep -q 'Preflight failed' '$D/update3.log'" "preflight caught it"
check "[ '$(cid)' = '$CID' ]" "same container still running"
check "[ '$(head_of "$D/jellyfin/zero-sum")' = '$B' ]" "repo back at B"
check "[ '$(jget "$($NIGHT snap "$BASE" "$D/night.json")" status)' = live ]" "night still live"
reset_origin "$B"

# ---------------------------------------------------------------- 4 crashes on start
echo "== 4 B → version that crashes on start (preflight can't see it)"
SNAP4="$($NIGHT snap "$BASE" "$D/night.json")"
commit "E: crashes on start" edit_crash_on_start >/dev/null
UPDATE >"$D/update4.log" 2>&1; RC=$?
check "[ $RC != 0 ]" "update.sh reports the failure"
check "grep -q 'Rolled back: the old version is running again' '$D/update4.log'" "rolled back by itself"
check "[ '$(running_commit)' = '$B' ]" "B running again"
check "[ '$(head_of "$D/jellyfin/zero-sum")' = '$B' ]" "repo back at B"
AFTER4="$($NIGHT snap "$BASE" "$D/night.json")"
for k in players trades tips status; do check "[ '$(jget "$SNAP4" $k)' = '$(jget "$AFTER4" $k)' ]" "$k unchanged after the failed update"; done
check "ls '$D/jellyfin/zero-sum'/update-failed-*.log >/dev/null 2>&1" "failure log kept"
reset_origin "$B"

# ---------------------------------------------------------------- 5 good update then --rollback
echo "== 5 B → F, then --rollback"
F="$(commit "F: another good change" edit_harmless)"
UPDATE >"$D/update5.log" 2>&1; RC=$?
check "[ $RC = 0 ] && [ '$(running_commit)' = '$F' ]" "updated to F"
SNAP5="$($NIGHT snap "$BASE" "$D/night.json")"
UPDATE --rollback >"$D/rollback5.log" 2>&1; RC=$?
check "[ $RC = 0 ] && [ '$(running_commit)' = '$B' ]" "--rollback returned to B"
AFTER5="$($NIGHT snap "$BASE" "$D/night.json")"
for k in players trades tips status; do check "[ '$(jget "$SNAP5" $k)' = '$(jget "$AFTER5" $k)' ]" "$k unchanged after rollback"; done
check "$NIGHT act '$BASE' '$D/night.json' >/dev/null" "rolled-back version accepts writes (newer schema is fine)"

# ---------------------------------------------------------------- 6 hard crash
echo "== 6 hard crash (kill -9) mid-night"
SNAP6="$($NIGHT snap "$BASE" "$D/night.json")"
T0=$(date +%s%3N)
$NIGHT downtime "$BASE" 120 >"$D/down6.json" &
WATCH=$!
sleep 1
kill -9 "$(docker inspect -f '{{.State.Pid}}' zs-drill)"
sleep 3
for _ in $(seq 1 60); do curl -sf "$BASE/api/health" >/dev/null && break; sleep 1; done
sleep 2
kill $WATCH 2>/dev/null; wait $WATCH 2>/dev/null
AFTER6="$($NIGHT snap "$BASE" "$D/night.json")"
T1=$(date +%s%3N)
WALL=$((T1 - T0)); CLOCK=$(( $(jget "$AFTER6" nightMs) - $(jget "$SNAP6" nightMs) ))
DOWN=$(jget "$(cat "$D/down6.json")" worstDownMs)
check "[ '$(jget "$AFTER6" status)' = live ]" "back up by itself, night live (down ${DOWN} ms)"
check "[ $CLOCK -le $((WALL - DOWN + 1300)) ]" "crash downtime excluded (clock +${CLOCK} ms, wall +${WALL} ms, down ${DOWN} ms)"
for k in players trades tips; do check "[ '$(jget "$SNAP6" $k)' = '$(jget "$AFTER6" $k)' ]" "$k unchanged after the crash"; done

# ---------------------------------------------------------------- 7 status
echo "== 7 --status"
UPDATE --status >"$D/status.log" 2>&1
check "grep -q 'Health:  answering' '$D/status.log'" "status shows health"
check "grep -q 'Rollback ready' '$D/status.log'" "status shows a rollback is ready"
cat "$D/status.log" | sed 's/^/     /'

echo
echo "DRILL: $PASS passed, $FAIL failed (logs in $D)"
[ "$FAIL" = 0 ]
