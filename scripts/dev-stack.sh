#!/usr/bin/env bash
# ViauCloudy local dev stack: Postgres database + media server + web app + demo data, isolated per STACK_NAME
# so several stacks (different names and ports) can run side by side. See docs/DEMO.md.
#
#   scripts/dev-stack.sh up                 create DB, seed when empty, start server + web, print URLs/credentials
#   scripts/dev-stack.sh down [--purge]     stop this stack's processes (--purge also drops its DB, state and build dir)
#   scripts/dev-stack.sh status             processes, health, URLs
#   scripts/dev-stack.sh seed [--reset]     (re)seed the demo data (--reset wipes app data; restarts the server)
#   scripts/dev-stack.sh check              end-to-end API checks against the running stack (exit 1 on failure)
#   scripts/dev-stack.sh list               every stack on this machine
#
# Settings (environment): STACK_NAME (dev), SERVER_PORT (4000), WEB_PORT (3000), WEB (1; 0 = server only),
# WEB_MODE (dev | prod), HOST (127.0.0.1; 0.0.0.0 = reachable from the LAN), PG_URL (postgres://postgres:postgres@localhost:5432),
# DEMO_MEDIA_DIR (/tmp/viaucloudy-demo-media), MEDIA_ROOTS (extra roots), SEED (1; 0 = never auto-seed),
# LOG_LEVEL (info), SERVER_WATCH (0; 1 = restart the server on source changes), WEB_BUILD (prod: 1 = rebuild).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HELPERS="$ROOT/scripts/dev-stack/helpers.mjs"
TSX="$ROOT/node_modules/.bin/tsx"
NEXT="$ROOT/node_modules/.bin/next"

die() { echo "dev-stack: $*" >&2; exit 1; }
info() { echo "[$STACK_NAME] $*"; }

CMD="${1:-help}"
[ $# -gt 0 ] && shift

STACK_NAME="${STACK_NAME:-dev}"
case "$STACK_NAME" in '' | *[!a-z0-9_]*) die "STACK_NAME may only contain a-z, 0-9 and _ (got '$STACK_NAME')" ;; esac
STATE_DIR="/tmp/viaucloudy-stack-$STACK_NAME"
STATE_FILE="$STATE_DIR/stack.env"
PID_DIR="$STATE_DIR/pids"
LOG_DIR="$STATE_DIR/logs"

# State lives in a predictable /tmp path and stack.env is sourced: only trust it when this user owns it and nobody
# else can write it (otherwise another local user could plant commands in it).
trusted_path() { # path
  [ -e "$1" ] || return 0
  [ ! -L "$1" ] && [ -O "$1" ] || return 1
  case "$(ls -ld "$1" | cut -c6,9)" in *w*) return 1 ;; esac
}
for p in "$STATE_DIR" "$STATE_FILE"; do
  trusted_path "$p" || die "refusing to use $p: it is not owned by $(id -un), or is a symlink, or others can write to it"
done

# Settings of a stack are remembered in its state file. `up` takes the environment first (then the remembered
# values, then the defaults); every other command uses the remembered values first, so they only need STACK_NAME.
if [ -f "$STATE_FILE" ]; then
  # shellcheck disable=SC1090
  saved() { (set +u; source "$STATE_FILE"; eval "printf '%s' \"\${$1:-}\""); }
else
  saved() { :; }
fi
setting() { # name default
  local env_value="${!1:-}" saved_value
  saved_value="$(saved "$1")"
  if [ "$CMD" = up ]; then
    printf '%s' "${env_value:-${saved_value:-$2}}"
  else
    printf '%s' "${saved_value:-${env_value:-$2}}"
  fi
}

