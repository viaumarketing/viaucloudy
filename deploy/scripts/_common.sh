#!/usr/bin/env bash
# Shared helpers for backup.sh, restore.sh and update.sh (sourced, not run directly).
# shellcheck disable=SC2034  # variables are used by the scripts that source this file

PROJECT_DB_USER=viaucloudy
PROJECT_DB_NAME=viaucloudy

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mWARNING:\033[0m %s\n' "$*" >&2; }
die() {
  printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2
  exit 1
}

# The install folder: --dir, $VIAUCLOUDY_DIR, or the folder above scripts/ (where docker-compose.yml is).
resolve_install_dir() {
  local dir=${1:-${VIAUCLOUDY_DIR:-}}
  if [[ -z $dir ]]; then
    dir=$(cd "$(dirname "${BASH_SOURCE[1]}")/.." && pwd)
  fi
  [[ -f $dir/docker-compose.yml ]] || die "no docker-compose.yml in '$dir'. Pass the ViauCloudy folder with --dir <folder>."
  [[ -f $dir/.env ]] || die "no .env in '$dir'. Copy .env.example to .env first (or run install.sh)."
  INSTALL_DIR=$(cd "$dir" && pwd)
  ENV_FILE=$INSTALL_DIR/.env
}

# Value of KEY in .env (last assignment wins, quotes and inline comments removed), or $2 when unset/empty.
env_get() {
  local key=$1 default=${2-} value
  value=$(awk -v k="$key" '
    /^[[:space:]]*#/ { next }
    {
      line = $0
      sub(/^[[:space:]]*(export[[:space:]]+)?/, "", line)
      if (index(line, k "=") == 1) { v = substr(line, length(k) + 2); found = 1 }
    }
    END { if (found) print v }' "$ENV_FILE")
  if [[ $value =~ ^\"(.*)\"[[:space:]]*$ || $value =~ ^\'(.*)\'[[:space:]]*$ ]]; then
    value=${BASH_REMATCH[1]}
  else
    value=${value%%[[:space:]]#*}
    value=${value%"${value##*[![:space:]]}"}
  fi
  printf '%s' "${value:-$default}"
}

# Sets KEY=VALUE in .env: replaces the first "KEY=" or "#KEY=" line, or appends it.
env_set() {
  local key=$1 value=$2 tmp
  tmp=$(mktemp "$ENV_FILE.XXXXXX")
  KEY=$key VALUE=$value awk '
    BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VALUE"] }
    !done && ($0 ~ "^[[:space:]]*#?[[:space:]]*" k "=") { print k "=" v; done = 1; next }
    { print }
    END { if (!done) print k "=" v }' "$ENV_FILE" >"$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

# Absolute path of a .env path setting (relative paths are relative to the install folder).
env_path() {
  local value
  value=$(env_get "$1" "$2")
  [[ $value == /* ]] || value=$INSTALL_DIR/${value#./}
  printf '%s' "$value"
}

# `docker compose` (plugin) or a standalone docker-compose v2, always run from the install folder so
# COMPOSE_FILE / COMPOSE_PROFILES in .env apply.
compose() {
  if [[ -z ${COMPOSE_CMD:-} ]]; then
    if docker compose version >/dev/null 2>&1; then
      COMPOSE_CMD="docker compose"
    elif command -v docker-compose >/dev/null 2>&1 && docker-compose version 2>/dev/null | grep -q 'v2\.'; then
      COMPOSE_CMD="docker-compose"
    else
      die "Docker Compose v2 is required ('docker compose version' failed)."
    fi
  fi
  (cd "$INSTALL_DIR" && $COMPOSE_CMD "$@")
}

require_docker() {
  command -v docker >/dev/null 2>&1 || die "docker is not installed or not in PATH."
  docker info >/dev/null 2>&1 || die "cannot talk to Docker. Run this script with sudo (or as root)."
}

# Waits until a service reports healthy (or running, for services without a healthcheck).
wait_healthy() {
  local service=$1 timeout=${2:-180} id status waited=0
  while ((waited < timeout)); do
    id=$(compose ps -q "$service" 2>/dev/null || true)
    if [[ -n $id ]]; then
      status=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || true)
      case $status in
        healthy | running) return 0 ;;
        exited | dead) return 1 ;;
      esac
    fi
    sleep 3
    waited=$((waited + 3))
  done
  return 1
}

# Starts the database if needed and waits for it. Sets DB_STARTED_BY_US=1 when it was not running.
ensure_db_running() {
  DB_STARTED_BY_US=0
  if [[ -z $(compose ps -q --status running db 2>/dev/null) ]]; then
    log "Starting the database container"
    compose up -d db >/dev/null
    DB_STARTED_BY_US=1
  fi
  wait_healthy db 120 || die "the database did not become ready. Check: docker compose logs db"
}
