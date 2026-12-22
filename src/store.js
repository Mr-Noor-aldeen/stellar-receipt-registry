// Append-only event log. "settled" is the server's own record of a successful
// settle from the facilitator. The indexer adds "confirmed" (Horizon saw the
// transaction), "verified" (the USDC transfer matches), "receipt" (the registry
// contract holds this payment) and "registry" (the contract's own count and
// totals). The dashboard counts only rows the chain verified.
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

export const STORE_PATH =
  process.env.STORE_PATH || path.join(process.cwd(), "data", "payments.jsonl");

export async function appendEvent(event) {
  await mkdir(path.dirname(STORE_PATH), { recursive: true });
  await appendFile(STORE_PATH, JSON.stringify({ ...event, at: event.at || new Date().toISOString() }) + "\n");
}

export async function readEvents() {
  let raw = "";
  try {
    raw = await readFile(STORE_PATH, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  return raw
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

export function reduce(events) {
  const byHash = new Map();
  for (const event of events) {
    if (!event.tx_hash) continue;
    const row = byHash.get(event.tx_hash) || { tx_hash: event.tx_hash };
    if (event.type === "settled") {
      row.endpoint = event.endpoint;
      row.price = event.price;
      row.amount_atomic = event.amount_atomic;
      row.asset = event.asset;
      row.network = event.network;
      row.payer = event.payer;
      row.settled_at = event.at;
    }
    if (event.type === "verified") {
      row.chain_verified = true;
      row.verified_amount_atomic = event.amount_atomic;
      row.verified_payee = event.payee;
      row.verified_asset = event.asset;
      row.ledger = event.ledger;
    }
    if (event.type === "mismatch") {
      row.chain_mismatch = event.reason;
    }
    if (event.type === "failed") {
      row.chain_failed = event.reason;
    }
    if (event.type === "receipt") {
      row.contract_verified = true;
      row.receipt_index = event.receipt_index;
      row.receipt_endpoint = event.endpoint_symbol;
    }
    if (event.type === "confirmed") {
      row.ledger = event.ledger;
      row.horizon_created_at = event.horizon_created_at;
      row.confirmed_at = event.at;
      row.source_account = event.source_account;
    }
    byHash.set(event.tx_hash, row);
  }
  const all = [...byHash.values()].sort((a, b) =>
    String(b.settled_at || "").localeCompare(String(a.settled_at || "")),
  );
  // A row counts only when the chain confirmed it: amount and payee read out of
  // the transaction, not taken from the server's log.
  const confirmed = all.filter((row) => row.chain_verified);
  const rejected = all.filter((row) => row.chain_mismatch || row.chain_failed);
  // The newest snapshot of the contract's own numbers, if the indexer read one.
  const registry = [...events].reverse().find((event) => event.type === "registry") || null;
  const byEndpoint = new Map();
  for (const row of confirmed) {
    const entry = byEndpoint.get(row.endpoint) || {
      endpoint: row.endpoint,
      payments: 0,
      amount_atomic: 0,
      payers: new Set(),
    };
    entry.payments += 1;
    entry.amount_atomic += Number(row.verified_amount_atomic || 0);
    if (row.payer) entry.payers.add(row.payer);
    byEndpoint.set(row.endpoint, entry);
  }
  return {
    totals: {
      confirmed_payments: confirmed.length,
      pending_payments: all.length - confirmed.length - rejected.length,
      rejected_payments: rejected.length,
      amount_atomic: confirmed.reduce((sum, row) => sum + Number(row.verified_amount_atomic || 0), 0),
      distinct_payers: new Set(confirmed.map((row) => row.payer).filter(Boolean)).size,
      // How many of the counted payments the registry contract also holds. When
      // no contract is configured this is 0 and the dashboard says so.
      in_contract: confirmed.filter((row) => row.contract_verified).length,
    },
    registry: registry
      ? {
          contract: registry.contract,
          count: registry.count,
          totals: registry.totals,
          read_at: registry.read_at,
        }
      : null,
    endpoints: [...byEndpoint.values()].map((entry) => ({
      endpoint: entry.endpoint,
      payments: entry.payments,
      amount_atomic: entry.amount_atomic,
      distinct_payers: entry.payers.size,
    })),
    payments: all.slice(0, 50).map((row) => ({
      ...row,
      amount_atomic: row.verified_amount_atomic || row.amount_atomic,
    })),
  };
}
