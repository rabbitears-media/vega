#!/usr/bin/env bash
# Shoots the TV set from the server SCREENSHOTS_SERVER names, as the profile of SCREENSHOTS_EMAIL with
# SCREENSHOTS_GUEST_EMAIL's profile joining Watch Together, on the Vega Virtual Device, and writes
# 1920x1080 PNGs to screenshots/tv/.
#
#   scripts/screenshots.sh [shots, e.g. 01,05]
#
# The new build is installed over the app, keeping its sign-in, so runs add no devices to the server.
# Only when the app shows the server screen, or was last signed in by this script to another server,
# does it sign in again: the server, then the code the app shows, which this script approves as
# SCREENSHOTS_EMAIL, so no password is ever typed on the device. That adds one device, kept for later
# runs; the link is deleted at the end, and this script's own API sign-ins are kept between runs too.
# An app signed in by hand to another server since is not noticed; wipe it first with `make run`.
# The server is left as found: the movie's resume position at 2:48 and no Watch Together this run
# opened. Passwords and tokens reach curl and jq on standard input, a descriptor or the environment,
# never on a command line, where any local user's `ps` would show them.
#
# Vega has no UI tree to read, so the app writes `[rabbit-ears-ready] <marker>` to the device log as
# each screen's content is in place (src/ui/ready.ts), and each step waits for the marker it expects;
# one that does not come in time fails the run.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"
only="${1:-}"
missing=()
for name in SCREENSHOTS_SERVER SCREENSHOTS_EMAIL SCREENSHOTS_PASSWORD SCREENSHOTS_GUEST_EMAIL \
    SCREENSHOTS_GUEST_PASSWORD; do
    [ -n "${!name:-}" ] || missing+=("$name")
