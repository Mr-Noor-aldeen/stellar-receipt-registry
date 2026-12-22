# Stellar receipt registry

**What it does.** A seller charges software agents for API calls in USDC over x402 on Stellar testnet, and every settled payment is written into a Soroban contract, so anyone can read back what each endpoint earned from which payer without trusting the seller's own log.

**Who it is for.** A developer or a small team selling API calls to software agents, who needs a paywall without accounts, cards or invoices, and a revenue figure they can show a customer or an auditor without asking them to trust a database.

**How to run it.** Two ways, and you can pick either: check the author's deployment in a browser with nothing installed, or run the whole thing yourself in about two minutes and get your own contract and your own receipts. Both are below.

**The two paid endpoints.** `/api/summarize?text=...` returns the first sentences of what you send, with word and keyword counts: extractive, deterministic, no model and no key. `/api/price-feed?asset=XLM` returns the mid price of the XLM/USDC order book read from the Stellar DEX through Horizon, with the best bid, best ask and spread it came from, so the number can be checked against the book it came from. Any other asset is refused rather than invented.

**Check the price yourself.** The endpoint's number is the mid of the best bid and the best ask on that book, so you can recompute it from Horizon without paying:

```bash
curl -s 'https://horizon-testnet.stellar.org/order_book?selling_asset_type=native&buying_asset_type=credit_alphanum4&buying_asset_code=USDC&buying_asset_issuer=GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5&limit=1' \
  | jq '{best_bid: .bids[0].price, best_ask: .asks[0].price, mid: ((.bids[0].price|tonumber) + (.asks[0].price|tonumber)) / 2}'
```

The `price_usd` the endpoint returns is that `mid`, rounded to seven decimals, for as long as its ten second cache holds. Run on 22 December 2026 it printed best bid 0.1162945, best ask 0.117115, mid 0.1167047, and a paid call to `/api/price-feed` returned 0.1167047.

**Disclosure.** The paid API, indexer and dashboard code predates the submission window and was proven on testnet on 11 and 12 December 2026; the Soroban receipt registry, its eight tests, the server-side registry write, the documentation and every transaction cited here were written inside the window, on or after 14 December 2026 at 21:00 PKT. The indexer reading the registry contract (`src/registry-read.js` and the contract step in `src/indexer.js`) and the two endpoints returning real answers instead of demo data were written on 22 December 2026, also inside the window; so were the agent escrow contract, its nine tests, its three scripts and the transactions in docs/ESCROW-PROOF.md.

## Path 1: check it in a browser (nothing to install)

Everything here is already on Stellar testnet, published from this project's own runs. Nothing to clone, nothing to pay.

