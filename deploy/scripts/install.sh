#!/usr/bin/env bash
# Vyntrix installer for a NAS or Linux server with Docker (run over SSH).
#
#   curl -fsSL https://raw.githubusercontent.com/viaumarketing/viaucloudy/main/deploy/scripts/install.sh | sudo bash
# or, from a copy of the repository:
#   sudo ./deploy/scripts/install.sh
#
# It creates the Vyntrix folder, writes docker-compose.yml, the add-on files, caddy/Caddyfile, the
# helper scripts and a .env with a generated database password, asks for your media folder, port and
# address, then starts everything. Run it again at any time: an existing .env is never overwritten.
#
# Non-interactive example:
#   sudo ./install.sh --yes --dir /volume1/docker/vyntrix --media /volume1/video \
#        --port 8080 --public-url http://192.168.1.10:8080 --hw intel
set -euo pipefail

REPO_RAW_BASE=${VYNTRIX_RAW_BASE:-https://raw.githubusercontent.com/viaumarketing/viaucloudy}
FILES=(
  docker-compose.yml docker-compose.vaapi.yml docker-compose.nvidia.yml docker-compose.tmpfs.yml
  docker-compose.https.yml docker-compose.tunnel.yml docker-compose.nas-proxy.yml .env.example caddy/Caddyfile
  db/healthcheck.sh scripts/_common.sh scripts/install.sh scripts/backup.sh scripts/restore.sh scripts/update.sh
)
# Guides, copied for reading offline; replaced without a .bak, and a missing one is not an error.
DOC_FILES=(
  README.md guides/synology.md guides/qnap.md guides/unraid.md guides/truenas-scale.md guides/omv.md
  guides/ugreen.md guides/linux.md guides/hardware-transcoding.md guides/remote-access.md guides/payments.md guides/metadata.md
  guides/media-naming.md guides/old-mac.md
)

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mWARNING:\033[0m %s\n' "$*" >&2; }
die() {
  printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2
  exit 1
}

usage() {
  sed -n '2,15p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'
  cat <<'EOF'

Options:
  --dir DIR            install folder (default depends on the NAS, e.g. /volume1/docker/vyntrix)
  --media DIR          folder with your movies and TV shows (mounted read-only)
  --port PORT          port for the website (default 8080)
  --public-url URL     address people use, e.g. http://192.168.1.10:8080 or https://watch.example.com
  --puid ID --pgid ID  user/group that owns Vyntrix's files (default: the user who ran sudo)
  --tz ZONE            time zone, e.g. Europe/Amsterdam (default: the NAS time zone)
  --hw MODE            hardware transcoding: none | intel | amd | nvidia (default: detected)
  --tunnel-token TOKEN enable Cloudflare Tunnel with this token
  --version TAG        image version: latest (default, newest build of main), stable (newest release)
                       or a release such as 1.2.3 (recommended once you have paying customers)
  --ref REF            git branch/tag to download the files from (default: main)
  --no-start           only write the files, do not start Vyntrix
  -y, --yes            do not ask questions, use the options and defaults
  -h, --help           show this help
EOF
}

# ------------------------------------------------------------------------------------------------------
# Options
# ------------------------------------------------------------------------------------------------------
opt_dir="" opt_media="" opt_port="" opt_url="" opt_puid="" opt_pgid="" opt_tz="" opt_hw="" opt_token=""
opt_version="" opt_ref=main start=1 assume_yes=0
while (($#)); do
  case $1 in
    --dir) opt_dir=${2:?--dir needs a folder}; shift 2 ;;
    --media) opt_media=${2:?--media needs a folder}; shift 2 ;;
    --port) opt_port=${2:?--port needs a number}; shift 2 ;;
    --public-url) opt_url=${2:?--public-url needs a URL}; shift 2 ;;
    --puid) opt_puid=${2:?--puid needs a number}; shift 2 ;;
    --pgid) opt_pgid=${2:?--pgid needs a number}; shift 2 ;;
    --tz) opt_tz=${2:?--tz needs a time zone}; shift 2 ;;
    --hw) opt_hw=${2:?--hw needs none, intel, amd or nvidia}; shift 2 ;;
    --tunnel-token) opt_token=${2:?--tunnel-token needs a token}; shift 2 ;;
    --version) opt_version=${2:?--version needs a tag}; shift 2 ;;
    --ref) opt_ref=${2:?--ref needs a branch or tag}; shift 2 ;;
    --no-start) start=0; shift ;;
    -y | --yes) assume_yes=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) die "unknown option '$1' (see --help)" ;;
  esac
done

