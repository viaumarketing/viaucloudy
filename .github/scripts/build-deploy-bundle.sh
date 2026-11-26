#!/usr/bin/env bash
# Packs everything a NAS user needs to install ViauCloudy into one download:
#
#   build-deploy-bundle.sh <version> <out-dir>
#
#   <out-dir>/viaucloudy-<version>.zip       (easiest to open on Windows/macOS and in NAS file managers)
#   <out-dir>/viaucloudy-<version>.tar.gz    (same content, keeps permissions for `tar xzf` on the NAS shell)
#   <out-dir>/SHA256SUMS.txt
#
# Contents: the git-tracked files of deploy/ (compose files, .env.example, helper scripts, Caddy config, guides),
# flattened so the archive opens as a single viaucloudy-<version>/ folder with the compose file at the top.
# deploy/docker/ (Dockerfiles and other image build inputs) and docker-compose.build.yml are left out: the
# images are prebuilt on GHCR, and building from source needs a full git checkout anyway.
# Only tracked files are used, so a local .env or data/ folder can never end up in a release. Archives are
# reproducible (sorted, fixed owner and timestamp).
#
# The image tag variable in .env.example (VERSION_VAR, default VIAUCLOUDY_VERSION) is set to <version>, so a
# downloaded bundle runs exactly the release it came from.
set -euo pipefail

version="${1:?usage: build-deploy-bundle.sh <version> <out-dir>}"
out="${2:?usage: build-deploy-bundle.sh <version> <out-dir>}"
version_var="${VERSION_VAR:-VIAUCLOUDY_VERSION}"

root="$(git rev-parse --show-toplevel)"
name="viaucloudy-${version}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
stage="$work/$name"
mkdir -p "$stage" "$out"
out="$(cd "$out" && pwd)"

count=0
while IFS= read -r -d '' file; do
  rel="${file#deploy/}"
  case "$rel" in
    # Image build inputs (Dockerfiles, entrypoints, health checks) - the images are prebuilt on GHCR - and the
    # build-from-source add-on, which needs the whole repository as its build context.
    docker/* | *.Dockerfile | */Dockerfile | Dockerfile | *.dockerignore | docker-compose.build.yml) continue ;;
  esac
  mkdir -p "$stage/$(dirname "$rel")"
  cp -p "$root/$file" "$stage/$rel"
  count=$((count + 1))
done < <(git -C "$root" ls-files -z -- deploy)

if [ "$count" -eq 0 ]; then
  echo "::error::deploy/ has no tracked files to bundle"
  exit 1
fi
if ! compgen -G "$stage/*compose*.y*ml" > /dev/null; then
  echo "::error::no compose file (compose.yaml / docker-compose.yml) at the top of deploy/"
  exit 1
fi

# Pin the image tag in every .env.example to this release.
pinned=0
while IFS= read -r -d '' env_file; do
  if grep -qE "^${version_var}=" "$env_file"; then
    sed -i -E "s|^${version_var}=.*|${version_var}=${version}|" "$env_file"
    pinned=$((pinned + 1))
  fi
done < <(find "$stage" -name '.env.example' -print0)
if [ "$pinned" -eq 0 ]; then
  echo "::warning::no '${version_var}=' line in any .env.example - the bundle will run whatever tag the compose file defaults to"
fi

# Shell scripts must stay executable after unpacking.
find "$stage" -name '*.sh' -exec chmod 0755 {} +
echo "$version" > "$stage/VERSION"

# Reproducible archives: fixed timestamps (the release commit's), owner and file order.
epoch="$(git -C "$root" log -1 --format=%ct)"
find "$stage" -exec touch -h -d "@$epoch" {} +

tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$epoch" \
  -C "$work" -cf - "$name" | gzip -n -9 > "$out/$name.tar.gz"
(cd "$work" && find "$name" -print | LC_ALL=C sort | zip -q -X -9 "$out/$name.zip" -@)
(cd "$out" && sha256sum "$name.zip" "$name.tar.gz" > SHA256SUMS.txt)

echo "Bundled $count files into $out:"
(cd "$work" && find "$name" -type f | LC_ALL=C sort | sed 's/^/  /')
cat "$out/SHA256SUMS.txt"