done
if [ ${#missing[@]} -gt 0 ]; then
    echo "screenshots: ${missing[*]} not set; copy .envrc.local.sample to .envrc.local and fill it in" >&2
    exit 1
fi
for tool in jq curl nc; do
    command -v "$tool" >/dev/null || { echo "screenshots: missing required tool: $tool" >&2; exit 1; }
done
vpkg="$root/build/aarch64-release/rabbit-ears-vega_aarch64.vpkg"
[ -f "$vpkg" ] || { echo "screenshots: no release build; run make build" >&2; exit 1; }
# shellcheck source=/dev/null # The SDK's own.
source "${VEGA_ENV:-$HOME/.vega/env}" >/dev/null
export KEPLER_CSAT_DISABLED=true
component=enterprises.legitimate.rabbitears.main

# The demo's titles and resume position; a server without them names its own.
movie_title="${SCREENSHOTS_MOVIE:-Sprite Fright}"
song_title="${SCREENSHOTS_SONG:-Monkeys Spinning Monkeys}"
resume_ms="${SCREENSHOTS_RESUME_MS:-168000}"

api="${SCREENSHOTS_SERVER%/}/api/v2"
call() { # token method path [json]
    curl --fail-with-body --silent --show-error --max-time 30 -X "$2" \
        -H @<(printf 'Authorization: Bearer %s\n' "$1") -H 'Content-Type: application/json' \
        ${4:+--data "$4"} "$api$3"
}
# Prints the account's `Me`, from the sign-in saved in `token_file` while the server still takes it, or
# else from a new sign-in it saves there. Each account then has one device on the server, whatever the
# number of runs.
session() { # token-file email-variable password-variable
    local token me result
    if [ -s "$1" ]; then
        token="$(cat "$1")"
        if me="$(call "$token" GET /me 2>/dev/null)"; then
            token="$token" jq -c '{token: env.token, me: .}' <<<"$me"
            return
        fi
    fi
    result="$(jq -n --arg email "$2" --arg password "$3" \
        '{email: env[$email], password: env[$password], deviceName: "Store screenshots", platform: "android"}' |
        curl --fail-with-body --silent --show-error --max-time 30 -H 'Content-Type: application/json' \
            --data @- "$api/auth/sign-in")" || return
    mkdir -p "$(dirname "$1")"
    (umask 077 && jq -r .token <<<"$result" >"$1")
    jq -c '{token, me}' <<<"$result"
}

# One device command per call: a key through the CLI takes over a second, longer than a test song.
press() { # key... (KEY_ omitted)
    local k keys=""
    for k in "$@"; do keys+="inputd-cli button_press KEY_$k >/dev/null; sleep 0.5; "; done
    timeout 60 vega device run-cmd -d VirtualDevice -c "$keys" >/dev/null
}
times() { # n key: key, n times
    local i
    for ((i = 0; i < $1; i++)); do printf '%s ' "$2"; done
}
type_text() {
    timeout 60 vega device run-cmd -d VirtualDevice -c "inputd-cli send_text '${1//\'/\'\\\'\'}'" >/dev/null
    sleep 0.6
}

# The Virtual Device's journal keeps only its last minute or so, so a follower on the device copies
# the log to a file for the run, and stops with it.
device_log=/tmp/rabbit-ears-screenshots.log
follow_log() {
    timeout 60 vega device run-cmd -d VirtualDevice -c "nohup loggingctl log -f -o short_concise \
        >$device_log 2>/dev/null & echo \$! >$device_log.pid" >/dev/null
}
unfollow_log() {
    timeout 60 vega device run-cmd -d VirtualDevice -c "[ ! -f $device_log.pid ] || kill \$(cat $device_log.pid); \
        rm -f $device_log $device_log.pid" >/dev/null 2>&1
}
# The markers the app has logged since the follower started, oldest first.
ready_lines() {
    timeout 60 vega device run-cmd -d VirtualDevice -c "grep -F '[rabbit-ears-ready] ' $device_log || true" |
        sed -n 's/.*\[rabbit-ears-ready\] //p' | tr -d '\r'
}
seen=0 matched=""
# Waits up to seconds for the marker, any of several split by `|`, or with `prefix` for one starting
# with it, newer than the last one waited for, and leaves it in `matched`.
wait_for() { # marker [seconds] [prefix]
    local lines n deadline=$((SECONDS + ${2:-30}))
    while :; do
        lines="$(ready_lines || true)"
        n="$(tail -n "+$((seen + 1))" <<<"$lines" |
            awk -v m="$1" -v p="${3:-}" 'BEGIN { n = split(m, ms, "|") }
            { for (i = 1; i <= n; i++) if (index($0, ms[i]) == 1 && (p || $0 == ms[i])) { print NR; exit } }' ||
            true)"
        if [ -n "$n" ]; then
            seen=$((seen + n))
            matched="$(sed -n "${seen}p" <<<"$lines")"
            return
        fi
        ((SECONDS < deadline)) || { echo "screenshots: the app never showed $1; see make screenshot" >&2; exit 1; }
        sleep 1
    done
}

# The emulator console of the Virtual Device's qemu, whose -ports flag names it.
console_port() {
    local pid
    pid="$(timeout 30 vega virtual-device status 2>/dev/null | jq -r '.process_ids.qemu // empty')"
    [ -n "$pid" ] || { echo "screenshots: the Virtual Device is not running" >&2; return 1; }
    ps -o command= -p "$pid" | sed -nE 's/.* -ports ([0-9]+),.*/\1/p'
}
raw="$root/build/screenshots/tv"
out="$root/screenshots/tv"
wanted() { [ -z "$only" ] || [[ ",$only," == *",$1,"* ]]; }
# shellcheck disable=SC2012 # The console names its files Screenshot_<n>.png.
shoot() { # name [wait]: waits for the art to load, then writes screenshots/tv/<name>.png
    local name="$1" before after
    wanted "${name%%-*}" || return 0
    sleep "${2:-3}"
    before="$(ls -t "$raw" | head -1)"
    {
        echo "auth $(cat ~/.emulator_console_auth_token)"
        sleep 0.5
        echo "screenrecord screenshot $raw"
        sleep 2
        echo quit
    } | timeout 10 nc 127.0.0.1 "$port" >/dev/null
    after="$(ls -t "$raw" | head -1)"
    [ -n "$after" ] && [ "$after" != "$before" ] || { echo "screenshots: $name was not captured" >&2; exit 1; }
    mv "$raw/$after" "$out/$name.png"
    echo "screenshots/tv/$name.png"
}

