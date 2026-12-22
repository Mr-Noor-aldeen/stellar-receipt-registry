// Indexer: every payment the server recorded is checked twice before it counts.
//   1. the registry contract is read back: does it hold a receipt for this
//      transaction, for this amount, from this payer?
//   2. Horizon is read: did the transaction succeed, and does it carry a USDC
//      transfer to our payee for the recorded amount?
// The contract is our own record; Horizon is outside evidence. A row shows both
// and is marked when the contract does not hold it. The contract's own count and
// per-endpoint totals are logged too, so the dashboard can show the registry's
// numbers next to the server's.
import { appendEvent, readEvents } from "./store.js";
import { readRegistry, registryReadEnabled } from "./registry-read.js";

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

// The registry's own answer, logged only when it changes. Returns a map from
// transaction hash to the receipt the contract holds for it.
async function readContract(events) {
  if (!registryReadEnabled) return null;
  const snapshot = await readRegistry();
  const previous = [...events].reverse().find((event) => event.type === "registry");
  const changed =
    !previous ||
    previous.count !== snapshot.count ||
    JSON.stringify(previous.totals) !== JSON.stringify(snapshot.totals);
  if (changed) {
    await appendEvent({ type: "registry", ...snapshot });
    console.log(`registry: contract holds ${snapshot.count} receipts`);
  }
  return snapshot;
}

async function checkContract(row, snapshot) {
  const receipt = snapshot.receipts.find((entry) => entry.tx_hash === row.tx_hash);
  if (!receipt) {
    // Not an error: the server writes the receipt after the payment settles, so
    // a fresh row can reach the indexer first. It is retried on the next tick.
    return false;
  }
  if (receipt.amount !== Number(row.amount_atomic)) {
    await appendEvent({
      type: "mismatch",
      tx_hash: row.tx_hash,
      source: "registry",
      reason: `contract holds ${receipt.amount} atomic units for this transaction, the server recorded ${row.amount_atomic}`,
    });
    console.log(`mismatch ${row.tx_hash.slice(0, 12)}... contract amount ${receipt.amount}`);
    return true;
  }
  await appendEvent({
    type: "receipt",
    tx_hash: row.tx_hash,
    receipt_index: receipt.index,
    endpoint_symbol: receipt.endpoint,
    amount_atomic: receipt.amount,
    payer: receipt.payer,
    contract: snapshot.contract,
  });
  console.log(`receipt #${receipt.index} in the contract for ${row.tx_hash.slice(0, 12)}...`);
  return true;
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
      source: "horizon",
      reason: "no USDC transfer to our payee in this transaction",
    });
    console.log(`mismatch ${row.tx_hash.slice(0, 12)}... no transfer to payee`);
    return;
  }
  if (toAtomic(transfer.amount) !== Number(row.amount_atomic)) {
    await appendEvent({
      type: "mismatch",
      tx_hash: row.tx_hash,
      source: "horizon",
      reason: `amount on chain ${transfer.amount} does not match recorded ${row.amount_atomic} atomic units`,
    });
    console.log(`mismatch ${row.tx_hash.slice(0, 12)}... amount ${transfer.amount}`);
    return;
  }
  if (row.payer && transfer.from !== row.payer) {
    await appendEvent({
      type: "mismatch",
      tx_hash: row.tx_hash,
      source: "horizon",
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
  const snapshot = await readContract(events);
  const settledRows = [...new Map(
    events.filter((e) => e.type === "settled").map((e) => [e.tx_hash, e]),
  ).values()];
  const done = new Set(
    events.filter((e) => e.type === "verified" || e.type === "mismatch" || e.type === "failed").map((e) => e.tx_hash),
  );
  // The contract is matched separately from Horizon: the server writes its
  // receipt a second or two after the settle, so a row can be verified on
  // Horizon before the contract holds it. Both passes keep retrying their own
  // unfinished rows.
  const inContract = new Set(
    events
      .filter((e) => e.type === "receipt" || (e.type === "mismatch" && e.source === "registry"))
      .map((e) => e.tx_hash),
  );

  for (const row of settledRows) {
    if (snapshot && !inContract.has(row.tx_hash)) await checkContract(row, snapshot);
    if (!done.has(row.tx_hash)) await verify(row);
  }
}

async function main() {
  console.log(`indexer checking ${HORIZON} for transfers to ${PAY_TO} every ${POLL_MS}ms`);
  if (registryReadEnabled) console.log(`indexer reading the registry contract at ${process.env.REGISTRY_CONTRACT_ID}`);
  else console.log("no REGISTRY_CONTRACT_ID set: receipts are not read from a contract");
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
