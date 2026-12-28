#!/usr/bin/env bash
# release-notes.sh <tag>: prints Markdown release notes for <tag>, every
# change in its changelog-vega.json that the previous v* tag's lacks.
# A date lists no more changes than it gained, so one reworded since is not
# listed again.
set -euo pipefail
tag="${1:?usage: release-notes.sh <tag>}"
prev="$(git describe --tags --abbrev=0 --match 'v[0-9]*' "$tag^" 2>/dev/null || true)"
f=changelog-vega.json
git cat-file -e "$tag:$f" 2>/dev/null || { echo "$tag has no $f" >&2; exit 1; }

old='[]'
if [ -n "$prev" ]; then old="$(git show "$prev:$f" 2>/dev/null || echo '[]')"; fi
lines="$(git show "$tag:$f" | jq -r --argjson old "$old" \
    '($old | map({key: .date, value: (.changes | length)}) | from_entries) as $had
    | .[] | (.changes - [$old[].changes[]])[:[(.changes | length) - ($had[.date] // 0), 0] | max]
    | .[] | "- " + .')"
printf '%s\n' "${lines:-No user-facing changes.}"
if [ -n "$prev" ]; then printf '\nSince %s.\n' "$prev"; fi
