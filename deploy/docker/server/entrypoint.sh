#!/bin/bash
# ViauCloudy media server - container entrypoint (runs under tini).
#
# Started as root (the default):
#   1. applies TZ to /etc/localtime
#   2. gives the built-in "viaucloudy" user the ids PUID / PGID (default 1000 / 1000)
#   3. adds that user to the groups that own the GPU device nodes (/dev/dri/*, /dev/nvidia*, /dev/kfd)
#      and to any group passed with `group_add:` / `docker run --group-add`
#   4. makes CONFIG_DIR (/config) and TRANSCODE_DIR (/transcode) owned by PUID:PGID.
#      The media folders (MEDIA_ROOTS, /media) are never touched.
#   5. drops root privileges with setpriv and starts the server as PUID:PGID
# The root phase needs only the capabilities CHOWN, DAC_READ_SEARCH, SETUID, SETGID (and KILL, so tini can
# forward `docker stop` to the server); docker-compose.yml drops all others.
#
# Started as a non-root user (`user: "1000:1000"` in compose, `docker run --user`): steps 1-4 are skipped;
# the folders only need to be writable by that user, GPU access comes from `group_add`.
set -euo pipefail

APP_USER=viaucloudy
APP_HOME=/home/viaucloudy
CONFIG_DIR=${CONFIG_DIR:-/config}
TRANSCODE_DIR=${TRANSCODE_DIR:-/transcode}

