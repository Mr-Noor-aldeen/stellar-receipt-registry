// Deploys a receipt-registry contract of your own on Stellar testnet and wires
// it into .env, so the clone you are running records receipts with your keys.
//
// The deployed contract in the README belongs to the author's seller address and
// will refuse receipts from anyone else, so a judge needs their own instance.
// This command builds one from the wasm committed in contracts/receipt-registry/
// (rebuild it from source with `stellar contract build` if you prefer).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Address, BASE_FEE, Contract, Keypair, Networks, Operation, TransactionBuilder, nativeToScVal, rpc, scValToNative } from "@stellar/stellar-sdk";

const ENV_PATH = ".env";
const WASM_PATH = "contracts/receipt-registry/receipt_registry.wasm";

function readEnv() {
  const env = {};
  if (!existsSync(ENV_PATH)) return env;
  for (const line of readFileSync(ENV_PATH, "utf8").split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) env[match[1]] = match[2];
  }
  return env;
}

function setEnv(key, value) {
  const lines = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, "utf8").split("\n") : [];
  const kept = lines.filter((line) => !line.startsWith(`${key}=`));
  while (kept.length && kept[kept.length - 1] === "") kept.pop();
  kept.push(`${key}=${value}`, "");
  writeFileSync(ENV_PATH, kept.join("\n"), { mode: 0o600 });
}

const env = readEnv();
const secret = env.SELLER_SECRET;
if (!secret) {
  console.error("no SELLER_SECRET in .env; run `npm run setup` first");
  process.exit(1);
}
if (!existsSync(WASM_PATH)) {
  console.error(`missing ${WASM_PATH}; build it with: cd contracts/receipt-registry && stellar contract build`);
  process.exit(1);
}

const rpcUrl = env.SOROBAN_RPC_URL || "https://soroban-testnet.stellar.org";
const server = new rpc.Server(rpcUrl);
const keypair = Keypair.fromSecret(secret);
const seller = keypair.publicKey();

async function submit(operation, label) {
  const account = await server.getAccount(seller);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(operation)
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(keypair);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error(`${label} rejected: ${JSON.stringify(sent.errorResult || sent)}`);
  for (let i = 0; i < 30; i += 1) {
    const result = await server.getTransaction(sent.hash);
    if (result.status === "SUCCESS") return { hash: sent.hash, value: result.returnValue };
    if (result.status === "FAILED") throw new Error(`${label} failed on chain: ${sent.hash}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`${label} not confirmed in time: ${sent.hash}`);
}

const wasm = readFileSync(WASM_PATH);
console.log(`seller:   ${seller}`);
console.log(`wasm:     ${WASM_PATH} (${wasm.length} bytes)`);

const upload = await submit(Operation.uploadContractWasm({ wasm }), "upload");
const wasmHash = scValToNative(upload.value);
console.log(`upload:   ${upload.hash}`);

const create = await submit(
  Operation.createCustomContract({ address: new Address(seller), wasmHash }),
  "create",
);
const contractId = scValToNative(create.value).toString();
console.log(`create:   ${create.hash}`);
console.log(`contract: ${contractId}`);

const init = await submit(new Contract(contractId).call("init", new Address(seller).toScVal()), "init");
console.log(`init:     ${init.hash}`);

setEnv("REGISTRY_CONTRACT_ID", contractId);
console.log(`wrote REGISTRY_CONTRACT_ID=${contractId} to .env`);
console.log("now run `npm run demo` in one shell and `./demo.sh` in another, and the receipt will land on your own contract");