SERVER_PORT="$(setting SERVER_PORT 4000)"
WEB_PORT="$(setting WEB_PORT 3000)"
WEB="$(setting WEB 1)"
WEB_MODE="$(setting WEB_MODE dev)"
HOST="$(setting HOST 127.0.0.1)"
PG_URL="$(setting PG_URL postgres://postgres:postgres@localhost:5432)"
PG_URL="${PG_URL%/}"
DEMO_MEDIA_DIR="$(setting DEMO_MEDIA_DIR /tmp/viaucloudy-demo-media)"
case "$DEMO_MEDIA_DIR" in /*) ;; *) DEMO_MEDIA_DIR="$PWD/$DEMO_MEDIA_DIR" ;; esac
EXTRA_MEDIA_ROOTS="$(setting MEDIA_ROOTS '')"
LOG_LEVEL="$(setting LOG_LEVEL info)"
SERVER_WATCH="$(setting SERVER_WATCH 0)"
DB_NAME="viaucloudy_$STACK_NAME"
DATABASE_URL="$PG_URL/$DB_NAME"
SERVER_URL="http://localhost:$SERVER_PORT"
WEB_URL="http://localhost:$WEB_PORT"
case "$WEB_MODE" in dev | prod) ;; *) die "WEB_MODE must be dev or prod" ;; esac

# ---- processes ---------------------------------------------------------------------------------------------
# Each process runs in its own process group (setsid, or perl setpgrp on macOS) so `down` can stop it together
# with its children. Pid files hold the pid and the process start time (guards against pid reuse).

start_time() { ps -o lstart= -p "$1" 2>/dev/null | sed 's/^ *//'; }

start_group() { # name dir logfile command…
  local name="$1" dir="$2" log="$3"
  shift 3
  make_state_dirs
  if command -v setsid >/dev/null 2>&1; then
    (cd "$dir" && exec setsid "$@") >>"$log" 2>&1 </dev/null &
  else
    (cd "$dir" && exec perl -e 'setpgrp(0, 0); exec @ARGV or die "exec: $!\n"' "$@") >>"$log" 2>&1 </dev/null &
  fi
  local pid=$!
  sleep 0.2
  printf '%s\n%s\n' "$pid" "$(start_time "$pid")" >"$PID_DIR/$name.pid"
}

pid_of() { # name → pid when that process (or its group) is still ours and alive
  local file="$PID_DIR/$1.pid"
  [ -f "$file" ] || return 1
  local pid started
  pid="$(sed -n 1p "$file")"
  started="$(sed -n 2p "$file")"
  [ -n "$pid" ] || return 1
  if kill -0 "$pid" 2>/dev/null; then
    [ "$(start_time "$pid")" = "$started" ] || return 1 # pid reused by another process
    echo "$pid"
    return 0
  fi
  # Leader gone but children of its group still alive (a pgid cannot be reused while the group exists).
  if kill -0 -- "-$pid" 2>/dev/null; then
    echo "$pid"
    return 0
  fi
  return 1
}

stop_group() { # name
  local pid
  if pid="$(pid_of "$1")"; then
    kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
    for _ in $(seq 1 75); do
      kill -0 -- "-$pid" 2>/dev/null || break
      sleep 0.2
    done
    kill -KILL -- "-$pid" 2>/dev/null || true
    info "stopped $1 (pid $pid)"
  fi
  rm -f "$PID_DIR/$1.pid"
}

port_in_use() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

http_code() { curl -s -o /dev/null -w '%{http_code}' --max-time "${2:-5}" "$1" 2>/dev/null || true; }

wait_for() { # name url timeout-seconds accept-regex
  local name="$1" url="$2" timeout="$3" accept="$4" code="" deadline=$((SECONDS + $3))
  while [ "$SECONDS" -lt "$deadline" ]; do
    code="$(http_code "$url" "$(((deadline - SECONDS) > 30 ? 30 : (deadline - SECONDS) + 1))")"
    if [[ "$code" =~ $accept ]]; then return 0; fi
    if ! pid_of "$name" >/dev/null; then
      echo "--- last lines of $LOG_DIR/$name.log ---" >&2
      tail -n 40 "$LOG_DIR/$name.log" >&2 || true
      die "$name exited before $url answered"
    fi
    sleep 1
  done
  die "$name did not answer at $url within ${timeout}s (last HTTP status: ${code:-none}); see $LOG_DIR/$name.log"
}