# Questions are read from the terminal, which also works with "curl ... | sudo bash".
# Answers (filled in by ask)
install_dir="" media_path="" http_port="" public_url="" puid="" pgid="" tz="" hw="" tunnel_token=""

interactive=0
if ((!assume_yes)) && [[ -r /dev/tty ]] && { exec 3</dev/tty; } 2>/dev/null; then interactive=1; fi

# ask VAR "Question" "default" - reads from the terminal, or keeps the default when not interactive.
ask() {
  local __var=$1 question=$2 default=${3-} reply=""
  if ((interactive)); then
    if [[ -n $default ]]; then
      printf '%s [%s]: ' "$question" "$default" >&2
    else
      printf '%s: ' "$question" >&2
    fi
    IFS= read -r reply <&3 || true
  fi
  printf -v "$__var" '%s' "${reply:-$default}"
}

is_uint() { [[ $1 =~ ^[0-9]+$ ]]; }

# True when something already listens on TCP port $1 of this machine.
port_in_use() {
  if command -v ss >/dev/null 2>&1; then
    [[ -n $(ss -Hltn "sport = :$1" 2>/dev/null) ]]
  else
    (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
  fi
}

# ------------------------------------------------------------------------------------------------------
# Checks
# ------------------------------------------------------------------------------------------------------
command -v docker >/dev/null 2>&1 || die "Docker is not installed. Install it first (Synology: Package Center > Container Manager; QNAP: Container Station; Linux: https://docs.docker.com/engine/install/)."
docker info >/dev/null 2>&1 || die "cannot talk to Docker. Run this installer with sudo (or as root)."
if docker compose version >/dev/null 2>&1; then
  compose_cmd=(docker compose)
elif command -v docker-compose >/dev/null 2>&1 && docker-compose version 2>/dev/null | grep -q 'v2\.'; then
  compose_cmd=(docker-compose)
else
  die "Docker Compose v2 is required (update Docker / Container Manager)."
fi

# ------------------------------------------------------------------------------------------------------
# Defaults that depend on the system
# ------------------------------------------------------------------------------------------------------
is_truenas() { command -v midclt >/dev/null 2>&1; }

default_dir() {
  if is_truenas; then
    return 0 # no safe default: the system disk is replaced on updates, the folder must be on a pool
  elif [[ -d /volume1 && -f /etc/synoinfo.conf ]]; then
    echo /volume1/docker/vyntrix # Synology
  elif [[ -d /share/Container ]]; then
    echo /share/Container/vyntrix # QNAP
  elif [[ -d /mnt/user/appdata ]]; then
    echo /mnt/user/appdata/vyntrix # Unraid
  elif [[ -w /opt ]]; then
    echo /opt/vyntrix
  else
    echo "$HOME/vyntrix"
  fi
}

default_media() {
  local d
  for d in /volume1/video /volume1/Video /share/Multimedia /share/Video /mnt/user/media /mnt/user/Media /srv/media; do
    if [[ -d $d ]]; then
      echo "$d"
      return 0
    fi
  done
  return 0
}

default_tz() {
  local tz=""
  if command -v timedatectl >/dev/null 2>&1; then tz=$(timedatectl show -p Timezone --value 2>/dev/null || true); fi
  if [[ -z $tz && -f /etc/timezone ]]; then tz=$(head -n 1 /etc/timezone); fi
  if [[ -z $tz && -L /etc/localtime ]]; then tz=$(readlink /etc/localtime | sed 's|.*/zoneinfo/||'); fi
  [[ $tz == */* || $tz == UTC ]] || tz=Etc/UTC
  echo "$tz"
}

default_ip() {
  local ip=""
  if command -v ip >/dev/null 2>&1; then
    ip=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit }}')
  fi
  if [[ -z $ip ]] && command -v hostname >/dev/null 2>&1; then ip=$(hostname -I 2>/dev/null | awk '{print $1}' || true); fi
  echo "${ip:-localhost}"
}

# Kernel driver of the GPU behind renderD128 (amdgpu, radeon, i915, ...), empty when unknown.
gpu_driver() {
  local link=/sys/class/drm/renderD128/device/driver
  [[ -e $link ]] || return 0
  link=$(readlink -f "$link" 2>/dev/null) || return 0
  echo "${link##*/}"
}

default_hw() {
  local vendor
  if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi -L >/dev/null 2>&1; then
    echo nvidia
  elif [[ -e /dev/dri/renderD128 ]]; then
    vendor=$(cat /sys/class/drm/renderD128/device/vendor 2>/dev/null || true)
    if [[ $vendor != 0x1002 ]]; then
      echo intel
    elif [[ $(gpu_driver) == radeon ]]; then
      # Older Radeons run on the radeon driver, not amdgpu: the HD 2000-6000 series (the Macs of 2007-2011,
      # among others) can decode video but not encode it, so Vyntrix would only fail over to the CPU.
      echo none
    else
      echo amd
    fi
  else
    echo none
  fi
}

random_password() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 24
  else
    LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 40
  fi
}

# ------------------------------------------------------------------------------------------------------
# Questions
# ------------------------------------------------------------------------------------------------------
echo
echo "Vyntrix installer"
echo "-----------------"
ask install_dir "Install folder" "${opt_dir:-$(default_dir)}"
if [[ -z $install_dir ]]; then
  die "choose a folder on one of your pools with --dir, e.g. --dir /mnt/tank/apps/vyntrix (TrueNAS: the system disk is replaced on updates)"
fi
[[ $install_dir == /* ]] || install_dir=$PWD/$install_dir
if is_truenas && [[ $install_dir != /mnt/* ]]; then
  warn "$install_dir is not on a TrueNAS pool (/mnt/...): it may be lost on the next TrueNAS update"
fi
env_file=$install_dir/.env
existing_env=0
[[ -f $env_file ]] && existing_env=1
# A ViauCloudy install (the earlier name) uses other database and container names: never refresh its files.
if ((existing_env)) && grep -qi 'viaucloudy' "$env_file"; then
  die "$install_dir holds a ViauCloudy install (the earlier name of Vyntrix), which Vyntrix cannot take over in place." \
    "Move it in four steps: 1) back it up: sudo $install_dir/scripts/backup.sh  2) stop it: cd $install_dir && sudo docker compose down" \
    " 3) install Vyntrix into another folder (--dir)  4) restore the backup there: sudo <new folder>/scripts/restore.sh <backup folder>." \
    "Details: README.md, section 5 (Coming from ViauCloudy)."
fi

if ((existing_env)); then
  log "Found an existing $env_file - keeping your settings (only the program files are refreshed)"
  [[ -z $opt_media$opt_port$opt_url$opt_puid$opt_pgid$opt_tz$opt_hw$opt_token ]] ||
    warn "options such as --media/--port are ignored for an existing install; edit $env_file instead"
else
  ask media_path "Folder with your movies and TV shows" "${opt_media:-$(default_media)}"
  [[ -n $media_path ]] || die "a media folder is required (--media)"
  [[ -d $media_path ]] || die "the media folder '$media_path' does not exist"
  media_path=$(cd "$media_path" && pwd)

  ask http_port "Port for the website" "${opt_port:-8080}"
  if ! is_uint "$http_port" || ((http_port < 1 || http_port > 65535)); then die "invalid port '$http_port'"; fi
  if port_in_use "$http_port"; then
    warn "port $http_port is already in use on this machine - Vyntrix will not start on it." \
      "Run the installer again with another port (--port), or change HTTP_PORT in .env afterwards."
  fi

  ask public_url "Address people will use to open Vyntrix" "${opt_url:-http://$(default_ip):$http_port}"
  [[ $public_url =~ ^https?://[^[:space:]]+$ ]] || die "the address must start with http:// or https://"
  public_url=${public_url%/}

  default_uid=${SUDO_UID:-$(id -u)}
  default_gid=${SUDO_GID:-$(id -g)}
  [[ $default_uid == 0 ]] && default_uid=1000 && default_gid=1000
  ask puid "User id that owns Vyntrix's files (PUID)" "${opt_puid:-$default_uid}"
  ask pgid "Group id (PGID)" "${opt_pgid:-$default_gid}"
  if ! is_uint "$puid" || ! is_uint "$pgid"; then die "PUID and PGID must be numbers"; fi

  ask tz "Time zone" "${opt_tz:-$(default_tz)}"

  detected_hw=$(default_hw)
  if [[ $detected_hw == none && $(gpu_driver) == radeon ]]; then
    log "Older AMD Radeon graphics found (radeon driver): most of these cannot encode video, so 'none' is" \
      "suggested and the processor converts. See guides/hardware-transcoding.md."
  fi
  ask hw "Hardware transcoding (none / intel / amd / nvidia)" "${opt_hw:-$detected_hw}"
  case $hw in none | intel | amd | nvidia) ;; *) die "--hw must be none, intel, amd or nvidia" ;; esac

  tunnel_token=$opt_token
  if [[ -z $tunnel_token ]] && ((interactive)); then
    ask tunnel_token "Cloudflare Tunnel token (leave empty to skip)" ""
  fi
fi

# ------------------------------------------------------------------------------------------------------
# Files
# ------------------------------------------------------------------------------------------------------
script_dir=""
if [[ -n ${BASH_SOURCE[0]:-} && -f ${BASH_SOURCE[0]} ]]; then script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); fi
local_source=""
if [[ -n $script_dir && -f $script_dir/../docker-compose.yml && -f $script_dir/../caddy/Caddyfile ]]; then
  local_source=$(cd "$script_dir/.." && pwd)
fi

fetch() { # fetch <relative path> <destination>
  if [[ -n $local_source ]]; then
    cp "$local_source/$1" "$2"
  elif command -v curl >/dev/null 2>&1; then
    curl -fsSL "$REPO_RAW_BASE/$opt_ref/deploy/$1" -o "$2"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$2" "$REPO_RAW_BASE/$opt_ref/deploy/$1"
  else
    die "curl or wget is needed to download the files"
  fi
}

mkdir -p "$install_dir/caddy" "$install_dir/db" "$install_dir/scripts" "$install_dir/guides"
if [[ -n $local_source && $local_source == "$install_dir" ]]; then
  log "Using the files in $install_dir"
else
  log "Writing files to $install_dir${local_source:+ (from $local_source)}"
  for f in "${FILES[@]}"; do
    tmp=$(mktemp "$install_dir/.download.XXXXXX")
    fetch "$f" "$tmp" || {
      rm -f "$tmp"
      die "could not get $f"
    }
    if [[ -f $install_dir/$f ]] && ! cmp -s "$tmp" "$install_dir/$f"; then
      cp -p "$install_dir/$f" "$install_dir/$f.bak"
      warn "$f was replaced by the new version (your previous copy is $f.bak)"
    fi
    mv "$tmp" "$install_dir/$f"
  done
  for f in "${DOC_FILES[@]}"; do
    tmp=$(mktemp "$install_dir/.download.XXXXXX")
    if fetch "$f" "$tmp" 2>/dev/null; then
      chmod 644 "$tmp"
      mv "$tmp" "$install_dir/$f"
    else
      rm -f "$tmp"
      warn "could not get $f (documentation only; read it at https://github.com/viaumarketing/viaucloudy/tree/main/deploy)"
    fi
  done
  chmod 755 "$install_dir"/scripts/*.sh "$install_dir/db/healthcheck.sh"
  chmod 644 "$install_dir"/docker-compose*.yml "$install_dir/.env.example" "$install_dir/caddy/Caddyfile"
fi

# ------------------------------------------------------------------------------------------------------
# .env
# ------------------------------------------------------------------------------------------------------
set_env() { # set_env KEY VALUE - replaces "KEY=" or "#KEY=" (first match) or appends
  local tmp
  tmp=$(mktemp "$env_file.XXXXXX")
  KEY=$1 VALUE=$2 awk '
    BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VALUE"] }
    !done && ($0 ~ "^[[:space:]]*#?[[:space:]]*" k "=") { print k "=" v; done = 1; next }
    { print }
    END { if (!done) print k "=" v }' "$env_file" >"$tmp"
  mv "$tmp" "$env_file"
}

if ((!existing_env)); then
  log "Creating .env"
  umask 077
  cp "$install_dir/.env.example" "$env_file"
  umask 022
  set_env POSTGRES_PASSWORD "$(random_password)"
  set_env MEDIA_PATH "$media_path"
  set_env PUBLIC_URL "$public_url"
  set_env HTTP_PORT "$http_port"
  set_env PUID "$puid"
  set_env PGID "$pgid"
  set_env TZ "$tz"
  [[ -n $opt_version ]] && set_env VYNTRIX_VERSION "$opt_version"
  compose_files=docker-compose.yml
  case $hw in
    intel | amd) compose_files+=:docker-compose.vaapi.yml ;;
    nvidia) compose_files+=:docker-compose.nvidia.yml ;;
  esac
  [[ $compose_files == docker-compose.yml ]] || set_env COMPOSE_FILE "$compose_files"
  if [[ -n $tunnel_token ]]; then
    set_env TUNNEL_TOKEN "$tunnel_token"
    set_env COMPOSE_PROFILES tunnel
  fi
  chmod 600 "$env_file"
elif [[ -n $opt_version ]]; then
  set_env VYNTRIX_VERSION "$opt_version"
fi

# Older guides suggested TRUSTED_PROXIES=172.16.0.0/12 for a reverse proxy on the NAS. On the public port that
# also trusts what Docker's userland proxy forwards (IPv6 and 127.0.0.1 visitors arrive from that range).
read -r -a trusted <<<"$(awk -F= '/^[[:space:]]*TRUSTED_PROXIES=/ { v = substr($0, index($0, "=") + 1) } END { print v }' "$env_file" | tr -d '"'"'")"
for entry in ${trusted[@]+"${trusted[@]}"}; do
  if [[ $entry =~ ^172\.(1[6-9]|2[0-9]|3[01])\. ]]; then
    warn "TRUSTED_PROXIES in $env_file contains $entry, a range Docker uses for its own networks. Docker's userland" \
      "proxy hands Caddy IPv6 and 127.0.0.1 visitors from there too, so they could fake their address. For a" \
      "reverse proxy on this NAS use the docker-compose.nas-proxy.yml entrance and leave TRUSTED_PROXIES empty" \
      "(guides/remote-access.md). Ignore this only if your home network itself uses 172.16-172.31 addresses and" \
      "$entry is a proxy machine there."
    break
  fi
done

# Data folders, owned by the PUID user so the server can write without fixing permissions first.
data_path=$(awk -F= '/^DATA_PATH=/ { v = $2 } END { print v }' "$env_file")
data_path=${data_path:-./data}
[[ $data_path == /* ]] || data_path=$install_dir/${data_path#./}
mkdir -p "$data_path/config" "$data_path/transcode" "$data_path/caddy"
if [[ $(id -u) == 0 ]]; then
  uid=$(awk -F= '/^PUID=/ { v = $2 } END { print v }' "$env_file")
  gid=$(awk -F= '/^PGID=/ { v = $2 } END { print v }' "$env_file")
  chown "${uid:-1000}:${gid:-1000}" "$data_path/config" "$data_path/transcode" 2>/dev/null || true
fi

# ------------------------------------------------------------------------------------------------------
# Start
# ------------------------------------------------------------------------------------------------------
cd "$install_dir"
"${compose_cmd[@]}" config -q || die "the configuration is not valid - check $env_file"

# A NAS app manager may already run this install under another project name (TrueNAS: ix-<app>, Portainer:
# the stack name). Starting it here too would run a second PostgreSQL on the same files and corrupt them.
project=$("${compose_cmd[@]}" config 2>/dev/null | awk '/^name:/ { print $2; exit }') || true
pg_dir=$data_path/postgres
[[ -d $pg_dir ]] && pg_dir=$(cd "$pg_dir" && pwd -P)
ids=$(docker ps -aq --no-trunc)
if [[ -n $ids && -n $project ]]; then
  # shellcheck disable=SC2086  # one argument per container id
  while IFS='|' read -r name other source; do
    [[ -n $source ]] || continue
    [[ -d $source ]] && source=$(cd "$source" && pwd -P)
    if [[ $source == "$pg_dir" && $other != "$project" ]]; then
      msg="the database folder $pg_dir is already used by the container '${name#/}' (Docker Compose project '${other:-none}'). Vyntrix seems to run already, e.g. from your NAS app manager: start / update it there, or add COMPOSE_PROJECT_NAME=${other:-<name>} to $env_file."
      if ((start)); then die "$msg Nothing was started (a second database on the same files would damage them)."; fi
      warn "$msg Do not start this copy as well."
    fi
  done < <(docker inspect -f '{{.Name}}|{{index .Config.Labels "com.docker.compose.project"}}|{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Source}}{{end}}{{end}}' $ids 2>/dev/null)
fi

if ((!start)); then
  log "Files are ready in $install_dir. Start Vyntrix with:  cd $install_dir && ${compose_cmd[*]} up -d"
  exit 0
fi

log "Downloading images (this can take a few minutes)"
"${compose_cmd[@]}" pull --ignore-buildable
log "Starting Vyntrix"
"${compose_cmd[@]}" up -d --remove-orphans

log "Waiting for the server to become ready"
for _ in $(seq 1 60); do
  id=$("${compose_cmd[@]}" ps -q server 2>/dev/null || true)
  status=
  if [[ -n $id ]]; then
    status=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id" 2>/dev/null || true)
  fi
  [[ $status == healthy ]] && break
  sleep 5
done
url=$(awk -F= '/^PUBLIC_URL=/ { v = $2 } END { print v }' "$env_file")
if [[ $status == healthy ]]; then
  echo
  log "Vyntrix is running. Open $url and create the owner account."
else
  warn "the server is not healthy yet. Check the logs with:  cd $install_dir && ${compose_cmd[*]} logs server"
fi
echo "    Folder:   $install_dir   (settings in .env, data in ${data_path})"
echo "    Backup:   sudo $install_dir/scripts/backup.sh"
echo "    Update:   sudo $install_dir/scripts/update.sh"
