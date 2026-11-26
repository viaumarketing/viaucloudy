#!/usr/bin/env bash
# End-to-end smoke test of the whole Compose stack, the way a NAS runs it (developers / reviewers / CI).
#
#   deploy/docker/smoke-stack.sh                    uses viaucloudy-server:local and viaucloudy-web:local
#   SERVER_IMAGE=... WEB_IMAGE=... PORT=18080 deploy/docker/smoke-stack.sh
#
# What it does, in a temporary folder (nothing in deploy/ is touched):
#   install.sh --no-start -> docker compose up -> waits for every healthcheck -> through Caddy:
#   /api/v1/health, /system/info (setupRequired), web root + security headers (no HSTS on plain HTTP),
#   owner registration, a movie library on /media/movies with a generated 20 s test movie, scan, catalog,
#   a forced HLS transcode (master + variant playlist + first segment), direct play with a Range request,
#   forged X-Forwarded-For (must not escape the per-IP sign-in limit), the internal Cloudflare Tunnel entrance
#   caddy:8090 (client IP + HSTS), process uids / capabilities, graceful stop, restart + down/up persistence,
#   backup.sh + restore.sh, the second-database guard of the scripts (the same install started under another
#   compose project from another folder, as TrueNAS / Portainer do: backup/restore/update/install must refuse,
#   --project and COMPOSE_PROJECT_NAME must work), then docker compose down -v.
#
# Environment: SERVER_IMAGE, WEB_IMAGE, PORT (default 18080), PROJECT (compose project name, default
# viaucloudy-smoke), WORKDIR (default: a new temporary folder), KEEP=1 to leave the stack running.
# Needs docker (Compose v2), curl and jq. Run as root (the installer and backup scripts chown files).
set -euo pipefail

SERVER_IMAGE=${SERVER_IMAGE:-viaucloudy-server:local}
WEB_IMAGE=${WEB_IMAGE:-viaucloudy-web:local}
PORT=${PORT:-18080}
PROJECT=${PROJECT:-viaucloudy-smoke}
WORKDIR=${WORKDIR:-$(mktemp -d "${TMPDIR:-/tmp}/viaucloudy-smoke.XXXXXX")}
KEEP=${KEEP:-0}
DEPLOY=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
STACK=$WORKDIR/stack
MEDIA=$WORKDIR/media
OUT=$WORKDIR/out
BASE=http://127.0.0.1:$PORT
MOVIE="$MEDIA/movies/Test Movie (2020)/Test Movie (2020).mp4"
PUID_TEST=1234
PGID_TEST=2345
NAS_PROJECT=$PROJECT-nasui
NAS_DIR=$WORKDIR/nasui