# ---- postgres -----------------------------------------------------------------------------------------------

ensure_postgres() {
  node "$HELPERS" pg-ping "$PG_URL/postgres" && return 0
  case "$PG_URL" in
    *@localhost:5432 | *@127.0.0.1:5432) ;;
    *) die "Postgres is not reachable at $PG_URL" ;;
  esac
  command -v docker >/dev/null 2>&1 || die "Postgres is not reachable at $PG_URL and Docker is not installed"
  info "Postgres not reachable; starting Docker container viaucloudy-postgres (postgres:16-alpine)"
  if docker ps -a --format '{{.Names}}' | grep -qx viaucloudy-postgres; then
    docker start viaucloudy-postgres >/dev/null
  else
    docker run -d --name viaucloudy-postgres -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16-alpine >/dev/null
  fi
  for _ in $(seq 1 60); do
    node "$HELPERS" pg-ping "$PG_URL/postgres" && return 0
    sleep 1
  done
  die "the Postgres container did not become ready"
}

# ---- pieces -------------------------------------------------------------------------------------------------

# The state dir holds the server's secret key (config/) and logs: keep it private to this user.
make_state_dirs() { (umask 077 && mkdir -p "$STATE_DIR" "$PID_DIR" "$LOG_DIR" "$STATE_DIR/config" "$STATE_DIR/transcode"); }

save_state() {
  make_state_dirs
  {
    for var in STACK_NAME SERVER_PORT WEB_PORT WEB WEB_MODE HOST PG_URL DEMO_MEDIA_DIR LOG_LEVEL SERVER_WATCH DB_NAME DATABASE_URL SERVER_URL WEB_URL; do
      printf '%s=%q\n' "$var" "${!var}"
    done
    printf 'MEDIA_ROOTS=%q\n' "$EXTRA_MEDIA_ROOTS"
    printf 'API_URL=%q\n' "$SERVER_URL/api/v1"
    printf 'CONFIG_DIR=%q\n' "$STATE_DIR/config"
  } >"$STATE_FILE"
}

media_roots() { printf '%s%s' "$DEMO_MEDIA_DIR" "${EXTRA_MEDIA_ROOTS:+,$EXTRA_MEDIA_ROOTS}"; }

public_url() { if [ "$WEB" = 1 ]; then echo "$WEB_URL"; else echo "$SERVER_URL"; fi; }

server_env() { # fills SERVER_ENV with the server's environment (also used by the seed)
  SERVER_ENV=(NODE_ENV=development "PORT=$SERVER_PORT" "HOST=$HOST" "DATABASE_URL=$DATABASE_URL" "CONFIG_DIR=$STATE_DIR/config"
    "TRANSCODE_DIR=$STATE_DIR/transcode" "MEDIA_ROOTS=$(media_roots)" "PUBLIC_URL=$(public_url)" "LOG_LEVEL=$LOG_LEVEL")
}

run_seed() { # extra seed args… (returns 1 when the seed fails; callers decide what happens next)
  [ -x "$TSX" ] || die "tsx not found; run pnpm install first"
  make_state_dirs
  info "seeding demo data into $DB_NAME (log: $LOG_DIR/seed.log)"
  server_env
  if ! (cd "$ROOT/apps/server" && env "${SERVER_ENV[@]}" "$TSX" scripts/seed-demo.ts --media-dir "$DEMO_MEDIA_DIR" "$@") 2>&1 | tee -a "$LOG_DIR/seed.log"; then
    echo "dev-stack: seeding failed (see $LOG_DIR/seed.log)" >&2
    return 1
  fi
}

