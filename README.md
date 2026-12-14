# Stellar receipt registry

Software agents can pay for API calls over x402, but the seller has no way to show what was actually earned. This project gives the seller two things: a paywall that settles USDC on Stellar testnet without accounts, cards or invoices, and a record of each payment that anyone can read back from the chain instead of trusting the seller's database.

## What is here

- **Paid API** (`src/server.js`). Answers two endpoints only after a facilitator settles a USDC payment over x402.
- **Indexer** (`src/indexer.js`). Reads each transaction back from Horizon and checks the USDC transfer inside it: right payee, right amount. Anything that does not match is marked and never counted.
- **Dashboard** (`src/dashboard/`). Revenue per endpoint and per paying agent, refreshed every two seconds.
- **Receipt registry** (`contracts/receipt-registry/`). A Soroban contract. The seller writes one receipt per settled payment into it, and the totals can be read back from the contract by anyone.

The idea in one line: a receipt, not a dashboard that repeats what a server claims.

## What runs today, and what does not

Runs today, verified on testnet:

- The paid endpoints settle real USDC payments through two different facilitators, and the indexer confirms each one against Horizon.
- The receipt registry is deployed and initialised. With `REGISTRY_CONTRACT_ID` set, the server writes a receipt to it itself, right after a settle, and the contract holds four receipts for four real payments. Reading the contract back returns the same totals the payments add up to.
- `cargo test` in `contracts/receipt-registry` runs 8 tests over the contract logic.

Not wired yet, stated plainly:

- The server still writes settles to its own `data/payments.jsonl` as well. The registry write happens alongside that, fire and forget, and it is off unless `REGISTRY_CONTRACT_ID` and `SELLER_SECRET` are set.
- The indexer reads Horizon, not the contract. The dashboard shows the indexer's numbers, not the contract's totals.
- The two paid endpoints return demo data. The payments are real; the answers are not useful yet.
- No hosted deployment. Everything runs on localhost, on testnet only, with throwaway keys.

## The contract

Deployed on testnet at `CAAARPBNBCU2QLPZOUZR3U4FREW4MRYKXQOHGRAF6TTH7XKVHXIO5ZTA`.

A receipt stores the endpoint, the payer, the amount in atomic units, and the transaction hash of the payment it came from. The same transaction hash cannot be recorded twice, so a payment cannot be counted twice. Only the seller address stored by `init` may record. The full function and error list is in [contracts/receipt-registry/README.md](contracts/receipt-registry/README.md).

## Run it on a fresh clone (the path that was tested)

Requirements: Node 20 or newer. No Docker, no database, no signup.

```bash
npm ci
npm run setup     # free testnet accounts and USDC, writes .env
npm run demo      # in one shell: the paid API and the indexer
```

Then open <http://localhost:4021/> and, in a second shell, run the checks or just pay by hand:

```bash
./demo.sh                                  # the four checks below
npm run pay                                # or: buyer pays for /api/summarize
npm run pay -- /api/price-feed --with BUYER2
```

`./demo.sh` runs `scripts/gate-check.sh`, which fires two payments from two different payer keys and checks four things:

1. the paid endpoint answers with a real 402 that carries payment requirements (price, asset, payee);
2. the settle response carries a transaction hash;
3. that hash shows up in the dashboard data within 30 seconds, with the elapsed time printed;
4. the hash resolves on Horizon to a successful transaction that credits the right amount of USDC to the seller.

It prints PASS or FAIL per check and exits non-zero if any fails. Two different payer keys pay, so the rows cannot come from one reused fixture. This was run on a fresh clone with no `.env` and no `node_modules`, and all four checks passed.

To have each settle written into the receipt registry as well, put the contract id in `.env`:

```bash
REGISTRY_CONTRACT_ID=CAAARPBNBCU2QLPZOUZR3U4FREW4MRYKXQOHGRAF6TTH7XKVHXIO5ZTA
```

Every key `npm run setup` creates is a throwaway testnet key, `.env` is gitignored, and nothing here touches mainnet or real money.

## Docker (provided, not yet run)

`Dockerfile` and `docker-compose.yml` bring the same app up in one container, creating its own throwaway keys on first start:

