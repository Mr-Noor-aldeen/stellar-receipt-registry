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
const HORIZON_URL = process.env.HORIZON_URL || "https://horizon-testnet.stellar.org";
const USDC_ISSUER = process.env.USDC_ISSUER || "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC_TESTNET = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

if (!PAY_TO) {
  console.error("PAY_TO is required: set it to the seller Stellar address (run npm run setup first).");
  process.exit(1);
}

const ENDPOINTS = {
  "GET /api/summarize": {
    price: "$0.001",
    description: "Extractive summary of a short piece of text: first sentences, word and keyword counts",
  },
  "GET /api/price-feed": {
    price: "$0.0005",
    description: "XLM/USDC price from the Stellar DEX order book",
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

// Words that carry no meaning on their own, kept short on purpose.
const STOPWORDS = new Set(
  ("the a an and or but if of to in on at for with from by as is are was were be been being it its this that these those " +
    "we you they he she i not no do does did so than then there here what which who whom when where how all any each " +
    "can could should would will just about into over under more most other some such only own same too very").split(" "),
);

// Extractive: split into sentences, keep the first few, count what is there.
// Deterministic, no model, no key, no network.
function summarize(text, maxSentences = 3, maxChars = 280) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return { summary: "", sentences: 0, words: 0, keywords: [] };
  const sentences = clean.match(/[^.!?]+[.!?]*/g) || [clean];
  let summary = "";
  let used = 0;
  for (const sentence of sentences) {
    const next = (summary + " " + sentence.trim()).trim();
    if (used > 0 && (used >= maxSentences || next.length > maxChars)) break;
    summary = next;
    used += 1;
  }
  if (summary.length > maxChars) summary = summary.slice(0, maxChars).trimEnd() + " ...";
  const words = clean.split(" ").filter(Boolean);
  const counts = new Map();
  for (const word of words) {
    const key = word.toLowerCase().replace(/[^a-z0-9'-]/g, "");
    if (key.length < 4 || STOPWORDS.has(key)) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const keywords = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([word, count]) => ({ word, count }));
  return { summary, sentences: used, words: words.length, keywords };
}

app.get("/api/summarize", (req, res) => {
  const text = String(req.query.text || "").slice(0, 4000);
  res.json({
    ...summarize(text),
    method: "extractive: the first sentences, plus word and keyword counts. No model, no key.",
  });
});

// The price is the real XLM/USDC order book on the Stellar DEX, read from the
// same Horizon the indexer uses. One venue, one pair, no aggregation.
const PRICE_TTL_MS = 10_000;
let priceCache = { at: 0, body: null };

app.get("/api/price-feed", async (req, res) => {
  const asset = String(req.query.asset || "XLM").toUpperCase();
  if (asset !== "XLM") {
    return res.status(400).json({
      error: `this endpoint serves XLM/USDC only, from the Stellar DEX order book; asked for ${asset}`,
    });
  }
  if (priceCache.body && Date.now() - priceCache.at < PRICE_TTL_MS) return res.json(priceCache.body);
  try {
    const book = await getOrderBook();
    const bestBid = Number(book.bids?.[0]?.price);
    const bestAsk = Number(book.asks?.[0]?.price);
    if (!Number.isFinite(bestBid) || !Number.isFinite(bestAsk)) {
      return res.status(503).json({ error: "the XLM/USDC order book is empty right now" });
    }
    const body = {
      asset: "XLM",
      quote: "USDC",
      price_usd: Number(((bestBid + bestAsk) / 2).toFixed(7)),
      best_bid: bestBid,
      best_ask: bestAsk,
      spread: Number((bestAsk - bestBid).toFixed(7)),
      source: `Stellar DEX order book, XLM/USDC, ${NETWORK}`,
      as_of: new Date().toISOString(),
    };
    priceCache = { at: Date.now(), body };
    res.json(body);
  } catch (err) {
    res.status(503).json({ error: `could not read the order book: ${err.message}` });
  }
});

async function getOrderBook() {
  const url =
    `${HORIZON_URL}/order_book?selling_asset_type=native` +
    `&buying_asset_type=credit_alphanum4&buying_asset_code=USDC&buying_asset_issuer=${USDC_ISSUER}&limit=1`;
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`${response.status} from Horizon`);
  return response.json();
}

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