start_server() {
  pid_of server >/dev/null && return 0
  port_in_use "$SERVER_PORT" && die "port $SERVER_PORT is already in use (set SERVER_PORT)"
  [ -x "$TSX" ] || die "tsx not found; run pnpm install first"
  make_state_dirs
  local watch=()
  server_env
  [ "$SERVER_WATCH" = 1 ] && watch=(watch)
  info "starting server on $SERVER_URL (log: $LOG_DIR/server.log)"
  start_group server "$ROOT/apps/server" "$LOG_DIR/server.log" env "${SERVER_ENV[@]}" "$TSX" ${watch[@]+"${watch[@]}"} src/index.ts "--viaucloudy-stack=$STACK_NAME"
  wait_for server "http://127.0.0.1:$SERVER_PORT/api/v1/health" 120 '^200$'
}

# The default stack uses apps/web/.next; every other stack gets its own build dir, so several `next dev` servers
# can run side by side (Next allows one dev server per build dir).
web_dist_dir() { if [ "$STACK_NAME" = dev ]; then echo .next; else echo ".next-stack-$STACK_NAME"; fi; }

# ---- files Next.js rewrites ---------------------------------------------------------------------------------
# `next dev` and `next build` rewrite apps/web/next-env.d.ts (it imports <build dir>/[dev/]types/…) and add their
# build dir's type folders to the `include` of apps/web/tsconfig.json. Next 16 has no option against it (next-env.d.ts
# is always written next to the config, for the configured distDir), so the stack undoes it instead: `up` keeps a
# copy of both files before Next starts and `down` puts it back once Next has stopped, but only when the build
# directory is the only difference (anything else changed meanwhile is left alone). Without a copy (a stack started
# by an older version of this script) the committed files are the reference.
WEB_FILES_DIR="$STATE_DIR/web-files"

