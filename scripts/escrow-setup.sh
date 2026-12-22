#!/usr/bin/env bash
# Creates three throwaway Stellar testnet identities - the buyer agent, the
# worker agent and a platform key that only pays transaction fees - and funds
# each from Friendbot. Nothing here touches mainnet and nothing costs anything.
# Re-running reuses identities that already exist.
set -euo pipefail
cd "$(dirname "$0")/.."
NET=${STELLAR_NETWORK:-testnet}

for role in owner worker platform; do
  if stellar keys public-key "$role" >/dev/null 2>&1; then
    printf '%-9s reusing  %s\n' "$role" "$(stellar keys public-key "$role")"
  else
    stellar keys generate "$role" --network "$NET" --fund >/dev/null 2>&1
    printf '%-9s created  %s\n' "$role" "$(stellar keys public-key "$role")"
  fi
done
echo
echo "next: bash scripts/escrow-deploy.sh"
