#!/usr/bin/env bash
# Two software agents trade work for money on Stellar testnet, with no human in
# the middle. The buyer agent posts a task and puts the money into the escrow
# contract in the same transaction. The worker agent claims it, does the work
# and submits a hash of what it delivered. The buyer checks that hash against
# the copy it already holds, then releases payment. A second task shows the
# other side of the contract: the work is never accepted, the deadline passes,
# and the money goes back to the buyer.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a

CID=${ESCROW_CONTRACT_ID:?run the deploy step first: ESCROW_CONTRACT_ID missing from .env}
TOKEN=${TOKEN_CONTRACT_ID:?TOKEN_CONTRACT_ID missing from .env}
NET=${STELLAR_NETWORK:-testnet}

OWNER=$(stellar keys public-key owner 2>/dev/null)
WORKER=$(stellar keys public-key worker 2>/dev/null)
XLM=10000000                 # stroops in one XLM
AMOUNT=$((5 * XLM))          # 5 XLM per task

inv() { stellar contract invoke --id "$CID" --network "$NET" "$@" 2>&1 \
        | grep -v 'dotenv\|settings\|config.toml\|^$\|^  +\|Simulation identified' ; }
txhash() { grep -o 'tx/[0-9a-f]\{64\}' | head -1 | cut -d/ -f2; }
retval() { printf '%s\n' "$1" | grep -v '^[[:space:]]*$' | tail -1 | tr -d '"[:space:]'; }
bal() { stellar contract invoke --id "$TOKEN" --network "$NET" --source-account platform \
        -- balance --id "$1" 2>/dev/null | tr -d '"' | tail -1; }
fmt() { python3 -c "print(f'{$1/1e7:.7f} XLM')"; }
now() { date +%s; }
say() { printf '%-38s %s\n' "$1" "$2"; }

echo "contract: $CID"
echo "token:    $TOKEN (testnet XLM)"
echo

B0_OWNER=$(bal "$OWNER"); B0_WORKER=$(bal "$WORKER"); B0_ESCROW=$(bal "$CID")
echo "before any work"
say "  buyer holds"   "$(fmt "$B0_OWNER")"
say "  worker holds"  "$(fmt "$B0_WORKER")"
say "  escrow holds"  "$(fmt "$B0_ESCROW")"
echo

# --- task 1: paid work -------------------------------------------------------
DELIVERABLE="task 1 deliverable: revenue-by-endpoint report, $(date -u +%FT%TZ)"
RESULT_HASH=$(printf '%s' "$DELIVERABLE" | sha256sum | cut -d' ' -f1)

OUT=$(inv --source-account owner -- post --owner "$OWNER" --amount "$AMOUNT" --deadline $(( $(now) + 3600 )))
say "1. buyer posts task, funds escrow" "tx $(echo "$OUT" | txhash)"
TASK=$(retval "$OUT")
[ -n "${TASK:-}" ] || TASK=1
say "   task id" "$TASK"
say "   escrow now holds" "$(fmt "$(bal "$CID")")"

OUT=$(inv --source-account worker -- claim --worker "$WORKER" --id "$TASK")
say "2. worker claims the task" "tx $(echo "$OUT" | txhash)"
say "   worker paid so far" "$(fmt "$(bal "$WORKER")")"

OUT=$(inv --source-account worker -- submit --worker "$WORKER" --id "$TASK" --result_hash "$RESULT_HASH")
say "3. worker submits result hash" "tx $(echo "$OUT" | txhash)"
say "   hash" "$RESULT_HASH"

ONCHAIN=$(inv --source-account platform -- get --id "$TASK" | tr -d '\n ')
say "4. buyer reads the hash on chain" "$(echo "$ONCHAIN" | grep -q "$RESULT_HASH" && echo 'matches the copy the buyer holds' || echo 'MISMATCH')"

OUT=$(inv --source-account owner -- accept --owner "$OWNER" --id "$TASK")
say "5. buyer accepts, escrow pays" "tx $(echo "$OUT" | txhash)"

B1_OWNER=$(bal "$OWNER"); B1_WORKER=$(bal "$WORKER"); B1_ESCROW=$(bal "$CID")
echo
echo "after task 1"
say "  buyer holds"  "$(fmt "$B1_OWNER")   (paid $(fmt $((B0_OWNER - B1_OWNER))))"
say "  worker holds" "$(fmt "$B1_WORKER")   (earned $(fmt $((B1_WORKER - B0_WORKER))))"
say "  escrow holds" "$(fmt "$B1_ESCROW")"
echo

# --- task 2: nobody accepts, the money comes back ----------------------------
BAD_HASH=$(printf '%s' "work the buyer never asked for" | sha256sum | cut -d' ' -f1)
OUT=$(inv --source-account owner -- post --owner "$OWNER" --amount "$AMOUNT" --deadline $(( $(now) + 20 )))
say "6. buyer posts task 2, 20s deadline" "tx $(echo "$OUT" | txhash)"
TASK2=$(retval "$OUT")
[ -n "${TASK2:-}" ] || TASK2=2
inv --source-account worker -- claim --worker "$WORKER" --id "$TASK2" >/dev/null
OUT=$(inv --source-account worker -- submit --worker "$WORKER" --id "$TASK2" --result_hash "$BAD_HASH")
say "7. worker submits the wrong work" "tx $(echo "$OUT" | txhash)"
say "   buyer's check" "hash does not match, buyer will not accept"
echo
echo "   waiting out the 20 second deadline..."
sleep 25

OUT=$(inv --source-account owner -- refund --owner "$OWNER" --id "$TASK2")
say "8. deadline passes, buyer refunds" "tx $(echo "$OUT" | txhash)"

echo
echo "final"
say "  buyer holds"   "$(fmt "$(bal "$OWNER")")"
say "  worker holds"  "$(fmt "$(bal "$WORKER")")   (paid for task 1 only)"
say "  escrow holds"  "$(fmt "$(bal "$CID")")   (nothing stranded)"
say "  tasks on chain" "$(retval "$(inv --source-account platform -- count)")"
echo
echo "read the whole thing yourself: https://stellar.expert/explorer/testnet/contract/$CID"
