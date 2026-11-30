#!/usr/bin/env bash
# Shared helpers for backup.sh, restore.sh and update.sh (sourced, not run directly).
# shellcheck disable=SC2034  # variables are used by the scripts that source this file

# PROJECT_DB_USER is the superuser of the database container (POSTGRES_USER), used over its local socket only.
# PROJECT_DB_APP_USER is the media server's own user (no superuser, owns the database; db/healthcheck.sh).
PROJECT_DB_USER=viaucloudy
PROJECT_DB_APP_USER=viaucloudy_app
PROJECT_DB_NAME=viaucloudy
PG_DATA_MOUNT=/var/lib/postgresql/data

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

# Physical path (symlinks resolved) of an existing folder, else the path as given.
canonical_dir() {
  if [[ -d $1 ]]; then (cd "$1" && pwd -P); else printf '%s' "${1%/}"; fi
}

# `docker compose` (plugin) or a standalone docker-compose v2, always run from the install folder so .env
# applies. With --project the project name is passed explicitly (-p), as NAS app managers do.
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
  local project_args=()
  [[ -n ${PROJECT_ARG:-} ]] && project_args=(-p "$PROJECT_ARG")
  # shellcheck disable=SC2086  # COMPOSE_CMD is "docker compose" or "docker-compose"
  (cd "$INSTALL_DIR" && $COMPOSE_CMD ${project_args[@]+"${project_args[@]}"} "$@")
}

require_docker() {
  command -v docker >/dev/null 2>&1 || die "docker is not installed or not in PATH."
  docker info >/dev/null 2>&1 || die "cannot talk to Docker. Run this script with sudo (or as root)."
}