```bash
docker compose up -d
./demo.sh
```

They have not been run. The machine this was built on has no Docker, so the container path is checked only statically: the compose file parses, the `node:22-bookworm-slim` tag exists, every path and script they reference is in this repository, and the start command creates a `.env` when the clone has none. Until someone runs it, treat the local path above as the tested one.

## Run the contract

Requirements: Rust and the Stellar CLI, only for this half. The app above does not need them.

```bash
rustup target add wasm32v1-none
cd contracts/receipt-registry
cargo test                     # 8 tests, no network
stellar contract build
```

To record a receipt by hand, with `--source` set to the seller address stored by `init`:

```bash
stellar contract invoke --id CAAARPBNBCU2QLPZOUZR3U4FREW4MRYKXQOHGRAF6TTH7XKVHXIO5ZTA \
  --source <SELLER_KEY_ALIAS> --network testnet -- record \
  --endpoint summarize --payer <PAYER_ADDRESS> --amount 10000 --tx_hash <64_HEX_CHARS>
```

Amounts are atomic, so 0.001 USDC is `10000` at seven decimals. Endpoint names are Soroban symbols, which allow letters, digits and underscores, so `/api/price-feed` is recorded as `price_feed`.

## Testnet evidence

Two payments made by this project's own `npm run pay`, and the receipt written for each one:

| What | Transaction |
| --- | --- |
| Payment, `/api/summarize`, 0.001 USDC | [`74445ce6...ffea`](https://stellar.expert/explorer/testnet/tx/74445ce6ec5362ac3bdc70509d7d3aaa6bc90c4cd8fe498f4aab99abaa2bffea) |
| Receipt for it | [`611636a5...8e47`](https://stellar.expert/explorer/testnet/tx/611636a52e36cb7eaf97469a5c9574d30fe4b9acd916438c1b862679e3848e47) |
| Payment, `/api/price-feed`, 0.0005 USDC | [`1807f4a5...0bab`](https://stellar.expert/explorer/testnet/tx/1807f4a56ad94cbe21dbe3561a31f1abe189a5eb70dc55e71662cde6cf8e0bab) |
| Receipt for it | [`952593ae...29e8`](https://stellar.expert/explorer/testnet/tx/952593ae1043ac469c8d24362ff75b964301188489a7f36a9b1f9171302e29e8) |
| Payment, `/api/summarize`, 0.001 USDC, receipt written by the server itself | [`d18db8c6...09d9`](https://stellar.expert/explorer/testnet/tx/d18db8c6be88870846f2a60a7b6177bab2cb0861d0bf7b5676cd4d399d0609d9) |
| Payment, `/api/price-feed`, 0.0005 USDC, receipt written by the server itself | [`052d95e1...dcd1`](https://stellar.expert/explorer/testnet/tx/052d95e19a127d4cd0a96ee350889ad5732bf2a57b765ae9ec935c1bd780dcd1) |
| Receipt for it, index 3 | [`0b639403...e671`](https://stellar.expert/explorer/testnet/tx/0b639403674d20fca51cebe5213872866e8d0cbedc39c7d3062269efc2b6e671) |
| Registry deployed | [`5339c80d...452a`](https://stellar.expert/explorer/testnet/tx/5339c80d635ffaeccb369e2652e13279de1c923a05a7e59d635199abe2d5452a) |
| Registry `init` | [`6fec594a...5bd7`](https://stellar.expert/explorer/testnet/tx/6fec594a271e512ba7c5154effcd0b2a8d3c12f89efa912328791147fdc85bd7) |

The first two receipts were written by hand with the command in the contract README, before the server could do it. The last two were written by the server itself, from the settle it had just recorded. Reading the contract back returns `count` 4, `total_for_endpoint(summarize)` 20000, `total_for_endpoint(price_feed)` 10000, and `total_for_payer` 10000 for the second payer. Details and how to re-check each hash: [docs/PROOF.md](docs/PROOF.md).

## Next

1. Have the server write the receipt itself, right after a settle, instead of leaving it to a manual command.
2. Have the indexer read the registry, so the dashboard's totals come from the chain and not from Horizon alone.
3. Give the endpoints real answers instead of demo data.

## License

MIT.
