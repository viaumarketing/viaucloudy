#!/usr/bin/env bash
# Checks that the SQL migrations in apps/server/drizzle match the Drizzle schema (src/db/schema).
#
#   check-migrations.sh warn   -> drift is reported as a GitHub warning (CI on PRs / main)
#   check-migrations.sh fail   -> drift fails the step (release gate)
#
# Runs `drizzle-kit generate` (no database needed) and looks for new or changed files. Must run from the repo
# root after `pnpm install`. Leaves any generated files in the working tree so they can be inspected.
set -euo pipefail

mode="${1:-warn}"
log="$(mktemp)"

report() {
  local title="$1" message="$2"
  if [ "$mode" = "fail" ]; then
    echo "::error title=${title}::${message}"
    exit 1
  fi
  echo "::warning title=${title}::${message}"
}

# stdin from /dev/null + timeout: drizzle-kit asks interactively when it suspects a rename; never hang CI.
if ! timeout 180 pnpm --filter @viaucloudy/server exec drizzle-kit generate < /dev/null > "$log" 2>&1; then
  cat "$log"
  report "Migration check failed" "drizzle-kit generate did not finish (it may need an interactive rename answer). Run 'pnpm --filter @viaucloudy/server db:generate' locally."
  exit 0
fi

changes="$(git status --porcelain -- apps/server/drizzle)"
if [ -n "$changes" ]; then
  echo "$changes"
  report "Migrations out of date" "The Drizzle schema has changes that are not in apps/server/drizzle. Run 'pnpm --filter @viaucloudy/server db:generate' and commit the result."
  exit 0
fi

echo "Migrations are up to date with the schema."
