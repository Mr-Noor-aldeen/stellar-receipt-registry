#!/usr/bin/env bash
# Deploys your own escrow contract on Stellar testnet, points it at the token
# it settles in (testnet XLM's Stellar Asset Contract, derived from the network
# rather than hardcoded) and writes both ids to .env.
set -euo pipefail
cd "$(dirname "$0")/.."
NET=${STELLAR_NETWORK:-testnet}
WASM=${WASM_PATH:-contracts/agent-escrow/agent_escrow.wasm}

[ -f "$WASM" ] || { echo "missing $WASM; build it with: (cd contracts/agent-escrow && stellar contract build)"; exit 1; }
stellar keys public-key platform >/dev/null 2>&1 || { echo "no platform key; run bash scripts/escrow-setup.sh first"; exit 1; }

TOKEN=$(stellar contract id asset --asset native --network "$NET" 2>/dev/null | tail -1)
echo "wasm:     $WASM ($(wc -c < "$WASM") bytes)"
echo "token:    $TOKEN (testnet XLM, Stellar Asset Contract)"

OUT=$(stellar contract deploy --wasm "$WASM" --source-account platform --network "$NET" 2>&1)
CID=$(printf '%s\n' "$OUT" | grep -E '^C[A-Z0-9]{55}$' | tail -1)
DTX=$(printf '%s\n' "$OUT" | grep -o 'tx/[0-9a-f]\{64\}' | head -1 | cut -d/ -f2)
[ -n "$CID" ] || { echo "deploy did not return a contract id"; exit 1; }
echo "contract: $CID"
[ -n "${DTX:-}" ] && echo "deploy tx: $DTX"

stellar contract invoke --id "$CID" --source-account platform --network "$NET" -- init --token "$TOKEN" >/dev/null 2>&1
echo "init:     done"

touch .env
grep -v '^ESCROW_CONTRACT_ID=\|^TOKEN_CONTRACT_ID=' .env > .env.tmp || true
printf 'ESCROW_CONTRACT_ID=%s\nTOKEN_CONTRACT_ID=%s\n' "$CID" "$TOKEN" >> .env.tmp
mv .env.tmp .env
chmod 600 .env
echo "wrote ESCROW_CONTRACT_ID and TOKEN_CONTRACT_ID to .env"
echo "next: bash scripts/escrow-demo.sh"