step() { printf '\n\033[1m### %s\033[0m\n' "$*"; }
ok() { printf '  ok: %s\n' "$*"; }
fail() {
  printf '\033[1;31mFAIL:\033[0m %s\n' "$*" >&2
  if [[ -f $STACK/.env ]]; then
    dc ps -a >&2 || true
    dc logs --tail 60 >&2 || true
  fi
  exit 1
}
dc() { (cd "$STACK" && docker compose "$@"); }
cleanup() {
  if [[ $KEEP == 1 ]]; then
    echo "Stack left running in $STACK (project $PROJECT). Remove with: (cd $STACK && docker compose down -v) && rm -rf $WORKDIR"
    return
  fi
  if [[ -f $NAS_DIR/.env ]]; then (cd "$NAS_DIR" && docker compose -p "$NAS_PROJECT" down -v >/dev/null 2>&1) || true; fi
  if [[ -f $STACK/.env ]]; then dc down -v --remove-orphans >/dev/null 2>&1 || true; fi
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

for tool in docker curl jq; do command -v "$tool" >/dev/null || fail "$tool is required"; done
docker image inspect "$SERVER_IMAGE" >/dev/null 2>&1 || fail "image $SERVER_IMAGE not found (build it first, see README-dev.md)"
docker image inspect "$WEB_IMAGE" >/dev/null 2>&1 || fail "image $WEB_IMAGE not found (build it first, see README-dev.md)"
mkdir -p "$OUT"

# Last JSON body is kept in $OUT/last.json; prints the HTTP status.
TOKEN=""
api() {
  local method=$1 path=$2 data=${3-}
  local args=(-s -o "$OUT/last.json" -w '%{http_code}' -X "$method" -H 'content-type: application/json')
  [[ -n $TOKEN ]] && args+=(-H "authorization: Bearer $TOKEN")
  [[ -n $data ]] && args+=(--data "$data")
  curl "${args[@]}" "$BASE/api/v1$path"
}
field() { jq -r "$1" "$OUT/last.json"; }
# Resolves a playlist entry against the playlist URL (all entries are relative paths with ?token=).
resolve() { printf '%s/%s' "${1%/*}" "$2"; }
login_ip() { sleep 1; dc logs --no-log-prefix server 2>/dev/null | grep '"url":"/api/v1/auth/login' | tail -1 | jq -r .req.remoteAddress; }

wait_healthy() { # <service> [timeout] [project]
  local service=$1 timeout=${2:-240} project=${3:-$PROJECT} id status="" waited=0
  while ((waited < timeout)); do
    id=$(docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$service" | head -n 1)
    if [[ -n $id ]]; then
      status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id")
      [[ $status == healthy ]] && { ok "$service healthy after ${waited}s"; return 0; }
    fi
    sleep 3
    waited=$((waited + 3))
  done
  fail "$service did not become healthy (last status: ${status:-none})"
}

# -------------------------------------------------------------------------------------------------------------
step "install into $STACK"
mkdir -p "$(dirname "$MOVIE")"
docker run --rm --entrypoint ffmpeg -v "$MEDIA:/m" "$SERVER_IMAGE" -hide_banner -loglevel error \
  -f lavfi -i testsrc2=size=1280x720:rate=24 -f lavfi -i sine=frequency=440:sample_rate=48000 -t 20 \
  -c:v libx264 -pix_fmt yuv420p -preset veryfast -g 48 -c:a aac -b:a 128k -movflags +faststart \
  "/m/movies/Test Movie (2020)/Test Movie (2020).mp4"
chmod -R a+rX "$MEDIA"
"$DEPLOY/scripts/install.sh" --yes --no-start --dir "$STACK" --media "$MEDIA" --port "$PORT" --public-url "$BASE" \
  --hw none --puid "$PUID_TEST" --pgid "$PGID_TEST" --tz Europe/Amsterdam >/dev/null
cat >"$STACK/docker-compose.smoke.yml" <<EOF
services:
  server:
    image: $SERVER_IMAGE
  web:
    image: $WEB_IMAGE
EOF
printf 'COMPOSE_PROJECT_NAME=%s\nCOMPOSE_FILE=docker-compose.yml:docker-compose.smoke.yml\n' "$PROJECT" >>"$STACK/.env"
[[ $(stat -c %a "$STACK/.env") == 600 ]] || fail ".env is not private (mode $(stat -c %a "$STACK/.env"))"
grep -Eq '^POSTGRES_PASSWORD=[0-9a-f]{48}$' "$STACK/.env" || fail "no generated POSTGRES_PASSWORD in .env"
ok ".env written (mode 600, generated database password)"

step "docker compose up"
dc up -d --quiet-pull >"$OUT/up.log" 2>&1 || { cat "$OUT/up.log" >&2; fail "docker compose up failed"; }
for service in db server web caddy; do wait_healthy "$service"; done
published=$(docker ps --filter "label=com.docker.compose.project=$PROJECT" --format '{{.Names}} {{.Ports}}' | grep -- '->' || true)
[[ $(grep -c . <<<"$published") == 1 && $published == *caddy* ]] || fail "only caddy may publish ports, got: $published"
ok "only caddy publishes a port"

# -------------------------------------------------------------------------------------------------------------
step "health, system info, web root, headers"
[[ $(api GET /health) == 200 && $(field .database) == ok ]] || fail "/api/v1/health"
ok "health: $(tr -d '\n' <"$OUT/last.json")"
[[ $(api GET /system/info) == 200 && $(field .setupRequired) == true ]] || fail "/system/info setupRequired"
ok "system/info setupRequired=true"
code=$(curl -s -o "$OUT/root.html" -w '%{http_code}' "$BASE/")
[[ $code == 200 ]] || fail "web root answered $code"
ok "web root 200"
curl -s -D "$OUT/root.headers" -o /dev/null -H 'X-Forwarded-Proto: https' "$BASE/"
for h in x-content-type-options referrer-policy content-security-policy x-frame-options permissions-policy; do
  grep -qi "^$h:" "$OUT/root.headers" || fail "missing header $h"
done
if grep -qi '^strict-transport-security:' "$OUT/root.headers"; then fail "HSTS sent over plain HTTP"; fi
ok "security headers present, no HSTS on plain HTTP (even with a forged X-Forwarded-Proto)"

step "owner account"
code=$(api POST /auth/register '{"email":"owner@example.com","password":"correct-horse-9","displayName":"Owner","device":{"name":"smoke","platform":"web"}}')
[[ $code == 200 && $(field .user.role) == owner ]] || fail "register answered $code: $(cat "$OUT/last.json")"
TOKEN=$(field .accessToken)
api GET /profiles >/dev/null
profile=$(field '.[0].id')
[[ $(api POST /auth/profile "{\"profileId\":\"$profile\"}") == 200 ]] || fail "profile selection"
TOKEN=$(field .accessToken)
ok "owner registered, profile selected"

step "library + scan"
code=$(api POST /admin/libraries '{"name":"Movies","type":"movies","paths":["/media/movies"]}')
[[ $code == 200 || $code == 201 ]] || fail "create library answered $code: $(cat "$OUT/last.json")"
library=$(field .id)
[[ $(api POST "/admin/libraries/$library/scan" '{"full":true}') == 200 ]] || fail "scan request"
files=0 state=""
for _ in $(seq 1 60); do
  api GET /admin/libraries/scan-status >/dev/null
  state=$(field ".[] | select(.libraryId == \"$library\") | .state")
  api GET "/admin/libraries/$library" >/dev/null
  files=$(field .fileCount)
  [[ $state == idle && $files -ge 1 ]] && break
  sleep 2
done
[[ $files -ge 1 ]] || fail "the scan found no files (state $state)"
api GET '/admin/titles?q=Test' >/dev/null
title=$(field '.items[0].id')
[[ -n $title && $title != null ]] || fail "the test movie is not in the catalog"
[[ $(api GET "/titles/$title") == 200 ]] || fail "GET /titles/$title"
ok "scan found $files file(s); title \"$(field .title)\" ($title)"

step "playback: forced transcode (HLS)"
caps='{"platform":"web","containers":["ts"],"videoCodecs":["h264"],"audioCodecs":["aac"],"maxResolution":{"width":640,"height":360},"hdr":[],"supportsHls":true,"supportsDirectPlay":false}'
[[ $(api POST /playback/start "{\"titleId\":\"$title\",\"capabilities\":$caps}") == 200 ]] || fail "playback/start: $(cat "$OUT/last.json")"
[[ $(field .method) == transcode ]] || fail "expected a transcode, got $(field .method)"
session=$(field .sessionId)
master=$BASE$(field .streamUrl)
[[ $(curl -s -o "$OUT/master.m3u8" -w '%{http_code}' "$master") == 200 ]] || fail "master playlist"
variant=$(resolve "$master" "$(grep -v '^#' "$OUT/master.m3u8" | grep -m1 .)")
[[ $(curl -s -o "$OUT/index.m3u8" -w '%{http_code}' "$variant") == 200 ]] || fail "variant playlist"
segment=$(resolve "$variant" "$(grep -v '^#' "$OUT/index.m3u8" | grep -m1 .)")
result=$(curl -s -o "$OUT/segment" -w '%{http_code} %{content_type} %{size_download} %{time_total}' --max-time 300 "$segment")
read -r code type size seconds <<<"$result"
[[ $code == 200 && $size -gt 10000 ]] || fail "first segment: $result"
ok "master + variant playlist + first segment ($type, $size bytes, ${seconds}s)"
api POST "/playback/$session/stop" '{"positionMs":5000}' >/dev/null

step "playback: direct play with a Range request"
caps='{"platform":"web","containers":["mp4","mov"],"videoCodecs":["h264"],"audioCodecs":["aac"],"maxResolution":{"width":1920,"height":1080},"hdr":[],"supportsHls":true,"supportsDirectPlay":true}'
[[ $(api POST /playback/start "{\"titleId\":\"$title\",\"capabilities\":$caps}") == 200 ]] || fail "playback/start (direct)"
[[ $(field .method) == direct_play ]] || fail "expected direct play, got $(field .method)"
session=$(field .sessionId)
code=$(curl -s -o "$OUT/range" -w '%{http_code}' -H 'Range: bytes=1000-1999' -H 'Accept-Encoding: gzip, zstd' "$BASE$(field .streamUrl)")
[[ $code == 206 ]] || fail "range request answered $code"
cmp -s "$OUT/range" <(tail -c +1001 "$MOVIE" | head -c 1000) || fail "range bytes differ from the file"
ok "206 Partial Content, bytes identical to the file, not compressed"
api POST "/playback/$session/stop" '{"positionMs":1000}' >/dev/null

step "client address: forged X-Forwarded-For from the LAN"
codes=""
for i in $(seq 1 12); do
  codes+="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H "X-Forwarded-For: 203.0.113.$i" \
    --data "{\"email\":\"nobody$i@example.com\",\"password\":\"wrong-pass-1\",\"device\":{\"name\":\"x\",\"platform\":\"web\"}}" \
    "$BASE/api/v1/auth/login") "
done
[[ $codes == *429* ]] || fail "12 sign-in attempts with forged addresses were never rate limited: $codes"
[[ $(login_ip) != 203.0.113.* ]] || fail "the server believed a forged X-Forwarded-For"
ok "forged header ignored (server saw $(login_ip)), limit enforced: $codes"

step "internal tunnel entrance caddy:8090"
network=$(docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}' "$(dc ps -q caddy)" | awk '{print $1}')
docker run --rm --network "$network" --entrypoint wget caddy:2.11-alpine -q -O /dev/null \
  --header 'X-Forwarded-For: 203.0.113.50, 198.51.100.77' --header 'content-type: application/json' \
  --post-data '{"email":"nobody@example.com","password":"wrong-pass-1","device":{"name":"x","platform":"web"}}' \
  http://caddy:8090/api/v1/auth/login >/dev/null 2>&1 || true
[[ $(login_ip) == 198.51.100.77 ]] || fail "via caddy:8090 the server saw $(login_ip), expected 198.51.100.77"
# (Output captured first: `cmd | grep -q` under pipefail fails at random when grep exits before cmd is done.)
headers=$(docker run --rm --network "$network" --entrypoint wget caddy:2.11-alpine -q -S -O /dev/null \
  --header 'X-Forwarded-Proto: https' http://caddy:8090/ 2>&1 || true)
grep -qi strict-transport-security <<<"$headers" || fail "no HSTS behind the trusted TLS-terminating tunnel"
if curl -s -m 3 -o /dev/null "http://127.0.0.1:8090/"; then fail "port 8090 is reachable from the host"; fi
ok "visitor address taken from the right end of X-Forwarded-For, HSTS for tunnel HTTPS, 8090 not published"

step "processes, capabilities, folders"
docker top "$(dc ps -q server)" -eo pid,uid,gid,args | sed 's/^/  /'
# shellcheck disable=SC2016 # expanded inside the container
status=$(dc exec -T server sh -c 'cat /proc/$(pgrep -x node)/status')
[[ $(awk '/^Uid:/ {print $2}' <<<"$status") == "$PUID_TEST" ]] || fail "the server does not run as PUID $PUID_TEST"
[[ $(awk '/^CapEff:/ {print $2}' <<<"$status") == 0000000000000000 ]] || fail "the server process has capabilities"
[[ $(awk '/^NoNewPrivs:/ {print $2}' <<<"$status") == 1 ]] || fail "no-new-privileges is not set"
[[ $(stat -c %u:%g "$STACK/data/config/secret.key") == "$PUID_TEST:$PGID_TEST" ]] || fail "secret.key owner"
[[ $(stat -c %a "$STACK/data/config/secret.key") == 600 ]] || fail "secret.key is not private"
if dc exec -T server touch /media/probe 2>/dev/null; then fail "/media is writable"; fi
for service in web caddy db; do
  [[ $(docker inspect -f '{{.HostConfig.CapDrop}}' "$(dc ps -q "$service")") == "[ALL]" ]] || fail "$service keeps default capabilities"
done
ok "server runs as $PUID_TEST:$PGID_TEST without capabilities; secret key private; /media read-only; caps dropped"
dc logs --no-log-prefix server 2>&1 | grep '^\[viaucloudy\]' | sed 's/^/  /'
errors=$(dc logs --no-log-prefix server 2>&1 | grep -cE '"level":(50|60)' || true)
[[ $errors == 0 ]] || fail "$errors error lines in the server log"
ok "no error lines in the server log"

step "graceful stop, restart and persistence"
start=$SECONDS
dc stop server >/dev/null 2>&1
((SECONDS - start < 15)) || fail "the server needed $((SECONDS - start))s to stop (SIGTERM not delivered?)"
server_log=$(dc logs --no-log-prefix server 2>&1)
grep -q '"msg":"shutting down"' <<<"$server_log" || fail "no graceful shutdown in the log"
ok "server stopped gracefully in $((SECONDS - start))s"
dc restart >/dev/null 2>&1
for service in db server web caddy; do wait_healthy "$service"; done
TOKEN=""
[[ $(api GET /system/info) == 200 && $(field .setupRequired) == false ]] || fail "data lost after restart"
dc down >/dev/null 2>&1
dc up -d >/dev/null 2>&1
wait_healthy server
code=$(api POST /auth/login '{"email":"owner@example.com","password":"correct-horse-9","device":{"name":"smoke","platform":"web"}}')
[[ $code == 200 ]] || fail "owner login after down/up answered $code"
ok "owner account and settings survive restart and down/up"

step "backup + restore"
"$STACK/scripts/backup.sh" --keep 2 >"$OUT/backup.log" 2>&1 || { cat "$OUT/backup.log" >&2; fail "backup.sh failed"; }
backup=$(find "$STACK/backups" -mindepth 1 -maxdepth 1 -type d -name 'viaucloudy-*' | sort | tail -n 1)
for f in database.dump config.tar.gz settings.tar.gz MANIFEST.txt; do [[ -s $backup/$f ]] || fail "backup misses $f"; done
"$STACK/scripts/restore.sh" --yes latest >"$OUT/restore.log" 2>&1 || { cat "$OUT/restore.log" >&2; fail "restore.sh failed"; }
TOKEN=""
code=$(api POST /auth/login '{"email":"owner@example.com","password":"correct-horse-9","device":{"name":"smoke","platform":"web"}}')
[[ $code == 200 ]] || fail "owner login after restore answered $code"
ok "backup $(basename "$backup") restored, owner can sign in"

# -------------------------------------------------------------------------------------------------------------
step "second-database guard: the same install run by a NAS app manager under another project name"
# Like TrueNAS (ix-<app>) or Portainer: its own copy of the files elsewhere, its own project name, same data.
mkdir -p "$NAS_DIR"
cp -r "$STACK"/docker-compose*.yml "$STACK/caddy" "$NAS_DIR/"
grep -vE '^(COMPOSE_PROJECT_NAME|DATA_PATH|TRANSCODE_PATH)=' "$STACK/.env" >"$NAS_DIR/.env"
printf 'DATA_PATH=%s\nTRANSCODE_PATH=%s\n' "$STACK/data" "$STACK/data/transcode" >>"$NAS_DIR/.env"
nas() { (cd "$NAS_DIR" && docker compose -p "$NAS_PROJECT" "$@"); }
ours() { docker ps -aq --filter "label=com.docker.compose.project=$PROJECT"; }
expect_refusal() { # <what> <command...>: must fail with the guard message and create no container in PROJECT
  local what=$1 output
  shift
  if output=$("$@" 2>&1); then fail "$what did not refuse: $output"; fi
  grep -q 'second database' <<<"$output" || fail "$what failed for another reason: $output"
  [[ -z $(ours) ]] || fail "$what created containers in project $PROJECT"
  ok "$what refuses: $(grep -m1 -o 'used by the container [^,]*' <<<"$output")"
}
dc down >/dev/null 2>&1
nas up -d >/dev/null 2>&1
wait_healthy server 240 "$NAS_PROJECT"
expect_refusal "backup.sh" "$STACK/scripts/backup.sh"
expect_refusal "restore.sh" "$STACK/scripts/restore.sh" --yes latest
expect_refusal "update.sh" "$STACK/scripts/update.sh" --no-backup
expect_refusal "install.sh (re-run)" "$DEPLOY/scripts/install.sh" --yes --dir "$STACK"
"$STACK/scripts/backup.sh" --project "$NAS_PROJECT" --keep 5 >/dev/null || fail "backup.sh --project $NAS_PROJECT"
ok "backup.sh --project $NAS_PROJECT works"
if output=$("$STACK/scripts/update.sh" --project "$NAS_PROJECT" --no-backup 2>&1); then fail "update.sh recreated containers of another folder"; fi
grep -qF "was started from $NAS_DIR" <<<"$output" || fail "update.sh --project: $output"
ok "update.sh --project refuses to recreate containers created from $NAS_DIR"

nas stop >/dev/null 2>&1
expect_refusal "backup.sh (database stopped)" "$STACK/scripts/backup.sh"
nas_db=$(docker ps -aq --filter "label=com.docker.compose.project=$NAS_PROJECT" --filter label=com.docker.compose.service=db)
sed -i "s/^COMPOSE_PROJECT_NAME=.*/COMPOSE_PROJECT_NAME=$NAS_PROJECT/" "$STACK/.env"
"$STACK/scripts/backup.sh" --keep 5 >/dev/null || fail "backup.sh with COMPOSE_PROJECT_NAME=$NAS_PROJECT in .env"
[[ $(docker inspect -f '{{.State.Running}}' "$nas_db") == false ]] || fail "backup.sh left the stopped database running"
[[ -z $(ours) ]] || fail "backup.sh created containers in project $PROJECT"
ok "COMPOSE_PROJECT_NAME in .env honoured; the stopped database was started for the dump and stopped again"
sed -i "s/^COMPOSE_PROJECT_NAME=.*/COMPOSE_PROJECT_NAME=$PROJECT/" "$STACK/.env"
nas down >/dev/null 2>&1
dc up -d >/dev/null 2>&1
wait_healthy server
TOKEN=""
code=$(api POST /auth/login '{"email":"owner@example.com","password":"correct-horse-9","device":{"name":"smoke","platform":"web"}}')
[[ $code == 200 ]] || fail "owner login after the guard tests answered $code"
ok "database intact after switching projects"

step "done"
echo "All checks passed."