# Checks the value of --project (Docker Compose project names: lowercase letters, digits, - and _).
set_project_arg() {
  [[ $1 =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die "invalid project name '$1' (lowercase letters, digits, - and _)"
  PROJECT_ARG=$1
}

# The Docker Compose project the scripts work on and the database folder of this install:
#   PROJECT       --project, else what docker compose itself uses here (COMPOSE_PROJECT_NAME in .env or the
#                 environment, else "name:" in docker-compose.yml, i.e. "viaucloudy")
#   DB_DATA_DIR   DATA_PATH/postgres
# Then finds the database container of this install (DB_ID) by what it really mounts, whatever project it
# belongs to, and refuses to go on when it belongs to another project: starting the stack from here would
# run a second PostgreSQL on the same files and corrupt the database.
resolve_stack() {
  PROJECT=${PROJECT_ARG:-}
  if [[ -z $PROJECT ]]; then
    PROJECT=$(compose config 2>/dev/null | awk '/^name:/ { print $2; exit }') || true
    [[ -n $PROJECT ]] || die "docker compose cannot read the configuration in $INSTALL_DIR. Check it with: cd $INSTALL_DIR && docker compose config"
  fi
  DB_DATA_DIR=$(canonical_dir "$(env_path DATA_PATH ./data)/postgres")
  locate_db
}

# Containers (running or stopped) that mount DB_DATA_DIR as their PostgreSQL data folder: "id<TAB>project".
db_containers() {
  local ids line id source
  ids=$(docker ps -aq --no-trunc)
  [[ -n $ids ]] || return 0
  # shellcheck disable=SC2086  # one argument per container id
  docker inspect -f "{{.Id}}|{{index .Config.Labels \"com.docker.compose.project\"}}|{{range .Mounts}}{{if eq .Destination \"$PG_DATA_MOUNT\"}}{{.Source}}{{end}}{{end}}" $ids 2>/dev/null |
    while IFS= read -r line; do
      id=${line%%|*}
      line=${line#*|}
      source=${line#*|}
      [[ -n $source ]] || continue
      [[ $(canonical_dir "$source") == "$DB_DATA_DIR" ]] && printf '%s\t%s\n' "$id" "${line%%|*}"
    done
  return 0
}

# Sets DB_ID to this install's database container in PROJECT (empty when it was never created).
locate_db() {
  local id project name state others=() other_project=""
  DB_ID=""
  while IFS=$'\t' read -r id project; do
    [[ -n $id ]] || continue
    if [[ $project == "$PROJECT" ]]; then
      # Prefer the running one should there ever be more than one.
      if [[ -z $DB_ID || $(docker inspect -f '{{.State.Running}}' "$id") == true ]]; then DB_ID=$id; fi
    else
      name=$(docker inspect -f '{{.Name}}' "$id")
      state=$(docker inspect -f '{{.State.Status}}' "$id")
      others+=("'${name#/}' ($state, project '${project:-none - not started with Docker Compose}')")
      [[ -n $project ]] && other_project=$project
    fi
  done < <(db_containers)
  ((${#others[@]} == 0)) && return 0

  printf '\033[1;31mERROR:\033[0m %s\n' \
    "The database folder $DB_DATA_DIR is used by the container ${others[*]}," \
    "but this script works on the Docker Compose project '$PROJECT'." \
    "Starting ViauCloudy from here as well would run a second database on the same files and damage them," \
    "so nothing was changed." >&2
  if [[ -n $other_project ]]; then
    printf '%s\n' \
      "If your NAS app manager (Container Manager, Portainer, TrueNAS Apps, Dockge ...) runs ViauCloudy under" \
      "the name '$other_project', run the script again with  --project $other_project" \
      "or add this line to $ENV_FILE:  COMPOSE_PROJECT_NAME=$other_project" >&2
  fi
  printf '%s\n' "If that container is an old copy you no longer use, remove it first:  docker rm -f <name>" >&2
  exit 1
}

# Containers of PROJECT for the given services (running or not), one id per line.
project_containers() {
  local service
  for service in "$@"; do
    docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$service"
  done
}

# Waits until a container reports healthy (or running, for containers without a healthcheck).
wait_container() {
  local id=$1 timeout=${2:-180} status waited=0
  while ((waited < timeout)); do
    status=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || true)
    case $status in
      healthy | running) return 0 ;;
      exited | dead | "") return 1 ;;
    esac
    sleep 3
    waited=$((waited + 3))
  done
  return 1
}

# Waits until the given service of PROJECT reports healthy.
wait_healthy() {
  local service=$1 timeout=${2:-180} id waited=0
  while ((waited < timeout)); do
    id=$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$service" | head -n 1)
    if [[ -n $id ]]; then
      wait_container "$id" "$((timeout - waited))"
      return
    fi
    sleep 3
    waited=$((waited + 3))
  done
  return 1
}

# Starts this install's database if needed and waits for it. Sets DB_STARTED_BY_US=1 when it was not running.
# An existing container is started as it is (docker start); a new one is only created when none exists.
ensure_db_running() {
  DB_STARTED_BY_US=0
  if [[ -z $DB_ID ]]; then
    log "Starting the database container"
    compose up -d db >/dev/null
    DB_STARTED_BY_US=1
    locate_db
    [[ -n $DB_ID ]] || die "the database container did not start. Check: cd $INSTALL_DIR && docker compose logs db"
  elif [[ $(docker inspect -f '{{.State.Running}}' "$DB_ID") != true ]]; then
    log "Starting the database container"
    docker start "$DB_ID" >/dev/null
    DB_STARTED_BY_US=1
  fi
  wait_container "$DB_ID" 120 || die "the database did not become ready. Check: docker logs $DB_ID"
}

db_exec() { docker exec -i "$DB_ID" "$@"; }

# Older guides suggested TRUSTED_PROXIES=172.16.0.0/12 for a reverse proxy on the NAS. On the public port that
# also trusts what Docker's userland proxy forwards (IPv6 and 127.0.0.1 visitors arrive from that range).
warn_docker_trusted_proxies() {
  local entry trusted=()
  read -r -a trusted <<<"$(env_get TRUSTED_PROXIES)"
  for entry in ${trusted[@]+"${trusted[@]}"}; do
    if [[ $entry =~ ^172\.(1[6-9]|2[0-9]|3[01])\. ]]; then
      warn "TRUSTED_PROXIES in $ENV_FILE contains $entry, a range Docker uses for its own networks. Docker's userland" \
        "proxy hands Caddy IPv6 and 127.0.0.1 visitors from there too, so they could fake their address. For a" \
        "reverse proxy on this NAS use the docker-compose.nas-proxy.yml entrance and leave TRUSTED_PROXIES empty" \
        "(guides/remote-access.md). Ignore this only if your home network itself uses 172.16-172.31 addresses and" \
        "$entry is a proxy machine there."
      return 0
    fi
  done
}
