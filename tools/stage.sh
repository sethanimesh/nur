#!/usr/bin/env bash
# Copy a frontend build plus the integration. Never transfer local accounts or the server's state.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${NUR_HOST:?Supply a configured SSH host}"
ssh_args=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no)
if [[ -n "${NUR_SOCKET:-}" ]]; then ssh_args+=(-S "$NUR_SOCKET"); fi
test -s web/dist/index.html
release=$(date -u '+%Y%m%dT%H%M%SZ')
COPYFILE_DISABLE=1 tar --format=ustar -cf - deployment/{.env.example,configuration.yaml,compose.yaml,Caddyfile,seed_http.py} \
 custom_components/nur/{*.py,manifest.json} tools/activate.sh web/dist |
ssh "${ssh_args[@]}" "$NUR_HOST" "set -eu; umask 077; cd ~/opensource/nur; mkdir releases/$release; tar -xf - -C releases/$release; chmod -R u+rwX,go-rwx releases/$release"
printf '%s\n' "$release"
