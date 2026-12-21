#!/usr/bin/env bash
# Only serves the local test profile. Configuration persists between restarts.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
profile="$PWD/.local/ha"
mkdir -p "$profile"/{custom_components,www}
.venv/bin/python tools/lab_http.py
cp deployment/lab.yaml "$profile/configuration.yaml"
ln -sfn "$PWD/custom_components/nur" "$profile/custom_components/nur"
mkdir -p web/dist
.venv/bin/python tools/lab_publish.py
exec .venv/bin/hass -c "$profile" --skip-pip --log-no-color