IFS= read -r -d '' RESTORE_WEB_FILES_JS <<'JS' || true
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const [webDir, copyDir, repoRoot] = process.argv.slice(1);
// Type folders of a build dir other than the default .next (per-stack dev dirs, NEXT_DIST_DIR builds).
const EXTRA_TYPES = /^\.next-[A-Za-z0-9._-]+\/(?:dev\/)?types\/\*\*\/\*\.ts$/;
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const committed = (name) => {
  try {
    return execFileSync('git', ['-C', repoRoot, 'show', `HEAD:apps/web/${name}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch { return null; }
};
const write = (file, content) => {
  const tmp = `${file}.dev-stack-${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, { mode: fs.statSync(file).mode & 0o777 });
  fs.renameSync(tmp, file);
};
const files = {
  // Only the build dir differs: `./<dir>/types/…` or `./<dir>/dev/types/…`. Back to `.next`, as committed.
  'next-env.d.ts': (current, reference) => {
    const shape = (s) => s.replace(/\.\/\.next[A-Za-z0-9._-]*\/(?:dev\/)?types\//g, './<build dir>/types/');
    if (shape(current) !== shape(reference)) return null;
    return reference.replace(/\.\/\.next-[A-Za-z0-9._-]+\//g, './.next/');
  },
  // Only extra build dirs' type folders were added to `include`.
  'tsconfig.json': (current, reference) => {
    let cur, ref;
    try { cur = JSON.parse(current); ref = JSON.parse(reference); } catch { return null; }
    const strip = (cfg) => Array.isArray(cfg?.include) ? { ...cfg, include: cfg.include.filter((e) => !EXTRA_TYPES.test(e)) } : cfg;
    if (JSON.stringify(strip(cur)) !== JSON.stringify(strip(ref))) return null;
    return JSON.stringify(strip(ref)) === JSON.stringify(ref) ? reference : `${JSON.stringify(strip(ref), null, 2)}\n`;
  },
};
for (const [name, restore] of Object.entries(files)) {
  const file = path.join(webDir, name);
  const current = read(file);
  const reference = (copyDir && read(path.join(copyDir, name))) ?? committed(name);
  if (current === null || reference === null) continue;
  const restored = restore(current, reference);
  if (restored === null) console.log(`kept apps/web/${name}: it has other changes than the build directory`);
  else if (restored !== current) { write(file, restored); console.log(`restored apps/web/${name}`); }
}
JS

restore_web_files() {
  local out rc=0 line
  out="$(node -e "$RESTORE_WEB_FILES_JS" "$ROOT/apps/web" "$WEB_FILES_DIR" "$ROOT" 2>&1)" || rc=$?
  if [ "$rc" != 0 ]; then
    info "WARNING: could not check apps/web/next-env.d.ts and tsconfig.json (copy kept in $WEB_FILES_DIR): $out"
    return 0
  fi
  if [ -n "$out" ]; then
    while IFS= read -r line; do info "$line"; done <<<"$out"
  fi
  rm -rf "$WEB_FILES_DIR"
}

snapshot_web_files() {
  # A copy left by a stack that was not brought down first puts its files back.
  [ -d "$WEB_FILES_DIR" ] && restore_web_files
  (umask 077 && mkdir -p "$WEB_FILES_DIR")
  local name
  for name in next-env.d.ts tsconfig.json; do
    [ -f "$ROOT/apps/web/$name" ] && cp "$ROOT/apps/web/$name" "$WEB_FILES_DIR/$name"
  done
  return 0
}

start_web() {
  [ "$WEB" = 1 ] || return 0
  pid_of web >/dev/null && return 0
  local web_dir="$ROOT/apps/web"
  [ -x "$NEXT" ] || die "next not found; run pnpm install first"
  local dist_dir
  dist_dir="$(web_dist_dir)"
  if [ "$WEB_MODE" = dev ]; then
    local holder
    holder="$(node "$HELPERS" next-dev-lock "$web_dir" "$dist_dir" || true)"
    if [ -n "$holder" ]; then
      info "WARNING: stack '$STACK_NAME' already has a 'next dev' server in apps/web/$dist_dir (pid/url: $holder)."
      info "         This stack runs without its own web app."
      WEB_SKIPPED=1
      return 0
    fi
  fi
  port_in_use "$WEB_PORT" && die "port $WEB_PORT is already in use (set WEB_PORT, or WEB=0 for a server-only stack)"
  snapshot_web_files
  if [ "$WEB_MODE" = dev ]; then
    info "starting web (next dev) on $WEB_URL (log: $LOG_DIR/web.log)"
    start_group web "$web_dir" "$LOG_DIR/web.log" env "API_INTERNAL_URL=http://127.0.0.1:$SERVER_PORT" "NEXT_DIST_DIR=$dist_dir" NEXT_TELEMETRY_DISABLED=1 \
      "$NEXT" dev --port "$WEB_PORT" --hostname "$HOST"
  else
    if [ "${WEB_BUILD:-0}" = 1 ] || [ ! -f "$web_dir/.next/BUILD_ID" ]; then
      info "building apps/web (next build; shared by every WEB_MODE=prod stack)"
      (cd "$web_dir" && NEXT_TELEMETRY_DISABLED=1 "$NEXT" build) >>"$LOG_DIR/web-build.log" 2>&1 || die "next build failed (see $LOG_DIR/web-build.log)"
    else
      # The build is reused as is: say how old it is, so nobody tests yesterday's web app by mistake.
      info "using the existing apps/web build from $(date -r "$web_dir/.next/BUILD_ID" '+%Y-%m-%d %H:%M') (WEB_BUILD=1 rebuilds it)"
    fi
    info "starting web (production build) on $WEB_URL (log: $LOG_DIR/web.log)"
    start_group web "$web_dir" "$LOG_DIR/web.log" env NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 "WEB_DIR=$web_dir" "PORT=$WEB_PORT" \
      "HOSTNAME=$HOST" "API_INTERNAL_URL=http://127.0.0.1:$SERVER_PORT" node "$ROOT/scripts/dev-stack/web-server.mjs"
  fi
  # Any answer below 500 means Next is serving (the app may redirect / 404 while pages are being built).
  wait_for web "http://127.0.0.1:$WEB_PORT/" 300 '^[1-4][0-9][0-9]$'
}

print_access() {
  echo ""
  echo "ViauCloudy stack '$STACK_NAME' is up"
  if [ "$WEB" = 1 ] && [ -z "${WEB_SKIPPED:-}" ]; then
    echo "  Web          $WEB_URL"
  fi
  echo "  API          $SERVER_URL/api/v1   (docs: $SERVER_URL/api/docs)"
  echo "  Database     $DATABASE_URL"
  echo "  State/logs   $STATE_DIR   (source $STATE_FILE for these values)"
  echo ""
  echo "  Demo accounts — password: viaucloudy-demo"
  echo "    owner@viaucloudy.test     owner / admin dashboard"
  echo "    basic@viaucloudy.test     Basic plan (720p, 1 screen)"
  echo "    standard@viaucloudy.test  Standard plan (1080p, 2 screens)"
  echo "    premium@viaucloudy.test   Premium plan (4K, 4 screens)"
  echo "    lapsed@viaucloudy.test    no active subscription"
  echo "    family@viaucloudy.test    Premium, profiles Marco / Elena (PIN 1234) / Teo / Kids"
  case "$HOST" in
    127.* | localhost | ::1) ;;
    *) echo "" && echo "  WARNING: listening on $HOST: anyone who can reach this machine can sign in with the demo passwords." ;;
  esac
  echo ""
  echo "  Check it:  STACK_NAME=$STACK_NAME scripts/dev-stack.sh check"
  echo "  Stop it:   STACK_NAME=$STACK_NAME scripts/dev-stack.sh down"
}

# `up` on a running stack must not silently re-point the remembered settings away from its processes.
assert_same_settings() {
  [ -f "$STATE_FILE" ] || return 0
  pid_of server >/dev/null || pid_of web >/dev/null || return 0
  local var old
  for var in SERVER_PORT WEB_PORT WEB WEB_MODE HOST PG_URL DEMO_MEDIA_DIR; do
    old="$(saved "$var")"
    if [ -n "$old" ] && [ "$old" != "${!var}" ]; then
      die "stack '$STACK_NAME' is running with $var=$old (asked for ${!var}); run 'down' first to change it"
    fi
  done
}

# ---- commands -----------------------------------------------------------------------------------------------

cmd_up() {
  node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' || die "Node.js 22+ is required"
  assert_same_settings
  ensure_postgres
  info "database $DB_NAME: $(node "$HELPERS" ensure-db "$PG_URL" "$DB_NAME")"
  save_state
  # Seeds an empty database, finishes a demo seed that was interrupted, and repairs a demo whose artwork or media
  # files are gone (e.g. /tmp was cleared but the database survived). Never touches non-demo data.
  if [ "$(setting SEED 1)" = 1 ]; then
    local reason rc=0
    reason="$(node "$HELPERS" needs-seed "$DATABASE_URL" "$STATE_DIR/config" "$DEMO_MEDIA_DIR")" || rc=$?
    case "$rc" in
      0) info "seeding: $reason" && { run_seed || exit 1; } ;;
      1) ;;
      *) die "could not inspect database $DB_NAME" ;;
    esac
  fi
  start_server
  start_web
  print_access
}

