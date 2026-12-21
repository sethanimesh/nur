#!/usr/bin/env bash
# Run on the server, from ~/opensource/nur. The data directory is never replaced.
set -euo pipefail
umask 077
release="${1:?Pass the staged release ID}"
[[ "$release" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]
[[ -d releases/$release && -L current && -f config/.storage/nur.settings ]]
test -s releases/"$release"/web/dist/index.html
exec 9>.activation.lock
flock -n 9
previous=$(readlink current)
[[ -d "$previous" && "$previous" != "releases/$release" ]]
backup="archive/nur-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir "$backup"
switch_release() {
  ln -s "$1" .release-next
  mv -Tf .release-next current
}
rollback() {
  trap - ERR INT TERM
  echo "Activation failed. Restoring $previous." >&2
  switch_release "$previous"
  docker compose up -d --force-recreate --pull never --wait --wait-timeout 180
  exit 1
}
verify_web() {
  local ip
  ip=$(sed -n 's/^NUR_LAN_IP=//p' .env)
  [[ "$ip" =~ ^[0-9.]+$ ]]
  curl -fsSL --retry 4 --retry-connrefused --retry-delay 2 --max-time 8 --cacert tls/data/caddy/pki/authorities/local/root.crt "https://$ip/nur" |
     cmp - current/web/dist/index.html
  python3 - <<'PY'
import json
from pathlib import Path
http=json.loads(Path("config/.storage/http").read_text())["data"]
if http["pending"] or http["stable"]["server_host"]!=["127.0.0.1"]:
    raise SystemExit("Unexpected HTTP listener")
PY
}
switch_release "releases/$release"
trap rollback ERR INT TERM
docker compose config -q
docker compose run -T --no-deps --pull never --rm --entrypoint python3 homeassistant \
  -m homeassistant --script check_config -c /config </dev/null
docker compose run -T --no-deps --pull never --rm --entrypoint caddy web validate \
  --config /etc/caddy/Caddyfile </dev/null
docker compose stop --timeout 45
tar -czf "$backup/state.tar.gz" config tls .env "$previous"
tar -tzf "$backup/state.tar.gz" >/dev/null
(cd "$backup"; sha256sum state.tar.gz > SHA256SUMS; sha256sum -c SHA256SUMS)
printf '%s\n' "$previous" > "$backup/previous"
docker compose up -d --force-recreate --pull never --wait --wait-timeout 180
verify_web
trap - ERR INT TERM
echo "Verified $release. Prior state saved to $backup."
