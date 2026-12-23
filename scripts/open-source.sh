#!/usr/bin/env bash
# Writes the open-source list the Credits screen shows: every third-party package of
# PROJECT's production dependency tree, and Lucide, whose icons are generated into
# src/ui/lucide.ts, as [{name, version, license, text}] sorted by name.
# Usage: scripts/open-source.sh [PROJECT [OUT]]   (this repo, generated/open-source.json)
set -euo pipefail
cd "$(dirname "$0")/.."

project="$(cd "${1:-.}" && pwd)"
out="${2:-generated/open-source.json}"
tool=node_modules/.bin/license-checker-rseidelsohn
[ -x "$tool" ] || { echo "error: $tool is missing; run make deps" >&2; exit 1; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
echo '{"name": "", "version": "", "licenses": "", "licenseFile": "", "licenseText": ""}' >"$tmp/format.json"
"$tool" --start "$project" --production --excludePrivatePackages --json \
    --customPath "$tmp/format.json" --out "$tmp/tree.json" >/dev/null

mkdir -p "$(dirname "$out")"
jq -n --slurpfile tree "$tmp/tree.json" \
    --arg lucideVersion "$(jq -r .version src/ui/lucide-icons.json)" \
    --rawfile lucide node_modules/lucide-static/LICENSE \
    -f scripts/open-source.jq >"$out"
