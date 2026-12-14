#!/usr/bin/env bash
# Prints the folder of the server's source at the core package's version, the
# server release the app is built against: a shallow clone of that tag under
# build/, or RABBIT_EARS_SERVER_SRC when set.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -n "${RABBIT_EARS_SERVER_SRC:-}" ]; then
    cd "$RABBIT_EARS_SERVER_SRC" && pwd
    exit 0
fi
version="$(command node -p 'require("./node_modules/@rabbit-ears/core/package.json").version')"
dir="build/server-$version"
# A clone that failed midway has no server/ and is made again.
if [ ! -d "$dir/server" ]; then
    rm -rf "$dir"
    git -c advice.detachedHead=false clone --quiet --depth 1 --branch "v$version" \
        https://github.com/legitimate-enterprises/rabbit-ears.git "$dir" >&2
fi
cd "$dir" && pwd
