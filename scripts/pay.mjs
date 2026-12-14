// Buys one request from the local server: the client hits a paid endpoint,
// gets a 402, signs a USDC authorization for the facilitator, and retries.
// Usage: node scripts/pay.mjs [path] [--with BUYER|BUYER2|SELLER]
import { existsSync, readFileSync } from "node:fs";
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import { createEd25519Signer } from "@x402/stellar";

const env = {};
if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) env[match[1]] = match[2];
  }
}

const args = process.argv.slice(2);
const withIndex = args.indexOf("--with");
const who = withIndex >= 0 ? args[withIndex + 1] : "BUYER";
const target = args.find((arg, i) => !arg.startsWith("--") && i !== withIndex + 1) || "/api/summarize?text=agents%20pay%20per%20request";
const base = env.BASE_URL || `http://localhost:${env.PORT || 4021}`;
const url = new URL(target, base).toString();

const secret = { BUYER: env.BUYER_SECRET, BUYER2: env.BUYER2_SECRET, SELLER: env.SELLER_SECRET }[who];
if (!secret) {
  console.error("no key found; run npm run setup first");
  process.exit(1);
}

const signer = createEd25519Signer(secret, "stellar:testnet");
const client = new x402Client().register("stellar:testnet", new ExactStellarScheme(signer));
const fetchWithPayment = wrapFetchWithPayment(fetch, client);

console.log(`${who} paying ${url}`);
const response = await fetchWithPayment(url, { method: "GET" });
const body = await response.text();
const header = response.headers.get("payment-response") || response.headers.get("x-payment-response");
let settle = null;
if (header) {
  try {
    settle = decodePaymentResponseHeader(header);
  } catch {
    settle = null;
  }
}
console.log(`status ${response.status}`);
console.log(body.slice(0, 400));
if (settle) console.log("settled:", JSON.stringify(settle));
else console.log("no payment-response header on this response");
