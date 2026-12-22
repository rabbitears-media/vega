#!/usr/bin/env bash
# Fails when src/ui/lucide.ts is stale against the icons src/ui/lucide-icons.json
# lists, or when src/ names a Lucide icon (`lucide:<name>`) the list lacks.
# --unused also fails on a listed icon src/ never names.
set -euo pipefail
cd "$(dirname "$0")/.."

LIST=src/ui/lucide-icons.json
OUT=src/ui/lucide.ts

listed="$(jq -r '.icons[]' "$LIST" | sort)"
generated="$(sed -nE "s/^  '?([a-z0-9-]+)'?: \[.*/\1/p" "$OUT" | sort)"
named="$({ grep -rhoE --include='*.ts' --include='*.tsx' 'lucide:[a-z0-9-]+' src || true; } | sed 's/^lucide://' | sort -u)"

status=0
# fail <message> <names>: reports the names, a line of them, unless there are none.
fail() { [ -z "$2" ] || { echo "$1: $(paste -sd ' ' - <<<"$2")" >&2; status=1; }; }
fail "listed in $LIST but not generated; run make icons" "$(comm -23 <(echo "$listed") <(echo "$generated"))"
fail "generated but not listed in $LIST; run make icons" "$(comm -13 <(echo "$listed") <(echo "$generated"))"
fail "named in src/ but not listed in $LIST" "$(comm -13 <(echo "$listed") <(echo "$named"))"
if [ "${1:-}" = --unused ]; then
    fail "listed in $LIST but named nowhere in src/" "$(comm -23 <(echo "$listed") <(echo "$named"))"
fi
exit $status