host_token="" guest_token="" link_id="" profile_id="" movie_id="" edition_id="" opened_before=""
open_togethers() { call "$host_token" GET "/watch-together?itemId=$movie_id" | jq -r '.items[].id' | sort; }
put_position() {
    call "$host_token" PUT "/profiles/$profile_id/watch-state/$movie_id" \
        "{\"watched\":false,\"positionMs\":$resume_ms,\"editionId\":\"$edition_id\"}" >/dev/null
}
restore() {
    timeout 60 vega device terminate-app -d VirtualDevice --appName "$component" >/dev/null 2>&1 || true
    unfollow_log || true
    [ -n "$host_token" ] || return 0
    if [ -n "$movie_id" ]; then
        for id in $(comm -13 <(printf '%s\n' "$opened_before") <(open_togethers || true)); do
            call "$host_token" DELETE "/watch-together/$id?scope=everyone" >/dev/null || true
        done
        put_position || echo "screenshots: could not restore the resume position" >&2
    fi
    [ -z "$link_id" ] || call "$host_token" DELETE "/household/device-links/$link_id" >/dev/null || true
}
trap restore EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Git-ignored, and kept between runs.
host="$(session "$root/build/screenshots/host.token" SCREENSHOTS_EMAIL SCREENSHOTS_PASSWORD)"
host_token="$(jq -r .token <<<"$host")"
guest="$(session "$root/build/screenshots/guest.token" SCREENSHOTS_GUEST_EMAIL SCREENSHOTS_GUEST_PASSWORD)"
guest_token="$(jq -r .token <<<"$guest")"
profile_id="$(jq -r .me.activeProfileId <<<"$host")"
search() { call "$host_token" GET "/search?q=$(jq -rn --arg q "$1" '$q | @uri')"; }
movie_id="$(search "$movie_title" | jq -r --arg t "$movie_title" \
    'first(.movies[] | select((.metadata.title // .parsedTitle) == $t) | .id) // empty')"
song_id="$(search "$song_title" | jq -r --arg t "$song_title" 'first(.songs[] | select(.title == $t) | .id) // empty')"
[ -n "$movie_id" ] && [ -n "$song_id" ] || { echo "screenshots: the server lacks $movie_title or $song_title" >&2; exit 1; }
edition_id="$(call "$host_token" GET "/items/$movie_id" | jq -r '.editions[0].id')"
opened_before="$(open_togethers)"
put_position

make --no-print-directory -C "$root" sims-up >/dev/null
port="$(console_port)"
mkdir -p "$raw" "$out"
unfollow_log || true
follow_log
# The follower begins with the journal's last lines, from before this run.
sleep 2
seen="$(ready_lines | wc -l)"
# The server the app was last signed in to by this script; git-ignored.
signed="$root/build/screenshots/signed-in.server"
echo "Installing on the Virtual Device"
timeout 180 vega device install-app -d VirtualDevice -p "$vpkg" >/dev/null
timeout 60 vega device launch-app -d VirtualDevice --appName "$component" >/dev/null
wait_for 'server|who' 60
if [ "$matched" = who ] && [ "$(cat "$signed" 2>/dev/null)" != "$SCREENSHOTS_SERVER" ]; then
    echo "Signed in elsewhere; reinstalling with the app's data wiped"
    rm -f "$signed"
    timeout 180 vega run-app "$vpkg" "$component" -d VirtualDevice >/dev/null
    wait_for server 60
