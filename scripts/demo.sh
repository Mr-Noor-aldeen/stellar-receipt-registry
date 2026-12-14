#!/usr/bin/env bash
# Starts the paid API and the indexer together. Ctrl-C stops both.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f .env ]; then
  echo "No .env found. Run 'npm run setup' first (free testnet accounts)."
  exit 1
fi

set -a
# shellcheck disable=SC1091
. ./.env
set +a

cleanup() { kill "${SERVER_PID:-}" "${INDEXER_PID:-}" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

node src/server.js &
SERVER_PID=$!
node src/indexer.js &
INDEXER_PID=$!

echo
echo "dashboard: http://localhost:${PORT:-4021}/"
echo "paid endpoint: http://localhost:${PORT:-4021}/api/summarize"
echo "buy one request in another shell: npm run pay"
wait
