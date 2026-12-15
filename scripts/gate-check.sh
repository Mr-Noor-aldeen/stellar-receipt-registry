#!/usr/bin/env bash
# The four checks a fresh machine has to pass, in one script, against a running app.
#
#   1. a real 402 with payment requirements comes back from the paid endpoint
#   2. a settle response carries a transaction hash
#   3. that hash shows up in the dashboard data within 30 seconds, timed
#   4. the hash resolves on Horizon to a successful transaction with the right
#      amount and the right seller
#
# Two different payer keys pay, so the rows cannot come from a single reused
# fixture. Exits non-zero if any check fails.
set -uo pipefail
cd "$(dirname "$0")/.."

BASE="${BASE_URL:-http://localhost:${PORT:-4021}}"
FAILED=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; FAILED=1; }

if [ -f .env ]; then set -a; . ./.env; set +a; fi
PAY_TO_ADDR="${PAY_TO:-}"

echo "== check 1: a real 402 with payment requirements"
HEADERS=$(curl -s -D - -o /dev/null "$BASE/api/summarize" || true)
STATUS=$(printf '%s' "$HEADERS" | head -1 | awk '{print $2}')
CHALLENGE=$(printf '%s' "$HEADERS" | tr -d '\r' | awk 'BEGIN{IGNORECASE=1} /^payment-required:/ {sub(/^[^:]*: */,""); print}')
if [ "$STATUS" = "402" ] && [ -n "$CHALLENGE" ]; then
  # Decode with node, not base64: macOS ships a base64 whose -d means something else.
  DECODED=$(printf '%s' "$CHALLENGE" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(Buffer.from(s.trim(),"base64").toString("utf8"))}catch{process.stdout.write(s)}})')
  echo "402 with payment requirements: ${DECODED:0:400}"
  case "$DECODED" in
    *payTo*|*accepts*) pass "402 carries payment requirements" ;;
    *) fail "402 arrived but the requirements did not name a payee" ;;
  esac
else
  fail "no 402 with a payment-required header (status ${STATUS:-none})"
fi

echo "== check 2: settle responses carry a transaction hash"
run_payment() {
  local out
  out=$(node scripts/pay.mjs "$@" 2>&1)
  printf '%s\n' "$out" | tail -2 >&2
  printf '%s\n' "$out" | grep -o '"transaction":"[0-9a-f]\{64\}"' | head -1 | cut -d'"' -f4
}
HASH_A=$(run_payment)
HASH_B=$(run_payment /api/price-feed --with BUYER2)
if [ -n "$HASH_A" ] && [ -n "$HASH_B" ] && [ "$HASH_A" != "$HASH_B" ]; then
  pass "two settles, two distinct hashes: ${HASH_A:0:12} and ${HASH_B:0:12}"
else
  fail "expected two distinct settle hashes, got '${HASH_A:0:12}' and '${HASH_B:0:12}'"
fi

echo "== check 3: both hashes appear in the dashboard data within 30 seconds"
START=$(date +%s)
SEEN_A=0
SEEN_B=0
STATS=""
while [ $(( $(date +%s) - START )) -lt 30 ]; do
  STATS=$(curl -s "$BASE/api/stats" || echo "")
  printf '%s' "$STATS" | grep -q "$HASH_A" && SEEN_A=1
  printf '%s' "$STATS" | grep -q "$HASH_B" && SEEN_B=1
  if [ "$SEEN_A" = "1" ] && [ "$SEEN_B" = "1" ]; then break; fi
  sleep 1
done
ELAPSED=$(( $(date +%s) - START ))
PAYERS=$(printf '%s' "$STATS" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const rows=(j.rows||j.payments||j.data||[]);const p=new Set(rows.map(r=>r.payer).filter(Boolean));console.log([...p].join(" "))}catch{console.log("")}})')
DISTINCT=$(printf '%s' "$PAYERS" | tr ' ' '\n' | grep -c . )
if [ "$SEEN_A" = "1" ] && [ "$SEEN_B" = "1" ] && [ "$ELAPSED" -lt 30 ]; then
  pass "both rows in the dashboard after ${ELAPSED}s, distinct payers: ${DISTINCT}"
else
  fail "rows not both visible after ${ELAPSED}s (A=${SEEN_A} B=${SEEN_B})"
fi

echo "== check 4: Horizon agrees with each hash"
check_horizon() {
  local hash="$1" expect_atomic="$2"
  curl -s "https://horizon-testnet.stellar.org/transactions/$hash" > /tmp/gate-tx.json
  curl -s "https://horizon-testnet.stellar.org/transactions/$hash/effects" > /tmp/gate-fx.json
  node -e '
const fs=require("fs");
const tx=JSON.parse(fs.readFileSync("/tmp/gate-tx.json","utf8"));
const fx=JSON.parse(fs.readFileSync("/tmp/gate-fx.json","utf8"));
const hash=process.argv[1], want=Number(process.argv[2]), payTo=process.argv[3];
if(!tx.successful){console.log(`FAIL  ${hash.slice(0,12)} not successful`);process.exit(1)}
// The x402 charge is a Soroban invoke of the USDC contract, so the amount and
// the payee show up as effects, not as a classic payment operation.
const credit=(fx._embedded?.records||[]).find(e=>e.type==="account_credited"&&String(e.asset_code||"").toUpperCase()==="USDC");
if(!credit){console.log(`FAIL  ${hash.slice(0,12)} credits no USDC`);process.exit(1)}
const got=Math.round(Number(credit.amount)*1e7);
const okAmount = got===want;
const okPayee = !payTo || credit.account===payTo;
console.log(`${okAmount&&okPayee?"PASS":"FAIL"}  ${hash.slice(0,12)} successful, credited ${credit.amount} USDC to ${credit.account.slice(0,6)}... (expected ${want} atomic to ${payTo?payTo.slice(0,6)+"...":"any"})`);
process.exit(okAmount&&okPayee?0:1);
' "$hash" "$expect_atomic" "$PAY_TO_ADDR" || FAILED=1
}
[ -n "$HASH_A" ] && check_horizon "$HASH_A" 10000
[ -n "$HASH_B" ] && check_horizon "$HASH_B" 5000

echo
if [ "$FAILED" = "0" ]; then echo "GATE: PASS"; else echo "GATE: FAIL"; fi
exit "$FAILED"
