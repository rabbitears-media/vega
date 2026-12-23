#!/usr/bin/env bash
# Fails when src/ui/lucide.ts is stale against the icons src/ui/lucide-icons.json
# lists, or when the list is not sorted by generated name or repeats an icon. A
# name src/ uses that the list lacks fails type checking, as the icon names are
# the module's type.
# --unused also fails on a listed icon src/ and the core package's types name in no quotes,
# the core package's format line naming icons for src/ to draw.
set -euo pipefail
cd "$(dirname "$0")/.."

LIST=src/ui/lucide-icons.json
OUT=src/ui/lucide.ts

# Entries as generated: `play:filled` is `play-filled`.
names="$(jq -r '.icons[] | gsub(":"; "-")' "$LIST")"
listed="$(LC_ALL=C sort <<<"$names")"
generated="$(sed -nE "s/^  '?([a-z0-9-]+)'?: \[.*/\1/p" "$OUT" | LC_ALL=C sort)"

status=0
# fail <message> <names>: reports the names, a line of them, unless there are none.
fail() { [ -z "$2" ] || { echo "$1: $(paste -sd ' ' - <<<"$2")" >&2; status=1; }; }
fail "listed in $LIST but not generated; run make icons" "$(comm -23 <(echo "$listed") <(echo "$generated"))"
fail "generated but not listed in $LIST; run make icons" "$(comm -13 <(echo "$listed") <(echo "$generated"))"
[ "$names" = "$(LC_ALL=C sort -u <<<"$names")" ] || {
    echo "$LIST is not sorted by generated name or repeats an icon" >&2
    status=1
}
if [ "${1:-}" = --unused ]; then
    unused=""
    while IFS= read -r name; do
        grep -rqE --include='*.ts' --include='*.tsx' --exclude="$(basename "$OUT")" "['\"]$name['\"]" src node_modules/@rabbit-ears/core/dist ||
            unused+="$name"$'\n'
    done <<<"$listed"
    fail "listed in $LIST but named in no quotes in src/ or the core package" "${unused%$'\n'}"
fi
exit $status
