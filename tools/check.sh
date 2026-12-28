#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
targets=(custom_components deployment tests tools)
.venv/bin/ruff format --check "${targets[@]}"
.venv/bin/ruff check "${targets[@]}"
.venv/bin/python -m pytest -q
for file in tools/*.sh; do bash -n "$file"; done
sh -n deployment/announce-homekit.sh
cd web
npx --no-install prettier --check src e2e *.ts *.html public/return.*
npm test
npm run build
if [[ "${1:-}" == --e2e ]]; then
  cd ..
  .venv/bin/python tools/lab_publish.py
  (cd web; npm run test:e2e)
  .venv/bin/python tools/check_schedule.py
fi
