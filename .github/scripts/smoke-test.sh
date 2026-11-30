#!/usr/bin/env bash
# Smoke-tests a freshly built ViauCloudy image the way a NAS would run it.
#
#   smoke-test.sh server <image>   starts Postgres 16 + the server, waits for GET /api/v1/health to report
#                                  "ok" (this proves migrations ran), checks ffmpeg/ffprobe and the API docs.
#                                  The server connects as viaucloudy_app, the non-superuser that the NAS stack's
#                                  deploy/db/healthcheck.sh sets up, so a migration that needs a superuser fails here.
#   smoke-test.sh web <image>      starts the web app, waits for GET / and fetches one /_next/static asset
#                                  (catches a standalone build that forgot to copy .next/static or public/)
#
# Both also wait until the image's own Docker HEALTHCHECK reports "healthy" (what NAS dashboards display).
#
# Optional environment:
#   EXPECT_VERSION   fail if the server's /api/v1/health "version" differs (set from the APP_VERSION build arg)
#   SMOKE_TIMEOUT    seconds to wait for each container to become ready (default 120)
#   POSTGRES_IMAGE   default postgres:16-alpine
#
# Only needs docker and curl. Containers, volumes and the network are removed on exit.
set -euo pipefail

kind="${1:?usage: smoke-test.sh server|web <image>}"
image="${2:?usage: smoke-test.sh server|web <image>}"
timeout="${SMOKE_TIMEOUT:-120}"
postgres_image="${POSTGRES_IMAGE:-postgres:16-alpine}"
db_healthcheck="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/deploy/db/healthcheck.sh"
id="viaucloudy-smoke-$$"
net="$id-net"

log() { printf '\n==> %s\n' "$*"; }
fail() {
  echo "::error title=Smoke test (${kind})::$*"
  for c in "$id-db" "$id-app"; do
    if docker container inspect "$c" > /dev/null 2>&1; then
      echo "--- logs: $c"
      docker logs --tail 200 "$c" 2>&1 || true
    fi
  done
  exit 1
}
cleanup() {
  docker rm -f -v "$id-db" "$id-app" > /dev/null 2>&1 || true
  docker network rm "$net" > /dev/null 2>&1 || true
}
trap cleanup EXIT

# Host port (random, loopback only) that Docker mapped to a container port of the app container.
host_port() { docker port "$id-app" "$1/tcp" | grep -m1 -oE '[0-9]+$'; }

# Waits until `curl` succeeds for a URL (any HTTP status counts when $2 = any), or the app container exits.
wait_http() {
  local url="$1" accept="${2:-2xx}" deadline=$((SECONDS + timeout)) code
  while ((SECONDS < deadline)); do
    if [ "$(docker container inspect -f '{{.State.Running}}' "$id-app" 2> /dev/null)" != "true" ]; then
      fail "container exited before $url answered"
    fi
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$url" || true)"
    if [ "$accept" = "any" ] && [ "$code" != "000" ]; then return 0; fi
    if [[ "$code" == 2* ]]; then return 0; fi
    sleep 2
  done
  fail "no successful answer from $url within ${timeout}s (last HTTP status: ${code:-none})"
}

# Waits for the image's own Docker HEALTHCHECK (what NAS dashboards show) to report "healthy".
wait_healthy() {
  local deadline=$((SECONDS + timeout)) status=""
  if [ -z "$(docker inspect -f '{{if .Config.Healthcheck}}yes{{end}}' "$id-app")" ]; then
    echo "(the image defines no HEALTHCHECK)"
    return 0
  fi
  while ((SECONDS < deadline)); do
    status="$(docker inspect -f '{{.State.Health.Status}}' "$id-app")"
    case "$status" in
      healthy)
        echo "healthy"
        return 0
        ;;
      unhealthy) break ;;
    esac
    sleep 2
  done
  local probe
  probe="$(docker inspect -f '{{json .State.Health.Log}}' "$id-app" | jq -r 'last.Output // empty' 2> /dev/null | head -n 4 | tr '\n' ' ')"
  fail "Docker HEALTHCHECK status is '${status}' after ${SECONDS}s. Last probe output: ${probe:-none}"
}

