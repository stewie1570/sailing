#!/usr/bin/env bash
# Usage: tools/version.sh <main revision> <--release | workflow run number>
set -euo pipefail
main=${1:?Missing main revision}
build=${2:?Missing build mode or number}
[[ $build == --release || $build =~ ^[0-9]+$ ]] || exit 1

# The last main commit before four-part releases is patch zero. Count only
# integrations on main's first-parent history, including GitHub squash titles.
base=1011843c5889f50f5cc6056260e8134aff96d123
git merge-base --is-ancestor "$base" "$main"
# Replay main in order so each integration starts a new patch at build zero.
git log --first-parent --reverse --format='%P%x09%s' "$base..$main" |
  awk -F '\t' -v build="$build" '
    $1 ~ / / || $2 ~ /\(#[0-9]+\)$/ { patch++; direct = 0; next }
    { direct++ }
    END {
      if (build == "--release") build = direct + 0
      print "v1.0." (patch + 0) "." build
    }'
