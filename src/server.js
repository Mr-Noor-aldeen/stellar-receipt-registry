// Paid API server. Two endpoints behind x402 (scheme "exact", stellar:testnet).
// On every successful settle it appends one event to the store; the indexer
// confirms that transaction on chain before the dashboard counts it.
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactStellarScheme } from "@x402/stellar/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { appendEvent, readEvents, reduce } from "./store.js";
import { recordReceipt, registryEnabled } from "./registry.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.PORT || 4021);
const PAY_TO = process.env.PAY_TO || "";
const NETWORK = process.env.NETWORK || "stellar:testnet";
const FACILITATOR_URL = process.env.FACILITATOR_URL || "https://x402.org/facilitator";
const FACILITATOR_API_KEY = process.env.FACILITATOR_API_KEY || "";
const USDC_TESTNET = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

if (!PAY_TO) {
  console.error("PAY_TO is required: set it to the seller Stellar address (run npm run setup first).");
  process.exit(1);
}

const ENDPOINTS = {
  "GET /api/summarize": {
    price: "$0.001",
    description: "Summarize a short piece of text",
  },
  "GET /api/price-feed": {
    price: "$0.0005",
    description: "Latest price for one asset",
  },
};

const facilitatorClient = new HTTPFacilitatorClient({
  url: FACILITATOR_URL,
  ...(FACILITATOR_API_KEY
    ? {
        createAuthHeaders: async () => {
          const headers = { Authorization: `Bearer ${FACILITATOR_API_KEY}` };
          return { verify: headers, settle: headers, supported: headers };
        },
      }
    : {}),
});

const app = express();

// Registered before the payment middleware so it sees every response.
app.use((req, res, next) => {
  res.on("finish", () => {
    // The 402 is the interesting half of the handshake: it carries the price,
    // the payee and the asset the client has to pay. Log it so a demo run can
    // show it happened.
    if (res.statusCode === 402) {
      const challenge = res.getHeader("PAYMENT-REQUIRED") || res.getHeader("X-PAYMENT-REQUIRED") || "";
      const decoded = (() => {
        try {
          return Buffer.from(String(challenge), "base64").toString("utf8");
        } catch {
          return String(challenge);
        }
      })();
      console.log(`402 ${req.method} ${req.path} payment-required: ${decoded.slice(0, 400)}`);
      return;
    }
    if (res.statusCode !== 200) return;
    const raw = res.getHeader("PAYMENT-RESPONSE") || res.getHeader("X-PAYMENT-RESPONSE");
    if (!raw) return;
    let settle;
    try {
      settle = JSON.parse(Buffer.from(String(raw), "base64").toString("utf8"));
    } catch {
      return;
    }
    if (!settle || !settle.success || !settle.transaction) return;
    const routeKey = `GET ${req.route ? req.baseUrl + req.route.path : req.path}`;
    const price = ENDPOINTS[routeKey]?.price || "";
    appendEvent({
      type: "settled",
      tx_hash: settle.transaction,
      endpoint: routeKey,
      price,
      amount_atomic: dollarsToAtomic(price),
      asset: USDC_TESTNET,
      network: settle.network || NETWORK,
      payer: settle.payer || "",
      facilitator: FACILITATOR_URL,
    }).catch((err) => console.error("store write failed:", err.message));

    // Write the same settle into the receipt registry, if one is configured.
    // Fire and forget: the payment already succeeded, so a registry problem
    // must never turn a 200 into an error.
    if (registryEnabled) {
      recordReceipt({
        routeKey,
        payer: settle.payer || "",
        amountAtomic: dollarsToAtomic(price),
        txHash: settle.transaction,
      })
        .then((out) => {
          if (out.skipped) console.warn("registry skipped:", out.skipped);
          else console.log(`registry: receipt ${out.index} for ${settle.transaction.slice(0, 12)} (${out.hash})`);
        })
        .catch((err) => console.error("registry write failed:", err.message));
    }
  });
  next();
});

app.use(
  paymentMiddleware(
    {
      "GET /api/summarize": {
        accepts: [
          { scheme: "exact", price: ENDPOINTS["GET /api/summarize"].price, network: NETWORK, payTo: PAY_TO },
        ],
        description: ENDPOINTS["GET /api/summarize"].description,
        mimeType: "application/json",
      },
      "GET /api/price-feed": {
        accepts: [
          { scheme: "exact", price: ENDPOINTS["GET /api/price-feed"].price, network: NETWORK, payTo: PAY_TO },
        ],
        description: ENDPOINTS["GET /api/price-feed"].description,
        mimeType: "application/json",
      },
    },
    new x402ResourceServer(facilitatorClient).register(NETWORK, new ExactStellarScheme()),
  ),
);

app.get("/api/summarize", (req, res) => {
  const text = String(req.query.text || "").slice(0, 500);
  res.json({
    summary: text ? text.split(/\s+/).slice(0, 12).join(" ") + (text.split(/\s+/).length > 12 ? " ..." : "") : "",
    words: text ? text.split(/\s+/).filter(Boolean).length : 0,
  });
});

app.get("/api/price-feed", (req, res) => {
  // Deliberately fake data: this is a demo endpoint, not a price oracle.
  res.json({ asset: String(req.query.asset || "XLM"), price_usd: 0.42, as_of: new Date().toISOString() });
});

app.get("/api/stats", async (_req, res) => {
  res.json(reduce(await readEvents()));
});

app.get("/health", (_req, res) => res.json({ ok: true }));

app.use(express.static(path.join(__dirname, "dashboard")));

app.listen(PORT, () => {
  console.log(`paid API on http://localhost:${PORT}`);
  console.log(`dashboard on http://localhost:${PORT}/`);
  console.log(`payTo ${PAY_TO} on ${NETWORK} via ${FACILITATOR_URL}`);
});

function dollarsToAtomic(price) {
  const match = /^\$?([0-9]*\.?[0-9]+)$/.exec(String(price));
  if (!match) return 0;
  return Math.round(Number(match[1]) * 10_000_000);
}
