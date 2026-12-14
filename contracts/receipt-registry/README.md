# receipt-registry (Soroban)

The seller writes one receipt per settled payment to this contract, and anyone can read the totals back from the chain instead of trusting the seller's database. A receipt carries the endpoint, the payer, the amount and the transaction hash the payment settled in. The same transaction hash cannot be recorded twice, so a payment cannot be counted twice.

## Functions

| Function | Who signs | What it does |
| --- | --- | --- |
| `init(seller)` | anyone, once | Stores the seller address. Only that address may record afterwards. |
| `record(endpoint, payer, amount, tx_hash) -> u32` | the seller | Stores a receipt and returns its index, counting from zero. Rejects a non-positive amount and a transaction hash that is already recorded. |
| `get(index) -> Receipt` | nobody | Reads one receipt back. |
| `count() -> u32` | nobody | Number of receipts recorded. |
| `total_for_endpoint(endpoint) -> i128` | nobody | Sum of amounts for one endpoint. |
| `total_for_payer(payer) -> i128` | nobody | Sum of amounts from one payer. |
| `index_of(tx_hash) -> Option<u32>` | nobody | Index of the receipt recorded for that transaction hash. |
| `seller() -> Address` | nobody | The address allowed to record. |

Errors: `AlreadyInitialized` (1), `NotInitialized` (2), `AmountNotPositive` (3), `DuplicateTxHash` (4), `NoSuchReceipt` (5).

Amounts are in the asset's atomic units, so 0.001 USDC is `10000` at seven decimals. Endpoint names are Soroban symbols, which allow letters, digits and underscores, so the HTTP path `/api/price-feed` is recorded as `price_feed`.

## Build and test

```bash
rustup target add wasm32v1-none
cargo test                     # 8 tests, no network
stellar contract build         # writes target/wasm32v1-none/release/receipt_registry.wasm
```

The tests cover a receipt read back unchanged, per-endpoint and per-payer totals, a duplicate transaction hash rejected, a zero or negative amount rejected, a caller without the seller's authorization rejected, `init` running only once, reads before `init` and past the end failing, and the hash index.

## Deployed on testnet

Contract: `CAAARPBNBCU2QLPZOUZR3U4FREW4MRYKXQOHGRAF6TTH7XKVHXIO5ZTA`

- Deploy: https://stellar.expert/explorer/testnet/tx/5339c80d635ffaeccb369e2652e13279de1c923a05a7e59d635199abe2d5452a
- `init` with the seller address `GCGEWQ3ETR2V7PVE6EBGCXL3FVDKOCNDVFJLVD5RHM5DCPFY3TQHEGXY`: https://stellar.expert/explorer/testnet/tx/6fec594a271e512ba7c5154effcd0b2a8d3c12f89efa912328791147fdc85bd7

## Recording a receipt by hand

```bash
stellar contract invoke --id CAAARPBNBCU2QLPZOUZR3U4FREW4MRYKXQOHGRAF6TTH7XKVHXIO5ZTA \
  --source app-seller --network testnet -- record \
  --endpoint summarize --payer <PAYER_ADDRESS> --amount 10000 --tx_hash <64_HEX_CHARS>
```

`--source` has to be the seller address stored by `init`, otherwise the call fails the authorization check.