fi
if [ "$matched" = server ]; then
    # Sign in: the server, past the warning an unencrypted one brings, then the code it shows, approved here.
    server="$SCREENSHOTS_SERVER"
    # The Virtual Device reaches this Mac's loopback at 10.0.2.2.
    server="${server/\/\/127.0.0.1/\/\/10.0.2.2}"
    server="${server/\/\/localhost/\/\/10.0.2.2}"
    type_text "$server"
    press DOWN ENTER
    if [[ "$server" == http://* ]]; then
        wait_for unencrypted
        press LEFT ENTER
    fi
    wait_for 'link ' 30 prefix
    link_id="$(call "$host_token" POST "/link/${matched#link }/approve" | jq -r .id)"
    # The app polls its link every 5 seconds.
    wait_for who
    printf '%s\n' "$SCREENSHOTS_SERVER" >"$signed"
fi

# Home from anywhere: a relaunch asks who is watching, and the first profile is the signed-in one.
relaunch() {
    timeout 60 vega device terminate-app -d VirtualDevice --appName "$component" >/dev/null
    timeout 60 vega device launch-app -d VirtualDevice --appName "$component" >/dev/null
    wait_for who 60
    press ENTER
    wait_for home
}

# 05 Who's watching: Remember profile is off, as a new sign-in leaves it, so a launch asks.
shoot 05-whos-watching
press ENTER

# 01 Home, its hero the movie in progress, with focus on Resume.
wait_for home
shoot 01-home

# 02 Details, from the hero's Details beside Resume.
press RIGHT ENTER
wait_for "detail $movie_id"
shoot 02-movie-details

# 03 Player, paused with its controls showing.
press ENTER
wait_for 'player playing' 60
press PLAYPAUSE
wait_for 'player paused'
shoot 03-player 1
press BACK
wait_for "detail $movie_id"
put_position

# 07 Watch Together: the guest opens it, and the profile joins from the details page.
if wanted 07; then
    together="$(call "$guest_token" POST /watch-together "{\"itemId\":\"$movie_id\"}" | jq -r .id)"
    wait_for 'together join'
    press DOWN ENTER
    wait_for 'together lobby'
    shoot 07-watch-together
    call "$guest_token" DELETE "/watch-together/$together?scope=everyone" >/dev/null || true
fi

# The bar's tabs are the household's libraries in a fixed order, Search last and the profile after it.
kinds="$(call "$host_token" GET /libraries | jq -r '[.items[].kind] | unique | join(",")')"
has() { [[ ",$kinds," == *",$1,"* ]]; }

# 04 Now playing: the song from Search, played from its album.
if wanted 04; then
    album_id="$(call "$host_token" GET "/music/songs/$song_id" | jq -r .albumId)"
    # The album page lists its songs by disc, then track.
    album="$(call "$host_token" GET "/music/songs?albumId=$album_id&limit=200")"
    track="$(jq --arg id "$song_id" '[.items | sort_by(.discNumber // 1, .trackNumber // 0)[].id] | index($id)' \
        <<<"$album")"
    relaunch
    # Right past Search reaches the profile; Left from it is Search.
    # shellcheck disable=SC2046 # Word splitting is the point, here and below.
    press UP $(times 8 RIGHT) LEFT
    wait_for 'tab search'
    # Search keeps its last query, the same title when this script ran before.
    # shellcheck disable=SC2046
    press DOWN $(times "${#song_title}" BACKSPACE)
    type_text "$song_title"
    wait_for "search $song_title"
    press DOWN ENTER
    wait_for "album $album_id"
    # Focus starts on Play, above the songs.
    # shellcheck disable=SC2046
    press DOWN $(times "$track" DOWN)
    press ENTER
    wait_for "music $song_id"
    # Up past Play reaches the artist; the Now playing chip is right of it.
    # shellcheck disable=SC2046
    press $(times "$((track + 2))" UP) RIGHT ENTER
    wait_for "now-playing $song_id"
    shoot 04-now-playing
fi

# 06 Stations, the Movies tab's last view.
if wanted 06; then
    relaunch
    # shellcheck disable=SC2046
    press UP $(times "$(has tv && echo 2 || echo 1)" RIGHT)
    wait_for 'tab movies'
    # The views hold focus at their ends, and Stations is always the last.
    # shellcheck disable=SC2046
    press DOWN $(times 4 RIGHT) ENTER
    wait_for 'stations movies'
    shoot 06-stations
fi