cmd_down() {
  stop_group web
  stop_group server
  # Next has stopped: undo its build-dir edits of next-env.d.ts / tsconfig.json (see "files Next.js rewrites").
  if [ "$WEB" = 1 ] || [ -d "$WEB_FILES_DIR" ]; then restore_web_files; fi
  if [ "${1:-}" = --purge ]; then
    node "$HELPERS" drop-db "$PG_URL" "$DB_NAME" && info "dropped database $DB_NAME" || info "could not drop $DB_NAME"
    rm -rf "$STATE_DIR"
    info "removed $STATE_DIR"
    local dist_dir
    dist_dir="$(web_dist_dir)"
    if [ "$dist_dir" != .next ] && [ -d "$ROOT/apps/web/$dist_dir" ]; then
      if [ -n "$(node "$HELPERS" next-dev-lock "$ROOT/apps/web" "$dist_dir" || true)" ]; then
        info "kept apps/web/$dist_dir: a 'next dev' outside this stack still uses it"
      else
        rm -rf "${ROOT:?}/apps/web/$dist_dir"
        info "removed apps/web/$dist_dir"
      fi
    fi
  fi
}

cmd_status() {
  [ -f "$STATE_FILE" ] || { info "no stack state at $STATE_DIR"; exit 3; }
  local ok=0 pid
  echo "stack     $STACK_NAME   (state: $STATE_DIR)"
  echo "database  $DATABASE_URL"
  if pid="$(pid_of server)"; then
    echo "server    running (pid $pid)  $SERVER_URL  health: HTTP $(http_code "http://127.0.0.1:$SERVER_PORT/api/v1/health")"
  else
    echo "server    stopped"
    ok=3
  fi
  if [ "$WEB" = 1 ]; then
    if pid="$(pid_of web)"; then
      echo "web       running (pid $pid, $WEB_MODE)  $WEB_URL  root: HTTP $(http_code "http://127.0.0.1:$WEB_PORT/" 30)"
    else
      echo "web       stopped"
      ok=3
    fi
  else
    echo "web       disabled (WEB=0)"
  fi
  echo "logs      $LOG_DIR"
  return "$ok"
}

