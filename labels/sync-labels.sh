#!/usr/bin/env bash
# Creates or updates the "Bader cross-team" board labels (labels.json) in one repo or in every repo of the org.
# Usage:
#   labels/sync-labels.sh <repo>     # e.g. flutter-bader-customer-app (a new repo: run this once)
#   labels/sync-labels.sh --all      # every repo of baderOrg that is not archived
# Needs: gh (logged in, with write access to the repos) and jq. Safe to re-run: existing labels are updated, none is deleted.
set -euo pipefail
ORG=baderOrg
FILE="$(dirname "$0")/labels.json"

sync_repo() {
  local repo="$1"
  echo "== $ORG/$repo"
  jq -c '.[]' "$FILE" | while read -r l; do
    gh label create "$(jq -r .name <<<"$l")" -R "$ORG/$repo" --force \
      --color "$(jq -r .color <<<"$l")" --description "$(jq -r .description <<<"$l")" >/dev/null
    echo "  $(jq -r .name <<<"$l")"
  done
}

if [ "${1:-}" = "--all" ]; then
  for repo in $(gh repo list "$ORG" --no-archived --limit 200 --json name -q '.[].name'); do sync_repo "$repo"; done
elif [ -n "${1:-}" ]; then
  sync_repo "$1"
else
  echo "usage: $0 <repo> | --all" >&2; exit 1
fi
