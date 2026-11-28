#!/usr/bin/env bash
# Game Night: update the running server safely, even in the middle of a live night.
#
#   cd ~/jellyfin/zero-sum && ./scripts/update.sh          update to the newest version on GitHub
#   ./scripts/update.sh --rollback                          go back to the version that ran before the last update
#   ./scripts/update.sh --status                            what is running, and the newest database copies
#
# What it does, in order (any failure before step 6 leaves the running server untouched):
#   1. checks the server is running and healthy, and what version it runs
#   2. git pull (fast-forward only); nothing new → stops
#   3. copies the live database (data/backups/pre-update-<time>.sqlite) and keeps the current image for rollback
#   4. builds the new image while the old one keeps serving
#   5. preflight: the NEW version opens a copy of the database, applies its changes and builds every screen's view
#   6. swaps containers (a few seconds; screens show "updating", the night clock skips the gap, phones reload by
#      themselves once nobody is typing)
#   7. waits for the new version to answer; if it doesn't, puts the old version back automatically, and only if the old
#      version can't start either, restores the database copy from step 3
#
# Settings (environment): ZS_SERVICE (default zero-sum), ZS_COMPOSE_DIR (folder with docker-compose.yml; default: the
# folder above this repo if its compose file has the service, else this repo), ZS_HEALTH_WAIT (seconds, default 90).
set -Eeuo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVICE="${ZS_SERVICE:-zero-sum}"
HEALTH_WAIT="${ZS_HEALTH_WAIT:-90}"
ROLLBACK_TAG="gamenight-rollback:previous"
STAMP="$(date -u +%Y-%m-%dT%H-%M-%S)"
MODE="${1:-update}"

say() { printf '\n▸ %s\n' "$*"; }
ok() { printf '  ✓ %s\n' "$*"; }
die() { printf '\n✖ %s\n' "$*" >&2; exit 1; }

compose_has_service() {
  local f
  for f in docker-compose.yml docker-compose.yaml compose.yml compose.yaml; do
    [ -f "$1/$f" ] && grep -Eq "^[[:space:]]+${SERVICE}:[[:space:]]*$" "$1/$f" && return 0
  done
  return 1
}
if [ -n "${ZS_COMPOSE_DIR:-}" ]; then COMPOSE_DIR="$ZS_COMPOSE_DIR"
elif compose_has_service "$REPO/.."; then COMPOSE_DIR="$(cd "$REPO/.." && pwd)"
elif compose_has_service "$REPO"; then COMPOSE_DIR="$REPO"
else die "Can't find a docker-compose file with a '$SERVICE' service. Set ZS_COMPOSE_DIR."; fi

dc() { (cd "$COMPOSE_DIR" && docker compose "$@"); }
cid() { dc ps -q "$SERVICE" 2>/dev/null | head -n1; }
running() { [ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = "true" ]; }
answers() {
  docker exec "$1" node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1
}
wait_healthy() {
  local i c
  for ((i = 0; i < HEALTH_WAIT; i++)); do
    c="$(cid)"
    if [ -n "$c" ] && running "$c" && answers "$c"; then return 0; fi
    sleep 1
  done
  return 1
}
label_commit() {
  local v
  v="$(docker image inspect -f '{{if .Config.Labels}}{{index .Config.Labels "org.opencontainers.image.revision"}}{{end}}' "$1" 2>/dev/null || true)"
  case "$v" in '<no value>' | unknown) v='' ;; esac
  printf '%s' "$v"
}
short() { printf '%s' "${1:0:7}"; }

# A consistent copy of the live database, made inside the running container (works with every older version too).
backup_live() {
  docker exec -w /app "$1" node -e '
    const D = require("better-sqlite3"), fs = require("fs");
    const data = process.env.DATA_DIR || "/data", dir = data + "/backups";
    fs.mkdirSync(dir, { recursive: true });
    const f = dir + "/pre-update-" + process.argv[1] + ".sqlite";
    const db = new D(data + "/game-night.sqlite");
    db.exec("VACUUM INTO \x27" + f + "\x27");
    db.close();
    const old = fs.readdirSync(dir).filter((x) => x.startsWith("pre-update-")).sort().reverse().slice(10);
    for (const x of old) fs.rmSync(dir + "/" + x, { force: true });
    console.log(f);
  ' "$STAMP"
}

