#!/usr/bin/env bash
# ViauCloudy update: backup, download the new images, restart, remove the old images.
#
#   sudo ./scripts/update.sh                    update to the version in .env (VIAUCLOUDY_VERSION, e.g. latest)
#   sudo ./scripts/update.sh --version 1.4.0    switch to a specific release (saved in .env)
#
# Database changes are applied automatically when the new server starts. A backup is made first (see
# backup.sh) unless you pass --no-backup. Only images this stack used before the update are removed.
set -euo pipefail

usage() {
  sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
  cat <<'EOF'

Options:
  --dir DIR         ViauCloudy folder (default: the folder above this script)
  --version TAG     image version to use from now on (written to VIAUCLOUDY_VERSION in .env)
  --no-backup       skip the backup before updating
  --keep-images     do not remove the previous images
  -h, --help        show this help
EOF
}

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/scripts/_common.sh
source "$script_dir/_common.sh"

dir_arg="" version="" do_backup=1 prune=1
while (($#)); do
  case $1 in
    --dir) dir_arg=${2:?--dir needs a folder}; shift 2 ;;
    --version) version=${2:?--version needs a tag}; shift 2 ;;
    --no-backup) do_backup=0; shift ;;
    --keep-images) prune=0; shift ;;
    -h | --help) usage; exit 0 ;;
    *) die "unknown option '$1' (see --help)" ;;
  esac
done

resolve_install_dir "$dir_arg"
require_docker

if [[ -n $version ]]; then
  [[ $version =~ ^[A-Za-z0-9._-]+$ ]] || die "invalid version '$version'"
  env_set VIAUCLOUDY_VERSION "$version"
  log "VIAUCLOUDY_VERSION set to $version"
fi

if ((do_backup)); then
  if [[ -n $(compose ps -q db 2>/dev/null) ]]; then
    "$script_dir/backup.sh" --dir "$INSTALL_DIR"
  else
    warn "ViauCloudy has not been started yet - nothing to back up"
  fi
fi

# Images used by this stack before the update (removed afterwards if no container needs them any more).
mapfile -t old_images < <(compose images -q 2>/dev/null | sort -u)

log "Downloading new images"
compose pull --ignore-buildable

log "Restarting with the new images"
compose up -d --remove-orphans
wait_healthy server 300 || die "the server did not become healthy. Check: docker compose logs server"

if ((prune)) && ((${#old_images[@]})); then
  mapfile -t new_images < <(compose images -q 2>/dev/null | sort -u)
  for image in "${old_images[@]}"; do
    [[ -n $image ]] || continue
    if printf '%s\n' "${new_images[@]}" | grep -qx -- "$image"; then continue; fi
    if docker image rm "$image" >/dev/null 2>&1; then log "Removed old image ${image:0:19}"; fi
  done
fi

log "Update finished:"
compose images
