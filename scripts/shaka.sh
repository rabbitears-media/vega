#!/usr/bin/env bash
# Rebuilds vendor/shaka/shaka-player.compiled.js: Amazon's Vega fork of Shaka
# Player, Shaka's release tag with Amazon's patches applied, built from source.
# Needs git, python3, Node and Java 21 (Homebrew's openjdk@21 is found).
set -euo pipefail
NAME=shaka-rel-v4.16.13-r1.2-devices_scope
URL=https://amzndevresources.com/vega/media-player/$NAME.tar.gz
SHA256=1c06ca1c8502680f2e41609f7feb7483b5a16a78ec670e71a17eb3813e17d120
ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
if [ -d /opt/homebrew/opt/openjdk@21/bin ]; then export PATH="/opt/homebrew/opt/openjdk@21/bin:$PATH"; fi
curl --fail --silent --show-error --location --output "$WORK/shaka.tar.gz" "$URL"
echo "$SHA256  $WORK/shaka.tar.gz" | shasum --algorithm 256 --check --status
tar --extract --gzip --file "$WORK/shaka.tar.gz" --directory "$WORK"
bash "$WORK/shaka-rel/scripts/setup.sh"
# The source map is not shipped, so its reference goes too.
sed '/^\/\/# sourceMappingURL=/d' "$WORK/shaka-rel/scripts/shaka-player/dist/shaka-player.compiled.js" \
  >"$ROOT/vendor/shaka/shaka-player.compiled.js"