# Swap to whatever image $IMG_NAME points at now.
swap() { dc up -d --no-build --force-recreate "$SERVICE" >/dev/null 2>&1; }

restore_db() {
  local c="$1" file="$2"
  say "Restoring the database copy $file"
  dc stop "$SERVICE" >/dev/null 2>&1 || true
  docker run --rm --volumes-from "$c" --entrypoint sh "$OLD_IMG" -c \
    'd="${DATA_DIR:-/data}"; cp "$1" "$d/game-night.sqlite.restoring" && rm -f "$d/game-night.sqlite-wal" "$d/game-night.sqlite-shm" && mv "$d/game-night.sqlite.restoring" "$d/game-night.sqlite"' _ "$file"
  dc up -d --no-build "$SERVICE" >/dev/null 2>&1
}

status() {
  local c; c="$(cid)"
  [ -n "$c" ] || die "The $SERVICE container isn't running."
  printf 'Running: %s  (commit %s)\n' "$(docker inspect -f '{{.Config.Image}}' "$c")" "$(short "$(label_commit "$(docker inspect -f '{{.Image}}' "$c")")")"
  if answers "$c"; then echo 'Health:  answering'; else echo 'Health:  NOT answering'; fi
  printf 'Repo:    %s\n' "$(git -C "$REPO" log -1 --format='%h %s')"
  echo 'Newest database copies:'
  docker exec "$c" sh -c 'ls -1t "${DATA_DIR:-/data}/backups" 2>/dev/null | head -n 8' | sed 's/^/  /'
  docker image inspect "$ROLLBACK_TAG" >/dev/null 2>&1 && printf 'Rollback ready: commit %s\n' "$(short "$(label_commit "$ROLLBACK_TAG")")" || echo 'Rollback: none yet'
}

# ---------------------------------------------------------------- 1. what's running
command -v docker >/dev/null || die "docker isn't installed here."
C="$(cid)"
[ -n "$C" ] && running "$C" || die "The $SERVICE container isn't running. Start it first: cd $COMPOSE_DIR && docker compose up -d $SERVICE"
OLD_IMG="$(docker inspect -f '{{.Image}}' "$C")"
IMG_NAME="$(docker inspect -f '{{.Config.Image}}' "$C")"
RUNNING_COMMIT="$(label_commit "$OLD_IMG")"

case "$MODE" in
  --status) status; exit 0 ;;
  --rollback)
    docker image inspect "$ROLLBACK_TAG" >/dev/null 2>&1 || die "No earlier version kept yet (nothing to roll back to)."
    BACK_IMG="$(docker image inspect -f '{{.Id}}' "$ROLLBACK_TAG")"
    [ "$BACK_IMG" != "$OLD_IMG" ] || die "The kept version is the one already running."
    say "Rolling back to commit $(short "$(label_commit "$BACK_IMG")") (running now: $(short "$RUNNING_COMMIT"))"
    ok "database copy: $(backup_live "$C")"
    docker tag "$OLD_IMG" "$ROLLBACK_TAG"   # so a second --rollback returns to this version
    docker tag "$BACK_IMG" "$IMG_NAME"
    swap
    if wait_healthy; then
      BACK_COMMIT="$(label_commit "$BACK_IMG")"
      [ -n "$BACK_COMMIT" ] && [ "$BACK_COMMIT" != unknown ] && git -C "$REPO" reset -q --hard "$BACK_COMMIT" 2>/dev/null || true
      say "Rolled back. The older version is answering; the night carries on."
      exit 0
    fi
    say "The older version didn't answer. Putting the newer one back."
    docker tag "$OLD_IMG" "$IMG_NAME"; swap; wait_healthy && die "Rollback failed; the newer version is running again." || die "Neither version answers. Check: docker logs $SERVICE"
    ;;
  update|--update) ;;
  *) die "Unknown option '$MODE'. Use no option, --rollback or --status." ;;
esac

