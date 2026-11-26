#!/usr/bin/env bash
# ViauCloudy restore: puts a backup made by backup.sh back in place.
#
#   sudo ./scripts/restore.sh latest
#   sudo ./scripts/restore.sh /volume1/backup/viaucloudy/viaucloudy-20260101-030000
#
# What it does:
#   1. stops the server, web, proxy and tunnel containers (the database keeps running)
#   2. replaces the database with the dump (the current database is dropped!)
#   3. replaces DATA_PATH/config with the backed-up one (the current folder is kept as config.before-restore-*)
#   4. starts the same containers again (a fresh install: starts ViauCloudy)
# Your current .env is left alone (its database password stays valid); the backed-up .env and compose files
# are unpacked next to it into restored-settings-*/ so you can copy API keys or settings you need.
#
# Moving to a new NAS: run install.sh there first, then copy the backup folder over and run this script.
set -euo pipefail

usage() {
  sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
  cat <<'EOF'

Usage: restore.sh [options] <backup folder | latest>
  --dir DIR       ViauCloudy folder (default: the folder above this script)
  --from DIR      folder holding the backups, used with "latest" (default: BACKUP_PATH or <dir>/backups)
  --skip-config   restore only the database, keep the current config folder
  --project NAME  Docker Compose project name, when a NAS app manager started ViauCloudy under
                  another name than "viaucloudy" (default: COMPOSE_PROJECT_NAME in .env)
  -y, --yes       do not ask for confirmation
  -h, --help      show this help
EOF
}

# shellcheck source=deploy/scripts/_common.sh
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

dir_arg="" from="" backup="" skip_config=0 assume_yes=0
while (($#)); do
  case $1 in
    --dir) dir_arg=${2:?--dir needs a folder}; shift 2 ;;
    --from) from=${2:?--from needs a folder}; shift 2 ;;
    --skip-config) skip_config=1; shift ;;
    --project) set_project_arg "${2:?--project needs a name}"; shift 2 ;;
    -y | --yes) assume_yes=1; shift ;;
    -h | --help) usage; exit 0 ;;
    -*) die "unknown option '$1' (see --help)" ;;
    *) [[ -z $backup ]] || die "only one backup can be restored"; backup=$1; shift ;;
  esac
done
[[ -n $backup ]] || { usage; exit 1; }

resolve_install_dir "$dir_arg"
require_docker
resolve_stack
data_dir=$(env_path DATA_PATH ./data)

if [[ $backup == latest ]]; then
  [[ -n $from ]] || from=$(env_path BACKUP_PATH ./backups)
  backup=$(find "$from" -mindepth 1 -maxdepth 1 -type d -name 'viaucloudy-[0-9]*-[0-9]*' 2>/dev/null | sort | tail -n 1)
  [[ -n $backup ]] || die "no backups found in $from"
fi
backup=$(cd "$backup" 2>/dev/null && pwd) || die "backup folder '$backup' not found"
[[ -s $backup/database.dump ]] || die "$backup does not look like a ViauCloudy backup (database.dump missing)"

echo "Restoring:  $backup"
echo "Into:       $INSTALL_DIR (data: $data_dir)"
echo "This REPLACES the current database$( ((skip_config)) || echo " and config folder")."
if ((!assume_yes)); then
  [[ -r /dev/tty ]] || die "no terminal to confirm on - run again with --yes"
  read -r -p "Type 'restore' to continue: " answer </dev/tty
  [[ $answer == restore ]] || die "cancelled"
fi

stamp=$(date +%Y%m%d-%H%M%S)

# The containers that were running are started again afterwards, exactly as they are (whoever created them).
mapfile -t app_containers < <(project_containers server web caddy cloudflared)
was_running=()
for id in "${app_containers[@]}"; do
  [[ $(docker inspect -f '{{.State.Running}}' "$id") == true ]] && was_running+=("$id")
done
if ((${#was_running[@]})); then
  log "Stopping server, web, proxy and tunnel"
  docker stop "${was_running[@]}" >/dev/null
fi
ensure_db_running

log "Replacing the database"
db_exec psql -v ON_ERROR_STOP=1 -q -U "$PROJECT_DB_USER" -d postgres \
  -c "DROP DATABASE IF EXISTS $PROJECT_DB_NAME WITH (FORCE);" \
  -c "CREATE DATABASE $PROJECT_DB_NAME OWNER $PROJECT_DB_USER;"
db_exec pg_restore -U "$PROJECT_DB_USER" -d "$PROJECT_DB_NAME" --no-owner --single-transaction \
  --exit-on-error <"$backup/database.dump" || die "pg_restore failed - the database is now empty; fix the problem and run the restore again"

if ((!skip_config)) && [[ -f $backup/config.tar.gz ]]; then
  log "Restoring the config folder"
  if [[ -d $data_dir/config ]]; then
    mv "$data_dir/config" "$data_dir/config.before-restore-$stamp"
    log "Previous config kept in $data_dir/config.before-restore-$stamp (delete it once everything works)"
  fi
  mkdir -p "$data_dir"
  tar -C "$data_dir" -xzf "$backup/config.tar.gz"
fi

if [[ -f $backup/settings.tar.gz ]]; then
  mkdir -p "$INSTALL_DIR/restored-settings-$stamp"
  chmod 700 "$INSTALL_DIR/restored-settings-$stamp"
  tar -C "$INSTALL_DIR/restored-settings-$stamp" -xzf "$backup/settings.tar.gz"
  log "Backed-up .env and compose files unpacked into restored-settings-$stamp/ (compare with your current ones)"
fi
if [[ -f $backup/caddy-data.tar.gz && ! -d $data_dir/caddy/data/caddy ]]; then
  mkdir -p "$data_dir/caddy"
  tar -C "$data_dir/caddy" -xzf "$backup/caddy-data.tar.gz"
fi

log "Starting ViauCloudy"
if ((${#was_running[@]})); then
  docker start "${was_running[@]}" >/dev/null
elif ((${#app_containers[@]})); then
  # Installed but stopped before the restore: start the existing containers.
  docker start "${app_containers[@]}" >/dev/null
else
  compose up -d
fi
if wait_healthy server 240; then
  log "Restore finished. Open $(env_get PUBLIC_URL "http://<NAS-IP>:$(env_get HTTP_PORT 8080)")"
else
  die "the server did not become healthy. Check: docker compose logs server"
fi
