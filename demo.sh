#!/usr/bin/env bash
# One command to run the gate checks against the running app.
#
#   docker compose up -d && ./demo.sh     # runs the checks inside the container
#   ./demo.sh                             # runs them here, against localhost
set -uo pipefail
cd "$(dirname "$0")"
if command -v docker >/dev/null 2>&1 && docker compose ps --status running 2>/dev/null | grep -q app; then
  exec docker compose exec -T app bash scripts/gate-check.sh
fi
exec bash scripts/gate-check.sh