answers "$C" || die "The running server isn't answering, so there's nothing safe to update from. Check: docker logs $SERVICE"
say "Running now: commit $(short "${RUNNING_COMMIT:-unknown}") · compose: $COMPOSE_DIR"

# ---------------------------------------------------------------- 2. get the new version
[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ] || die "This folder has local edits to tracked files; not touching them. (git -C $REPO status)"
OLD_COMMIT="$(git -C "$REPO" rev-parse HEAD)"
git -C "$REPO" pull --ff-only --quiet || die "git pull failed (no network, or the history diverged). Nothing changed."
NEW_COMMIT="$(git -C "$REPO" rev-parse HEAD)"
undo_git() { [ "$NEW_COMMIT" = "$OLD_COMMIT" ] || git -C "$REPO" reset -q --hard "$OLD_COMMIT"; }
if [ "$NEW_COMMIT" = "$RUNNING_COMMIT" ]; then ok "already running the newest version ($(short "$NEW_COMMIT"))"; exit 0; fi
ok "new version: $(git -C "$REPO" log -1 --format='%h %s')"

# ---------------------------------------------------------------- 3. copy the database, keep the old image
BACKUP="$(backup_live "$C")" || { undo_git; die "Couldn't copy the database. Nothing changed."; }
ok "database copy: $BACKUP"
docker tag "$OLD_IMG" "$ROLLBACK_TAG"
ok "current version kept for rollback ($ROLLBACK_TAG)"

# ---------------------------------------------------------------- 4. build (the old version keeps serving)
say "Building the new version (the night keeps running meanwhile)…"
if ! dc build --build-arg GIT_COMMIT="$NEW_COMMIT" "$SERVICE"; then
  docker tag "$OLD_IMG" "$IMG_NAME"; undo_git
  die "The build failed. The running version wasn't touched."
fi
NEW_IMG="$(docker image inspect -f '{{.Id}}' "$IMG_NAME")"
[ "$NEW_IMG" != "$OLD_IMG" ] || { ok "the build produced the same image; nothing to swap"; exit 0; }

# ---------------------------------------------------------------- 5. preflight against a copy of tonight's data
say "Preflight: the new version opens a copy of tonight's database…"
if ! PRE="$(docker run --rm --volumes-from "$C":ro --entrypoint node -w /app "$NEW_IMG" node_modules/tsx/dist/cli.mjs packages/server/src/tools/preflight.ts "$BACKUP" 2>&1)"; then
  printf '%s\n' "$PRE" | tail -n 5
  docker tag "$OLD_IMG" "$IMG_NAME"; undo_git
  die "Preflight failed. The running version wasn't touched."
fi
ok "preflight: $(printf '%s' "$PRE" | tail -n 1)"

# ---------------------------------------------------------------- 6. swap
say "Swapping (a few seconds)…"
T0=$(date +%s)
swap
# ---------------------------------------------------------------- 7. check, or roll back
if wait_healthy; then
  NC="$(cid)"
  GAP="$(docker logs "$NC" 2>&1 | grep -o 'Server was down [0-9]* s' | tail -n1 || true)"
  say "Updated $(short "$RUNNING_COMMIT") → $(short "$NEW_COMMIT") in $(( $(date +%s) - T0 )) s.${GAP:+ $GAP; the night clock skipped it.}"
  echo "  Phones, the TV and GM screens reload by themselves when nobody is typing."
  echo "  If something looks wrong: ./scripts/update.sh --rollback"
  exit 0
fi

say "The new version didn't answer within ${HEALTH_WAIT} s. Putting the old version back…"
LOG="$REPO/update-failed-$STAMP.log"
docker logs --tail 200 "$(cid)" >"$LOG" 2>&1 || true
docker tag "$OLD_IMG" "$IMG_NAME"
swap
if wait_healthy; then
  undo_git
  die "Rolled back: the old version is running again with all of tonight's data. Why it failed: $LOG"
fi
restore_db "$(cid)" "$BACKUP"
if wait_healthy; then
  undo_git
  die "Rolled back and restored the database copy from $STAMP (anything in the seconds after it is lost). Why: $LOG"
fi
die "Neither version answers. Database copy: $BACKUP. Logs: $LOG. Try: docker logs $SERVICE"
