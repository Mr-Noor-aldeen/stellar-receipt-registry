// Writes each settled payment into the Soroban receipt registry, so the totals
// can be read back from the chain instead of from this server's own files.
//
// Off unless both REGISTRY_CONTRACT_ID and SELLER_SECRET are set. A failure
// here is logged and never fails the request: the payment already settled, and
// the local store is still the record the dashboard reads.
import {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";

const RPC_URL = process.env.SOROBAN_RPC_URL || "https://soroban-testnet.stellar.org";
const CONTRACT_ID = process.env.REGISTRY_CONTRACT_ID || "";
const SELLER_SECRET = process.env.SELLER_SECRET || "";

export const registryEnabled = Boolean(CONTRACT_ID && SELLER_SECRET);

const server = registryEnabled ? new rpc.Server(RPC_URL) : null;
const keypair = registryEnabled ? Keypair.fromSecret(SELLER_SECRET) : null;

// "GET /api/price-feed" becomes "price_feed": Soroban symbols allow letters,
// digits and underscores only.
export function endpointSymbol(routeKey) {
  return routeKey
    .replace(/^[A-Z]+ /, "")
    .replace(/^\/api\//, "")
    .replace(/[^A-Za-z0-9_]/g, "_")
    .slice(0, 32);
}

async function waitFor(hash, tries = 20) {
  for (let i = 0; i < tries; i += 1) {
    const result = await server.getTransaction(hash);
    if (result.status === "SUCCESS") return result;
    if (result.status === "FAILED") throw new Error(`registry transaction failed: ${hash}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`registry transaction not confirmed in time: ${hash}`);
}

// Returns { hash, index } on success, or { skipped } when the registry is off.
export async function recordReceipt({ routeKey, payer, amountAtomic, txHash }) {
  if (!registryEnabled) return { skipped: "registry not configured" };
  if (!payer) return { skipped: "no payer on the settle" };
  if (!Number.isFinite(amountAtomic) || amountAtomic <= 0) {
    return { skipped: "no positive amount on the settle" };
  }

  const contract = new Contract(CONTRACT_ID);
  const account = await server.getAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      contract.call(
        "record",
        nativeToScVal(endpointSymbol(routeKey), { type: "symbol" }),
        new Address(payer).toScVal(),
        nativeToScVal(BigInt(amountAtomic), { type: "i128" }),
        nativeToScVal(Buffer.from(txHash, "hex"), { type: "bytes" }),
      ),
    )
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(keypair);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`registry rejected the transaction: ${JSON.stringify(sent.errorResult || sent)}`);
  }
  const result = await waitFor(sent.hash);
  const index = result.returnValue ? Number(scValToNative(result.returnValue)) : null;
  return { hash: sent.hash, index };
}
