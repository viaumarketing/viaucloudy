#!/usr/bin/env bash
# ViauCloudy backup: database dump + settings/artwork folder + your .env and compose files.
#
#   sudo ./scripts/backup.sh                     backup into <install folder>/backups, keep the newest 7
#   sudo ./scripts/backup.sh --dest /volume1/backup/viaucloudy --keep 14
#
# Each run creates  <dest>/viaucloudy-YYYYMMDD-HHMMSS/  with:
#   database.dump      PostgreSQL dump (pg_dump custom format) - accounts, libraries, plans, history
#   config.tar.gz      DATA_PATH/config without caches - secret key, downloaded/uploaded artwork
#   settings.tar.gz    .env, compose files and caddy/ (keep backups private: .env holds passwords)
#   caddy-data.tar.gz  HTTPS certificates (only when Caddy has some)
#   SHA256SUMS         checksums of the files above; restore.sh refuses a backup that no longer matches them
#   MANIFEST.txt       what was backed up and with which image versions
# The stack keeps running. Schedule it daily, e.g. with Synology Task Scheduler, Unraid User Scripts or cron.
# Media files are NOT backed up (they are only read by ViauCloudy).
set -euo pipefail

usage() {
  sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
  cat <<'EOF'

Options:
  --dir DIR       ViauCloudy folder (default: the folder above this script)
  --dest DIR      where to store backups (default: BACKUP_PATH from .env, else <dir>/backups)
  --keep N        number of backups to keep, older ones are deleted (default: 7, 0 = keep all)
  --project NAME  Docker Compose project name, when a NAS app manager started ViauCloudy under
                  another name than "viaucloudy" (default: COMPOSE_PROJECT_NAME in .env)
  -h, --help      show this help
EOF
}

# shellcheck source=deploy/scripts/_common.sh
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

dir_arg="" dest="" keep=7
while (($#)); do
  case $1 in
    --dir) dir_arg=${2:?--dir needs a folder}; shift 2 ;;
    --dest) dest=${2:?--dest needs a folder}; shift 2 ;;
    --keep) keep=${2:?--keep needs a number}; shift 2 ;;
    --project) set_project_arg "${2:?--project needs a name}"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) die "unknown option '$1' (see --help)" ;;
  esac
done
[[ $keep =~ ^[0-9]+$ ]] || die "--keep must be a number"

resolve_install_dir "$dir_arg"
require_docker
resolve_stack

data_dir=$(env_path DATA_PATH ./data)
if [[ -z $dest ]]; then dest=$(env_path BACKUP_PATH ./backups); fi
umask 077
mkdir -p "$dest"
dest=$(cd "$dest" && pwd)

stamp=$(date +%Y%m%d-%H%M%S)
name=viaucloudy-$stamp
work=$dest/.$name.partial
final=$dest/$name
rm -rf "$work"
mkdir -p "$work"
cleanup() {
  rm -rf "$work"
  if [[ ${DB_STARTED_BY_US:-0} == 1 ]]; then docker stop "$DB_ID" >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

ensure_db_running

log "Dumping the database"
db_exec pg_dump -U "$PROJECT_DB_USER" -d "$PROJECT_DB_NAME" --format=custom --compress=6 >"$work/database.dump" ||
  die "pg_dump failed"
db_exec pg_restore --list <"$work/database.dump" >/dev/null || die "the database dump is not readable"

if [[ -d $data_dir/config ]]; then
  log "Archiving $data_dir/config (without caches)"
  rc=0
  tar -C "$data_dir" --exclude='config/cache' --exclude='config/*.tmp' -czf "$work/config.tar.gz" config || rc=$?
  # GNU tar exit code 1 = "some files changed while being read" (artwork being written): harmless.
  ((rc <= 1)) || die "archiving the config folder failed (is the script running as root / with sudo?)"
else
  warn "$data_dir/config does not exist - skipping it"
fi

log "Archiving .env, compose files and certificates"
settings=(.env)
for f in "$INSTALL_DIR"/docker-compose*.y*ml "$INSTALL_DIR"/compose*.y*ml "$INSTALL_DIR"/caddy; do
  [[ -e $f ]] && settings+=("$(basename "$f")")
done
tar -C "$INSTALL_DIR" -czf "$work/settings.tar.gz" "${settings[@]}"
if [[ -d $data_dir/caddy/data ]]; then
  tar -C "$data_dir/caddy" -czf "$work/caddy-data.tar.gz" data
fi

# Checksums detect a damaged or changed copy (e.g. one kept off the NAS) before restore.sh uses it.
if command -v sha256sum >/dev/null 2>&1; then
  (cd "$work" && for f in database.dump config.tar.gz settings.tar.gz caddy-data.tar.gz; do
    if [[ -f $f ]]; then sha256sum "$f"; fi
  done) >"$work/SHA256SUMS"
else
  warn "sha256sum is not installed - the backup has no SHA256SUMS"
fi

{
  echo "ViauCloudy backup $stamp"
  echo "host:         $(hostname)"
  echo "install dir:  $INSTALL_DIR"
  echo "data dir:     $data_dir"
  echo "project:      $PROJECT"
  echo "images:"
  docker ps -a --filter "label=com.docker.compose.project=$PROJECT" --format '  {{.Names}}  {{.Image}}  ({{.Status}})' 2>/dev/null || true
  echo "files:"
  for f in "$work"/*; do printf '  %-20s %s\n' "$(basename "$f")" "$(du -h "$f" | cut -f1)"; done
} >"$work/MANIFEST.txt"

mv "$work" "$final"
log "Backup written to $final ($(du -sh "$final" | cut -f1))"

if ((keep > 0)); then
  mapfile -t old < <(find "$dest" -mindepth 1 -maxdepth 1 -type d -name 'viaucloudy-[0-9]*-[0-9]*' | sort -r | tail -n +"$((keep + 1))")
  for d in "${old[@]}"; do
    [[ $(basename "$d") =~ ^viaucloudy-[0-9]{8}-[0-9]{6}$ ]] || continue
    log "Removing old backup $(basename "$d")"
    rm -rf -- "$d"
  done
fi