cmd_seed() {
  ensure_postgres
  node "$HELPERS" ensure-db "$PG_URL" "$DB_NAME" >/dev/null
  save_state
  local restart=0
  # A reset invalidates the running server's in-memory caches (sessions, scan state, watchers): restart it.
  if [ "${1:-}" = --reset ] && pid_of server >/dev/null; then
    stop_group server
    restart=1
  fi
  local failed=0
  run_seed "$@" || failed=1
  # Bring the server back even when the seed failed (e.g. a refused reset left the data untouched).
  if [ "$restart" = 1 ]; then start_server; fi
  return "$failed"
}

cmd_check() {
  [ -f "$STATE_FILE" ] || die "no stack '$STACK_NAME' (run 'up' first)"
  pid_of server >/dev/null || die "the server of stack '$STACK_NAME' is not running"
  [ -x "$TSX" ] || die "tsx not found; run pnpm install first"
  (cd "$ROOT/apps/server" && "$TSX" scripts/demo-check.ts --url "http://127.0.0.1:$SERVER_PORT")
  if [ "$WEB" = 1 ] && pid_of web >/dev/null; then
    local root api
    root="$(http_code "http://127.0.0.1:$WEB_PORT/" 60)"
    api="$(http_code "http://127.0.0.1:$WEB_PORT/api/v1/health" 10)"
    echo "  web root: HTTP $root, API through the web app: HTTP $api"
    [[ "$root" =~ ^[1-4][0-9][0-9]$ ]] && [ "$api" = 200 ] || die "the web app of stack '$STACK_NAME' is not serving (root $root, /api $api)"
  fi
}

cmd_list() {
  local found=0
  for f in /tmp/viaucloudy-stack-*/stack.env; do
    [ -f "$f" ] || continue
    trusted_path "$(dirname "$f")" && trusted_path "$f" || continue
    found=1
    local name
    name="$(basename "$(dirname "$f")")"
    name="${name#viaucloudy-stack-}"
    local state=stopped
    STACK_NAME="$name" bash "$ROOT/scripts/dev-stack.sh" status >/dev/null 2>&1 && state=running
    (
      set +u
      # shellcheck disable=SC1090
      source "$f"
      web="web :$WEB_PORT ($WEB_MODE)"
      [ "$WEB" = 1 ] || web="web off"
      printf '%-14s %-8s server :%-6s %-18s db %s\n' "$name" "$state" "$SERVER_PORT" "$web" "$DB_NAME"
    )
  done
  [ "$found" = 1 ] || echo "no stacks"
}

case "$CMD" in
  up) cmd_up "$@" ;;
  down) cmd_down "$@" ;;
  status) cmd_status "$@" ;;
  seed) cmd_seed "$@" ;;
  check) cmd_check ;;
  list) cmd_list ;;
  help | -h | --help) sed -n '2,15p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' ;;
  *) die "unknown command '$CMD' (up | down | status | seed | check | list)" ;;
esac
