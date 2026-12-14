// One-time testnet setup: two funded accounts, a USDC trustline on both, and
// testnet USDC for the buyer bought on the Stellar DEX with free friendbot XLM.
// No faucet, no captcha, no spend. Secrets go to .env and are never printed.
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { Asset, Horizon, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const HORIZON_URL = process.env.HORIZON_URL || "https://horizon-testnet.stellar.org";
const FRIENDBOT_URL = process.env.FRIENDBOT_URL || "https://friendbot.stellar.org";
const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const XLM_TO_SPEND = "2";

const server = new Horizon.Server(HORIZON_URL);
const usdc = new Asset("USDC", USDC_ISSUER);

function loadEnv() {
  if (!existsSync(".env")) return {};
  const env = {};
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) env[match[1]] = match[2];
  }
  return env;
}

async function fund(publicKey) {
  try {
    await server.loadAccount(publicKey);
    return "already funded";
  } catch {
    const res = await fetch(`${FRIENDBOT_URL}/?addr=${encodeURIComponent(publicKey)}`);
    if (!res.ok) throw new Error(`friendbot ${res.status} for ${publicKey}`);
    return "funded by friendbot";
  }
}

async function submit(keypair, build) {
  const account = await server.loadAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, { fee: "100000", networkPassphrase: Networks.TESTNET });
  build(tx);
  tx.setTimeout(60);
  const built = tx.build();
  built.sign(keypair);
  return server.submitTransaction(built);
}

async function ensureTrustline(keypair) {
  const account = await server.loadAccount(keypair.publicKey());
  const has = account.balances.some((b) => b.asset_code === "USDC" && b.asset_issuer === USDC_ISSUER);
  if (has) return "trustline already open";
  await submit(keypair, (tx) =>
    tx.addOperation(Operation.changeTrust({ asset: usdc, limit: "1000000" })),
  );
  return "trustline opened";
}

async function buyUsdc(keypair) {
  const account = await server.loadAccount(keypair.publicKey());
  const balance = account.balances.find((b) => b.asset_code === "USDC" && b.asset_issuer === USDC_ISSUER);
  if (balance && Number(balance.balance) > 1) return `already holds ${balance.balance} USDC`;

  const paths = await server.strictSendPaths(Asset.native(), XLM_TO_SPEND, [usdc]).call();
  const best = paths.records[0];
  if (!best) throw new Error("no XLM/USDC path on the testnet DEX right now");
  const destMin = (Number(best.destination_amount) * 0.98).toFixed(7);
  const result = await submit(keypair, (tx) =>
    tx.addOperation(
      Operation.pathPaymentStrictSend({
        sendAsset: Asset.native(),
        sendAmount: XLM_TO_SPEND,
        destination: keypair.publicKey(),
        destAsset: usdc,
        destMin,
        path: best.path.map((hop) => new Asset(hop.asset_code, hop.asset_issuer)),
      }),
    ),
  );
  return `bought USDC with ${XLM_TO_SPEND} XLM (tx ${result.hash})`;
}

async function main() {
  const env = loadEnv();
  const buyer = env.BUYER_SECRET ? Keypair.fromSecret(env.BUYER_SECRET) : Keypair.random();
  const buyer2 = env.BUYER2_SECRET ? Keypair.fromSecret(env.BUYER2_SECRET) : Keypair.random();
  const seller = env.SELLER_SECRET ? Keypair.fromSecret(env.SELLER_SECRET) : Keypair.random();

  for (const [name, keypair] of [["buyer", buyer], ["buyer2", buyer2], ["seller", seller]]) {
    console.log(`${name}: ${keypair.publicKey()}`);
    console.log(`${name}: ${await fund(keypair.publicKey())}`);
    console.log(`${name}: ${await ensureTrustline(keypair)}`);
  }
  // Two funded payers, because a dashboard that cannot tell two agents apart
  // proves nothing.
  for (const [name, keypair] of [["buyer", buyer], ["buyer2", buyer2]]) {
    console.log(`${name}: ${await buyUsdc(keypair)}`);
  }

  for (const [name, keypair] of [["buyer", buyer], ["buyer2", buyer2], ["seller", seller]]) {
    const account = await server.loadAccount(keypair.publicKey());
    const balance = account.balances.find((b) => b.asset_code === "USDC" && b.asset_issuer === USDC_ISSUER);
    console.log(`balance ${name}: ${balance ? balance.balance : "0"} USDC`);
  }

  writeFileSync(
    ".env",
    [
      `BUYER_SECRET=${buyer.secret()}`,
      `BUYER2_SECRET=${buyer2.secret()}`,
      `SELLER_SECRET=${seller.secret()}`,
      `PAY_TO=${seller.publicKey()}`,
      "NETWORK=stellar:testnet",
      "FACILITATOR_URL=https://x402.org/facilitator",
      "PORT=4021",
      "HORIZON_URL=https://horizon-testnet.stellar.org",
      "",
    ].join("\n"),
  );
  chmodSync(".env", 0o600);
  console.log("wrote .env (mode 600). It holds testnet keys only. Never commit it.");
}

main().catch((err) => {
  console.error("setup failed:", err.message);
  process.exit(1);
});