log() { printf '[viaucloudy] %s\n' "$*" >&2; }
warn() { printf '[viaucloudy] WARNING: %s\n' "$*" >&2; }
die() {
  printf '[viaucloudy] ERROR: %s\n' "$*" >&2
  exit 1
}
trim() {
  local s=$1
  s=${s#"${s%%[![:space:]]*}"}
  printf '%s' "${s%"${s##*[![:space:]]}"}"
}
# Numeric user / group id in 0..4294967294, printed without leading zeros ("01026" -> "1026").
parse_id() {
  local name=$1 value
  value=$(trim "$2")
  if [[ ! $value =~ ^[0-9]{1,10}$ ]] || ((10#$value > 4294967294)); then
    die "$name must be a numeric id (got '$value'). Find yours on the NAS with: id <user>"
  fi
  printf '%d' "$((10#$value))"
}
is_read_only() { # true when the folder sits on a read-only mount (e.g. ":ro" in docker-compose.yml)
  local opts
  opts=$(findmnt -n -o OPTIONS --target "$1" 2>/dev/null || true)
  [[ ,$opts, == *,ro,* ]]
}
check_not_read_only() {
  local dir
  for dir in "$CONFIG_DIR" "$TRANSCODE_DIR"; do
    if is_read_only "$dir"; then
      die "$dir is mounted read-only, but the server must write to it. Remove ':ro' from the $dir line" \
        "of docker-compose.yml (only the media folder is read-only) and run: docker compose up -d"
    fi
  done
}

# Optional settings left empty in .env ("HW_ACCEL=") reach the container as empty strings; to the server an
# empty value is not "unset" (it fails validation or blanks the Admin > Settings value). Drop them.
while IFS= read -r name; do
  if [[ -z ${!name-x} ]]; then unset "$name" 2>/dev/null || true; fi
done < <(compgen -e)

if [[ -n ${UMASK:-} ]]; then
  [[ $UMASK =~ ^0?[0-7]{3}$ ]] || die "UMASK must be an octal value such as 022 or 002 (got '$UMASK')"
  umask "$UMASK"
fi

if [[ -n ${TZ:-} && ($TZ == *..* || ! -f /usr/share/zoneinfo/$TZ) ]]; then
  warn "unknown time zone TZ='$TZ' (use a name such as Europe/Amsterdam or America/New_York); using UTC"
  unset TZ
fi

# ---------------------------------------------------------------------------------------------------------
# Non-root start: run as the given user.
# ---------------------------------------------------------------------------------------------------------
if [[ $(id -u) != 0 ]]; then
  check_not_read_only
  for dir in "$CONFIG_DIR" "$TRANSCODE_DIR"; do
    mkdir -p "$dir" 2>/dev/null || true
    if [[ ! -w $dir ]]; then
      warn "$dir is not writable by uid $(id -u) / gid $(id -g). On the NAS, give that user write access" \
        "to the folder mounted at $dir (for example: sudo chown -R $(id -u):$(id -g) <folder>)."
    fi
  done
  exec "$@"
fi

# ---------------------------------------------------------------------------------------------------------
# Root start.
# ---------------------------------------------------------------------------------------------------------
PUID=$(parse_id PUID "${PUID:-1000}")
PGID=$(parse_id PGID "${PGID:-1000}")
check_not_read_only

if [[ -n ${TZ:-} ]]; then
  { ln -snf "/usr/share/zoneinfo/$TZ" /etc/localtime && printf '%s\n' "$TZ" >/etc/timezone; } 2>/dev/null || true
fi

# 4. folder ownership (also for PUID=0: root has no DAC_OVERRIDE capability in the compose stack) ------------
IFS=',' read -r -a media_roots <<<"${MEDIA_ROOTS:-/media}"
overlaps_media() {
  local dir=${1%/} root
  [[ -z $dir ]] && return 0 # "/"
  for root in "${media_roots[@]}"; do
    root=$(trim "$root")
    root=${root%/}
    [[ -z $root ]] && return 0
    if [[ $dir == "$root" || $dir == "$root"/* || $root == "$dir"/* ]]; then return 0; fi
  done
  return 1
}

own_dir() {
  local dir=$1
  if overlaps_media "$dir"; then
    warn "not changing the owner of $dir because it overlaps the media folders ($MEDIA_ROOTS)"
    return 0
  fi
  mkdir -p "$dir" 2>/dev/null || {
    warn "cannot create $dir"
    return 0
  }
  # -xdev: never descend into other mounts (e.g. a media share mounted below /config by mistake).
  if [[ -n $(find "$dir" -xdev \( ! -user "$PUID" -o ! -group "$PGID" \) -print -quit 2>/dev/null) ]]; then
    log "setting the owner of $dir to $PUID:$PGID"
    find "$dir" -xdev \( ! -user "$PUID" -o ! -group "$PGID" \) -exec chown -h "$PUID:$PGID" {} + 2>/dev/null ||
      warn "could not change the owner of some files in $dir (network share with root squash?)." \
        "Make sure the folder is writable by $PUID:$PGID."
  fi
}

if [[ $PUID == 0 ]]; then
  warn "PUID=0: the server runs as root. This works, but a normal NAS user id is safer."
  own_dir "$CONFIG_DIR"
  own_dir "$TRANSCODE_DIR"
  export HOME=/root
  exec "$@"
fi

# 2. user / group ids ---------------------------------------------------------------------------------------
if [[ $(id -g "$APP_USER") != "$PGID" ]]; then
  groupmod -o -g "$PGID" "$APP_USER" 2>/dev/null || warn "could not set the group id of '$APP_USER' to $PGID"
fi
if [[ $(id -u "$APP_USER") != "$PUID" ]]; then
  usermod -o -u "$PUID" "$APP_USER" 2>/dev/null || warn "could not set the user id of '$APP_USER' to $PUID"
fi

# 3. supplementary groups -----------------------------------------------------------------------------------
extra_gids=()
add_gid() {
  local gid=$1 existing
  [[ $gid == 0 || $gid == "$PGID" ]] && return 0
  for existing in "${extra_gids[@]}"; do [[ $existing == "$gid" ]] && return 0; done
  extra_gids+=("$gid")
}

# Groups added with `group_add:` show up as supplementary groups of this root process.
for gid in $(id -G); do add_gid "$gid"; done

shopt -s nullglob
gpu_nodes=(/dev/dri/renderD* /dev/dri/card* /dev/nvidia[0-9]* /dev/nvidiactl /dev/nvidia-uvm /dev/kfd)
shopt -u nullglob
for node in "${gpu_nodes[@]}"; do
  [[ -c $node ]] || continue
  gid=$(stat -c %g "$node")
  if [[ $gid == 0 ]]; then
    # card* nodes are not needed for transcoding; only complain about the render / compute nodes.
    [[ $node == /dev/dri/card* ]] && continue
    mode=$(stat -c %a "$node")
    if (((8#$mode & 6) != 6)); then
      warn "$node belongs to the root group (mode $mode), so user $PUID cannot use it for hardware" \
        "transcoding. Fix it on the NAS with 'sudo chmod 666 $node' (needed again after a reboot) or set PUID=0."
    fi
  else
    add_gid "$gid"
  fi
done

groups_csv=$PGID
for gid in "${extra_gids[@]}"; do groups_csv+=",$gid"; done

own_dir "$CONFIG_DIR"
own_dir "$TRANSCODE_DIR"
chown "$PUID:$PGID" "$APP_HOME" 2>/dev/null || true

# 5. drop privileges ----------------------------------------------------------------------------------------
as_app() { setpriv --reuid="$PUID" --regid="$PGID" --groups="$groups_csv" --inh-caps=-all -- "$@"; }

for dir in "$CONFIG_DIR" "$TRANSCODE_DIR"; do
  as_app test -w "$dir" || warn "$dir is not writable by $PUID:$PGID - the server will fail to start."
done
vaapi_device=${VAAPI_DEVICE:-/dev/dri/renderD128}
if [[ -c $vaapi_device ]]; then
  if as_app test -r "$vaapi_device" -a -w "$vaapi_device"; then
    log "GPU $vaapi_device is available for hardware transcoding"
  else
    warn "GPU $vaapi_device is present but not accessible by $PUID:$PGID - hardware transcoding will fail."
  fi
fi

export HOME=$APP_HOME USER=$APP_USER LOGNAME=$APP_USER
log "starting as uid $PUID, gid $PGID, groups $groups_csv${TZ:+, time zone $TZ}"
exec setpriv --reuid="$PUID" --regid="$PGID" --groups="$groups_csv" --inh-caps=-all -- "$@"
