#!/usr/bin/env bash
# Builds the tag's armv7 .vpkg, the one the Amazon Appstore takes, and attaches
# it to the tag's GitHub release for the owner to submit.
#
#   release.sh v<version>
set -euo pipefail
cd "$(dirname "$0")/.."

die() { echo "error: $*" >&2; exit 1; }

tag="${1:?usage: release.sh v<version>}"
[ -n "${CI:-}" ] || die "releases are produced by CI only; cut one with: make deploy"
[ -n "${GH_TOKEN:-}" ] || die "GH_TOKEN is not set"
scripts/cut-release.sh --check "$tag"
version="${tag#v}"

make --no-print-directory build ARCH=armv7

dir=build/armv7-release
# The Appstore refuses a build number it has seen, so the package must carry
# the tag's.
info="$(jq -r '"\(.version | sub("\\.0$"; "")).\(.build_number)"' "$dir/vpkg-info.json")"
[ "$info" = "$version" ] || die "$dir/vpkg-info.json says $info, not $version"
asset="build/rabbit-ears-vega-$tag-armv7.vpkg"
cp "$dir/rabbit-ears-vega_armv7.vpkg" "$asset"
echo "built $asset"

# A re-run finds the release its first attempt made.
notes="$(scripts/release-notes.sh "$tag")

Upload ${asset##*/} as the app file in the Amazon Appstore Developer Console."
gh release create "$tag" "$asset" --verify-tag --title "Vega $version" --notes "$notes" ||
    gh release upload "$tag" "$asset" --clobber
