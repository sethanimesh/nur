#!/bin/sh
# Replace the existing once-per-minute helper. Use --check for diagnostics only.
set -eu
umask 077
cd "$(dirname "$0")"

report_failure() {
    if [ "$1" -ne 0 ]; then
        logger -t nur-homekit-wifi 'Discovery refresh failed. Run announce-homekit.sh --check.'
    fi
}

case "$#:${1:-}" in
    1:--check)
        set --
        action=
        ;;
    0:)
        exec 9>.announce.lock
        /usr/bin/flock -n 9 || exit 0
        trap 'report_failure "$?"' EXIT
        set -- --name nur-homekit-wifi --cap-add NET_RAW
        action=--send
        ;;
    *)
        echo "Usage: $0 [--check]" >&2
        exit 2
        ;;
esac

image=$(/usr/bin/docker compose images -q homeassistant)
test -n "$image"
/usr/bin/timeout 50 /usr/bin/docker run --rm --pull never -i \
    --network host --read-only --no-healthcheck --pids-limit 16 --memory 96m \
    --cap-drop ALL "$@" --security-opt no-new-privileges \
    --mount "type=bind,src=$PWD/homekit_wifi.py,dst=/announce.py,readonly" \
    --entrypoint python3 "$image" -IB /announce.py ${action:+"$action"} < homekit-wifi.json
