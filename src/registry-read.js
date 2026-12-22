// Reads the receipt registry straight from the contract: how many receipts it
// holds, the totals it keeps per endpoint, and each receipt it stored. This is
// the chain's own answer, not the server's log, so the dashboard can show both
// and a judge can see them agree.
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";

const RPC_URL = process.env.SOROBAN_RPC_URL || "https://soroban-testnet.stellar.org";
const CONTRACT_ID = process.env.REGISTRY_CONTRACT_ID || "";
// Symbols the server writes for its two endpoints; Soroban symbols allow
// letters, digits and underscores only, so /api/price-feed becomes price_feed.
const ENDPOINTS = ["summarize", "price_feed"];
// A simulation needs a source account but never uses it: nothing is signed and
// nothing is submitted, so the zero account is fine.
const SIMULATION_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export const registryReadEnabled = Boolean(CONTRACT_ID);

const server = registryReadEnabled ? new rpc.Server(RPC_URL) : null;

async function view(method, args = []) {
  const contract = new Contract(CONTRACT_ID);
  const tx = new TransactionBuilder(new Account(SIMULATION_SOURCE, "0"), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();
  const simulation = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(`${method}: ${simulation.error}`);
  }
  return scValToNative(simulation.result.retval);
}

// Returns null when no registry is configured, so callers can stay silent.
export async function readRegistry() {
  if (!registryReadEnabled) return null;

  const count = Number(await view("count"));
  const totals = {};
  for (const endpoint of ENDPOINTS) {
    totals[endpoint] = Number(
      await view("total_for_endpoint", [nativeToScVal(endpoint, { type: "symbol" })]),
    );
  }

  const receipts = [];
  for (let index = 0; index < Math.min(count, 25); index += 1) {
    const receipt = await view("get", [nativeToScVal(index, { type: "u32" })]);
    receipts.push({
      index,
      endpoint: String(receipt.endpoint),
      payer: String(receipt.payer),
      amount: Number(receipt.amount),
      tx_hash: Buffer.from(receipt.tx_hash).toString("hex"),
    });
  }

  return {
    contract: CONTRACT_ID,
    count,
    totals,
    receipts,
    read_at: new Date().toISOString(),
  };
}
