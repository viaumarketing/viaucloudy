#!/usr/bin/env bash
# ViauCloudy update: backup, download the new images, restart, remove the old images.
#
#   sudo ./scripts/update.sh                    update to the version in .env (VIAUCLOUDY_VERSION, e.g. latest)
#   sudo ./scripts/update.sh --version 1.4.0    switch to a specific release (saved in .env)
#
# Database changes are applied automatically when the new server starts. A backup is made first (see
# backup.sh) unless you pass --no-backup. Only images this stack used before the update are removed.
# ViauCloudy started by a NAS app manager from another folder (TrueNAS Apps, Portainer ...) is updated there.
set -euo pipefail

usage() {
  sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'
  cat <<'USAGE'

Options:
  --dir DIR         ViauCloudy folder (default: the folder above this script)
  --version TAG     image version to use from now on (written to VIAUCLOUDY_VERSION in .env)
  --project NAME    Docker Compose project name, when a NAS app manager started ViauCloudy under
                    another name than "viaucloudy" (default: COMPOSE_PROJECT_NAME in .env)
  --no-backup       skip the backup before updating
  --keep-images     do not remove the previous images
  -h, --help        show this help
USAGE
}

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/scripts/_common.sh
source "$script_dir/_common.sh"

dir_arg="" version="" do_backup=1 prune=1
while (($#)); do
  case $1 in
    --dir) dir_arg=${2:?--dir needs a folder}; shift 2 ;;
    --version) version=${2:?--version needs a tag}; shift 2 ;;
    --project) set_project_arg "${2:?--project needs a name}"; shift 2 ;;
    --no-backup) do_backup=0; shift ;;
    --keep-images) prune=0; shift ;;
    -h | --help) usage; exit 0 ;;
    *) die "unknown option '$1' (see --help)" ;;
  esac
done
[[ -z $version || $version =~ ^[A-Za-z0-9._-]+$ ]] || die "invalid version '$version'"

resolve_install_dir "$dir_arg"
require_docker
resolve_stack

# Containers of this project and the folder they were created from. Recreating containers that a NAS app
# manager created from its own copy of the files would silently replace its configuration with this one.
mapfile -t containers < <(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT")
if ((${#containers[@]})); then
  created_from=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "${containers[0]}")
  if [[ -n $created_from && $(canonical_dir "$created_from") != "$(canonical_dir "$INSTALL_DIR")" ]]; then
    die "ViauCloudy (project '$PROJECT') was started from $created_from, not from $INSTALL_DIR," \
      "probably by your NAS container app. This script does not re-create containers it did not create. Update" \
      "it the way you started it: run scripts/backup.sh, then 'docker compose pull' in $created_from, then" \
      "re-create the project in your NAS container app - see README.md, section 5 (Updates)."
  fi
fi

if [[ -n $version ]]; then
  env_set VIAUCLOUDY_VERSION "$version"
  log "VIAUCLOUDY_VERSION set to $version"
fi

if ((do_backup)); then
  if [[ -n $DB_ID ]]; then
    "$script_dir/backup.sh" --dir "$INSTALL_DIR" ${PROJECT_ARG:+--project "$PROJECT_ARG"}
  else
    warn "ViauCloudy has not been started yet - nothing to back up"
  fi
fi

# Services to update: those enabled in this folder (COMPOSE_PROFILES, docker-compose.tunnel.yml) plus those
# running now, so a service a NAS app manager switched on its own way (cloudflared) is updated as well.
# Naming a service on the command line enables its profile.
mapfile -t services < <(
  {
    compose config --services 2>/dev/null || true
    for id in "${containers[@]}"; do
      if [[ $(docker inspect -f '{{.State.Running}}' "$id") == true ]]; then
        docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}}' "$id"
      fi
    done
  } | sort -u
)
mapfile -t known < <(compose --profile '*' config --services 2>/dev/null || true)
targets=()
for service in "${services[@]}"; do
  [[ -n $service ]] || continue
  if printf '%s\n' "${known[@]}" | grep -qx -- "$service"; then
    targets+=("$service")
  else
    warn "service '$service' runs in project '$PROJECT' but is not defined by the compose files here - left as it is"
  fi
done
((${#targets[@]})) || die "no services to update (check: cd $INSTALL_DIR && docker compose config --services)"

# Images used by this stack before the update (removed afterwards if no container needs them any more).
old_images=()
if ((${#containers[@]})); then
  mapfile -t old_images < <(docker inspect -f '{{.Image}}' "${containers[@]}" | sort -u)
fi

log "Downloading new images"
compose pull --ignore-buildable "${targets[@]}"

log "Restarting with the new images"
compose up -d "${targets[@]}"
wait_healthy server 300 || die "the server did not become healthy. Check: docker compose logs server"

if ((prune)) && ((${#old_images[@]})); then
  mapfile -t current < <(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT")
  new_images=()
  if ((${#current[@]})); then mapfile -t new_images < <(docker inspect -f '{{.Image}}' "${current[@]}" | sort -u); fi
  for image in "${old_images[@]}"; do
    [[ -n $image ]] || continue
    if ((${#new_images[@]})) && printf '%s\n' "${new_images[@]}" | grep -qx -- "$image"; then continue; fi
    if docker image rm "$image" >/dev/null 2>&1; then log "Removed old image ${image#sha256:}"; fi
  done
fi

warn_docker_trusted_proxies
log "Update finished:"
docker ps --filter "label=com.docker.compose.project=$PROJECT" --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'