docker network create "$net" > /dev/null

case "$kind" in
  server)
    log "Starting $postgres_image"
    docker run -d --name "$id-db" --network "$net" \
      -e POSTGRES_USER=viaucloudy -e POSTGRES_PASSWORD=smoke -e POSTGRES_DB=viaucloudy \
      -v "$db_healthcheck:/usr/local/bin/viaucloudy-healthcheck:ro" \
      "$postgres_image" > /dev/null
    deadline=$((SECONDS + timeout))
    # The compose stack's db healthcheck: ready, and the server's database user viaucloudy_app exists.
    until docker exec "$id-db" sh /usr/local/bin/viaucloudy-healthcheck > /dev/null 2>&1; do
      ((SECONDS < deadline)) || fail "Postgres did not become ready (deploy/db/healthcheck.sh)"
      sleep 1
    done

    log "Starting $image"
    # Only the settings a NAS user must provide; everything else uses the image defaults.
    docker run -d --name "$id-app" --network "$net" -p 127.0.0.1::4000 \
      -e DATABASE_URL="postgres://viaucloudy_app:smoke@$id-db:5432/viaucloudy" \
      -e PUBLIC_URL="http://localhost:4000" \
      "$image" > /dev/null
    port="$(host_port 4000)" || fail "container did not start"
    base="http://127.0.0.1:$port"

    log "Waiting for GET /api/v1/health"
    wait_http "$base/api/v1/health"
    health="$(curl -fsS "$base/api/v1/health")"
    echo "$health"
    grep -q '"status":"ok"' <<< "$health" || fail "health status is not ok: $health"
    grep -q '"database":"ok"' <<< "$health" || fail "database check is not ok: $health"
    if [ -n "${EXPECT_VERSION:-}" ]; then
      grep -q "\"version\":\"${EXPECT_VERSION}\"" <<< "$health" ||
        fail "expected version ${EXPECT_VERSION}, got: $health"
    fi

    log "Checking ffmpeg / ffprobe inside the image"
    # Same variables and defaults as the server (apps/server/src/config.ts). Single quotes: expanded in the container.
    # shellcheck disable=SC2016
    out="$(docker exec "$id-app" sh -c 'exec "${FFMPEG_PATH:-ffmpeg}" -hide_banner -version' 2>&1)" ||
      fail "ffmpeg is not runnable inside the image (FFMPEG_PATH): $out"
    head -n 1 <<< "$out"
    # shellcheck disable=SC2016
    out="$(docker exec "$id-app" sh -c 'exec "${FFPROBE_PATH:-ffprobe}" -hide_banner -version' 2>&1)" ||
      fail "ffprobe is not runnable inside the image (FFPROBE_PATH): $out"
    head -n 1 <<< "$out"

    # Public by default (API_DOCS unset); API_DOCS=false would make this answer 404.
    log "Checking API docs"
    wait_http "$base/api/docs/json"

    log "Waiting for the image HEALTHCHECK"
    wait_healthy
    ;;

  web)
    log "Starting $image"
    docker run -d --name "$id-app" --network "$net" -p 127.0.0.1::3000 "$image" > /dev/null
    port="$(host_port 3000)" || fail "container did not start"
    base="http://127.0.0.1:$port"

    log "Waiting for GET /"
    # The API is not running here, so a page that needs it may legitimately answer with an error page;
    # the point is that the Next.js server starts and serves its build output.
    wait_http "$base/" any
    html="$(curl -s --max-time 10 "$base/" || true)"
    asset="$(grep -oE '/_next/static/[^"'"'"' )]+\.(js|css)' <<< "$html" | head -n 1 || true)"
    [ -n "$asset" ] || fail "GET / did not reference any /_next/static asset"
    log "Fetching $asset"
    wait_http "${base}${asset}"

    log "Waiting for the image HEALTHCHECK"
    wait_healthy
    ;;

  *)
    fail "unknown kind '$kind' (expected server or web)"
    ;;
esac

log "Smoke test passed: $kind ($image)"
