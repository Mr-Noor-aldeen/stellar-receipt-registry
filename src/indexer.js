// Indexer: every payment the server recorded is checked against the chain
// before it counts. Two steps per transaction, both from Horizon:
//   1. the transaction exists and succeeded;
//   2. it carries a USDC transfer to our payee for the amount we recorded.
// A row that fails either step is marked, never counted.
import { appendEvent, readEvents } from "./store.js";

const HORIZON = process.env.HORIZON_URL || "https://horizon-testnet.stellar.org";
const PAY_TO = process.env.PAY_TO || "";
const USDC_ISSUER = process.env.USDC_ISSUER || "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const POLL_MS = Number(process.env.INDEXER_POLL_MS || 5000);

if (!PAY_TO) {
  console.error("PAY_TO is required: the indexer only counts transfers that reach our payee.");
  process.exit(1);
}

async function getJson(url) {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

const toAtomic = (amount) => Math.round(Number(amount) * 10_000_000);

// The transfer this payment should be: USDC, to our payee, for the recorded amount.
function findTransfer(operation) {
  const changes = operation.asset_balance_changes || [];
  return changes.find(
    (change) =>
      change.asset_code === "USDC" &&
      change.asset_issuer === USDC_ISSUER &&
      change.to === PAY_TO &&
      change.type === "transfer",
  );
}

async function verify(row) {
  const tx = await getJson(`${HORIZON}/transactions/${row.tx_hash}`);
  if (!tx) return; // not visible yet
  if (!tx.successful) {
    await appendEvent({ type: "failed", tx_hash: row.tx_hash, ledger: tx.ledger, reason: "transaction failed on chain" });
    return;
  }
  await appendEvent({
    type: "confirmed",
    tx_hash: row.tx_hash,
    ledger: tx.ledger,
    horizon_created_at: tx.created_at,
    source_account: tx.source_account,
    fee_account: tx.fee_account,
  });

  const ops = await getJson(`${HORIZON}/transactions/${row.tx_hash}/operations`);
  const records = ops?._embedded?.records || [];
  const transfer = records.map(findTransfer).find(Boolean);

  if (!transfer) {
    await appendEvent({
      type: "mismatch",
      tx_hash: row.tx_hash,
      reason: "no USDC transfer to our payee in this transaction",
    });
    console.log(`mismatch ${row.tx_hash.slice(0, 12)}... no transfer to payee`);
    return;
  }
  if (toAtomic(transfer.amount) !== Number(row.amount_atomic)) {
    await appendEvent({
      type: "mismatch",
      tx_hash: row.tx_hash,
      reason: `amount on chain ${transfer.amount} does not match recorded ${row.amount_atomic} atomic units`,
    });
    console.log(`mismatch ${row.tx_hash.slice(0, 12)}... amount ${transfer.amount}`);
    return;
  }
  if (row.payer && transfer.from !== row.payer) {
    await appendEvent({
      type: "mismatch",
      tx_hash: row.tx_hash,
      reason: `payer on chain ${transfer.from} does not match the settle response`,
    });
    console.log(`mismatch ${row.tx_hash.slice(0, 12)}... payer ${transfer.from.slice(0, 8)}`);
    return;
  }

  await appendEvent({
    type: "verified",
    tx_hash: row.tx_hash,
    ledger: tx.ledger,
    amount_atomic: toAtomic(transfer.amount),
    payee: transfer.to,
    payer: transfer.from,
    asset: `${transfer.asset_code}:${transfer.asset_issuer}`,
  });
  console.log(`verified ${row.tx_hash.slice(0, 12)}... ${transfer.amount} USDC from ${transfer.from.slice(0, 8)} at ledger ${tx.ledger}`);
}

async function tick() {
  const events = await readEvents();
  const done = new Set(
    events.filter((e) => e.type === "verified" || e.type === "mismatch" || e.type === "failed").map((e) => e.tx_hash),
  );
  const pending = [...new Map(
    events.filter((e) => e.type === "settled" && !done.has(e.tx_hash)).map((e) => [e.tx_hash, e]),
  ).values()];

  for (const row of pending) await verify(row);
}

async function main() {
  console.log(`indexer checking ${HORIZON} for transfers to ${PAY_TO} every ${POLL_MS}ms`);
  for (;;) {
    try {
      await tick();
    } catch (err) {
      console.error("indexer tick failed:", err.message);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

main();