Contract: [`CAAARPBNBCU2QLPZOUZR3U4FREW4MRYKXQOHGRAF6TTH7XKVHXIO5ZTA`](https://stellar.expert/explorer/testnet/contract/CAAARPBNBCU2QLPZOUZR3U4FREW4MRYKXQOHGRAF6TTH7XKVHXIO5ZTA)

| Transaction | What it proves |
| --- | --- |
| [`5339c80d…452a`](https://stellar.expert/explorer/testnet/tx/5339c80d635ffaeccb369e2652e13279de1c923a05a7e59d635199abe2d5452a) | the registry contract was deployed |
| [`6fec594a…5bd7`](https://stellar.expert/explorer/testnet/tx/6fec594a271e512ba7c5154effcd0b2a8d3c12f89efa912328791147fdc85bd7) | `init` stored the seller address the contract accepts receipts from |
| [`74445ce6…ffea`](https://stellar.expert/explorer/testnet/tx/74445ce6ec5362ac3bdc70509d7d3aaa6bc90c4cd8fe498f4aab99abaa2bffea) | a real 0.001 USDC payment settled for `/api/summarize` |
| [`611636a5…8e47`](https://stellar.expert/explorer/testnet/tx/611636a52e36cb7eaf97469a5c9574d30fe4b9acd916438c1b862679e3848e47) | the receipt written for that payment, by hand, before the server could do it |
| [`1807f4a5…0bab`](https://stellar.expert/explorer/testnet/tx/1807f4a56ad94cbe21dbe3561a31f1abe189a5eb70dc55e71662cde6cf8e0bab) | a real 0.0005 USDC payment settled for `/api/price-feed` |
| [`952593ae…29e8`](https://stellar.expert/explorer/testnet/tx/952593ae1043ac469c8d24362ff75b964301188489a7f36a9b1f9171302e29e8) | the receipt written for that payment, also by hand |
| [`d18db8c6…09d9`](https://stellar.expert/explorer/testnet/tx/d18db8c6be88870846f2a60a7b6177bab2cb0861d0bf7b5676cd4d399d0609d9) | a payment after the server learned to write receipts itself |
| [`052d95e1…dcd1`](https://stellar.expert/explorer/testnet/tx/052d95e19a127d4cd0a96ee350889ad5732bf2a57b765ae9ec935c1bd780dcd1) | a second such payment, from the other payer key |
| [`0b639403…e671`](https://stellar.expert/explorer/testnet/tx/0b639403674d20fca51cebe5213872866e8d0cbedc39c7d3062269efc2b6e671) | the receipt the server wrote for that payment, index 3 |

Reading the contract back returns `count` 4, `total_for_endpoint(summarize)` 20000, `total_for_endpoint(price_feed)` 10000, and `total_for_payer` 10000 for the second payer. Those match the four payments above, and each receipt stores the payment hash it came from, so the number traces to a payment rather than to a log line.

One limit of this path, stated plainly: that deployment accepts receipts only from the author's seller address, so it will refuse yours. That is what Path 2 is for.

## Path 2: run it yourself (your own contract, your own keys)

Requirements: Node 22 is what every run in this repository used. Node 20 or newer is claimed and untested on 20. Rust and the Stellar CLI are needed only if you want to build the contract yourself; `npm run registry:deploy` does not need them, because the compiled wasm is committed.

It also needs internet access to five services: friendbot, which funds the throwaway accounts; Horizon, which the indexer reads transactions from; Soroban RPC, which the indexer reads the receipt contract from; the Stellar DEX, where `npm run setup` buys testnet USDC; and the x402 facilitator, which verifies and settles each payment. Without them `npm run setup` and the payments fail, and there is nothing to fall back on.

`./demo.sh` needs bash and curl, so macOS and Linux are fine and plain Windows is not.

```bash
npm ci
npm run setup              # throwaway testnet keys, USDC trustlines, testnet USDC, writes .env
npm run registry:deploy    # your own receipt contract on testnet, wired into .env
npm run demo               # the one command that starts the demo: paid API and indexer together
```

Then open <http://localhost:4021/>, and in a second shell:

```bash
./demo.sh          # fires two payments from two payer keys and runs the four checks
npm run pay        # or pay by hand: buyer pays for /api/summarize
npm run pay -- /api/price-feed --with BUYER2
```

`npm run registry:deploy` uploads the committed contract wasm, creates a contract instance owned by the seller key your clone just generated, runs `init`, and writes `REGISTRY_CONTRACT_ID` into `.env`. It takes about fifteen seconds and prints the upload, create and init hashes. From then on the server writes a receipt into your contract after each settle, so the on-chain half is yours rather than ours.

`./demo.sh` runs `scripts/gate-check.sh`, which checks four things and prints a line for each:

1. the paid endpoint answers with a real 402 that carries payment requirements (price, asset, payee);
2. the settle response carries a transaction hash;
3. that hash appears in the dashboard data within 30 seconds, with the elapsed time printed;
4. the hash resolves on Horizon to a successful transaction crediting the right amount of USDC to the seller.

Two different payer keys pay, so the rows cannot come from one reused fixture. This was run on a fresh clone with no `.env` and no `node_modules`, and all four checks passed.

Environment variables. `npm run setup` writes them into `.env`, which is gitignored and must never be committed. No secrets belong in the repository.

```bash
BUYER_SECRET=              # throwaway testnet key, written by npm run setup
BUYER2_SECRET=             # throwaway testnet key, written by npm run setup
SELLER_SECRET=             # throwaway testnet key, written by npm run setup
PAY_TO=                    # the seller address payments settle to, written by npm run setup
NETWORK=stellar:testnet
PORT=4021
FACILITATOR_URL=           # the x402 facilitator the server verifies and settles with
HORIZON_URL=               # the Horizon endpoint the indexer reads
REGISTRY_CONTRACT_ID=      # written by npm run registry:deploy; empty means no on-chain receipt
```

`SOROBAN_RPC_URL` is optional and defaults to `https://soroban-testnet.stellar.org`; `npm run registry:deploy`, the server and the indexer read it but never write it.

## What is unfinished or mocked

- The price endpoint is one venue and one pair: the XLM/USDC order book on the Stellar DEX, mid price from best bid and ask, cached for ten seconds, and it refuses any other asset with a 400. It is a real market price, not an aggregate and not a price oracle.
- The summarizer is extractive: it keeps the first few sentences and counts words and keywords. It does not rewrite, so it will not compress a paragraph the way a model would, and it takes at most 4000 characters of input.
- The indexer reads the contract per payment, but the two numbers are not reconciled automatically. Each counted payment shows the receipt index the contract holds for it, and the contract's own count and per-endpoint totals are shown next to the server's, so a reader can compare them; nothing fails the build when they disagree. The contract's totals also include receipts whose payments the server never logged, such as the two written by hand.
- Reading the contract costs one Soroban RPC simulation per receipt plus one per endpoint per indexer pass, so it is capped at the newest 25 receipts and is off entirely when `REGISTRY_CONTRACT_ID` is empty.
- The registry write happens alongside the server's own `data/payments.jsonl`, fire and forget, and is off unless `REGISTRY_CONTRACT_ID` is set. The first two receipts were written by hand before that existed. It lands a few seconds after the payment, so if you read the contract the instant a payment returns you may still see the previous count.
- The contract deployed in Path 1 accepts receipts only from the author's seller address, so it will refuse yours. `npm run registry:deploy` gives you your own instance in one command, which is the path a judge should use.
- The Docker path (`Dockerfile`, `docker-compose.yml`) is provided and has never been run. The machine this was built on has no Docker. The local path above is the one that was tested.
- No hosted deployment. Everything runs on localhost, on testnet, with throwaway keys.
- There is no authentication on the dashboard. It is a local demo, not a hosted product.

## The contract

Source in `contracts/receipt-registry/`, Rust, Soroban SDK 30.

A receipt stores the endpoint, the payer, the amount in atomic units, and the transaction hash of the payment it came from. The same transaction hash cannot be recorded twice, so a payment cannot be counted twice. Only the seller address stored by `init` may record. The function and error list is in [contracts/receipt-registry/README.md](contracts/receipt-registry/README.md).

```bash
rustup target add wasm32v1-none
cd contracts/receipt-registry
cargo test                     # 8 tests, no network
stellar contract build         # rewrites target/wasm32v1-none/release/receipt_registry.wasm
```

The committed wasm is that build: 4599 bytes, sha256 starting `c24ec6442423903544fc`.

## What is in here

- **Paid API** (`src/server.js`). Answers two endpoints only after a facilitator settles a USDC payment over x402, and logs the 402 with its payment requirements. One endpoint summarizes text extractively; the other returns the XLM/USDC price from the Stellar DEX order book.
- **Indexer** (`src/indexer.js`). Reads each transaction back from Horizon and checks the USDC credit inside it (right payee, right amount), and finds the same payment in the registry contract. Anything that does not match is marked and never counted. The contract alone would prove nothing, because we write it with our own key: it is our own word in a different font. Horizon is the outside party. Reading the payment on Horizon and then finding it again in the contract gives two independent witnesses, and the dashboard shows both for every row.
- **Dashboard** (`src/dashboard/`). Revenue per endpoint and per paying agent, the contract's own count and totals, and the receipt index for each payment, refreshed every two seconds.
- **Registry write** (`src/registry.js`). Submits the receipt to the contract over Soroban RPC after a settle.
- **Registry read** (`src/registry-read.js`). Simulates `count`, `total_for_endpoint` and `get` against the contract over Soroban RPC, with no keys and no transaction, so the dashboard can show what the chain says.
- **Receipt registry** (`contracts/receipt-registry/`). The Soroban contract, in Rust, with eight tests.
- **Contract deploy** (`scripts/deploy-registry.mjs`). Uploads, creates and inits your own contract instance, then wires it into `.env`. It uses `contracts/receipt-registry/receipt_registry.wasm`, which is committed so the command works with Node alone.
- **Gate check** (`scripts/gate-check.sh`, `demo.sh`). The four checks above, in one command.
- **Agent escrow** (`contracts/agent-escrow/`). A second contract in the same repository, for the other direction: one agent hires another, the money waits in the contract, and it is released on acceptance or refunded after the deadline. Nine tests, its own wasm and three commands; the page is [docs/ESCROW.md](docs/ESCROW.md) and the transactions are in [docs/ESCROW-PROOF.md](docs/ESCROW-PROOF.md).

## Next

1. Make a disagreement between the contract and the server's log fail the gate check, rather than only being visible on the dashboard.
2. Run the Docker path on a machine that has Docker, or drop it.

## License

MIT.
