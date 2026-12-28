#!/usr/bin/env bash
# Usage: tools/version.sh <main revision> <build number>
set -euo pipefail
main=${1:?Missing main revision}
build=${2:?Missing build number}
[[ $build =~ ^[0-9]+$ ]] || exit 1

# The last main commit before four-part releases is patch zero. Count only
# integrations on main's first-parent history, including GitHub squash titles.
base=1011843c5889f50f5cc6056260e8134aff96d123
git merge-base --is-ancestor "$base" "$main"
patch=$(git log --first-parent --format='%P%x09%s' "$base..$main" |
  awk -F '\t' '$1 ~ / / || $2 ~ /\(#[0-9]+\)$/ { n++ } END { print n+0 }')
echo "v1.0.$patch.$build"
