# Testnet proof

Every hash below resolves on Stellar testnet. Check any of them with:

```bash
curl -s https://horizon-testnet.stellar.org/transactions/<hash> | jq '{successful, ledger, created_at, source_account, fee_account}'
```

## The two payments and their receipts

| What | Transaction |
| --- | --- |
| Payment, `/api/summarize`, 0.001 USDC, payer `GCXYPD6B...WVI4` | `74445ce6ec5362ac3bdc70509d7d3aaa6bc90c4cd8fe498f4aab99abaa2bffea` |
| Receipt for that payment | `611636a52e36cb7eaf97469a5c9574d30fe4b9acd916438c1b862679e3848e47` |
| Payment, `/api/price-feed`, 0.0005 USDC, payer `GDTW3AZC...KKF` | `1807f4a56ad94cbe21dbe3561a31f1abe189a5eb70dc55e71662cde6cf8e0bab` |
| Receipt for that payment | `952593ae1043ac469c8d24362ff75b964301188489a7f36a9b1f9171302e29e8` |

Both payments were made by this project's own `npm run pay` against its own paid API. Each receipt stores the payment's transaction hash, so the number on the contract traces back to the payment that produced it.

## Second round, written by the server itself

After the server learned to write receipts, two more payments went through `npm run pay` with `REGISTRY_CONTRACT_ID` set. For these the server wrote the receipt itself, from the settle it had just recorded, with no manual step.

| What | Transaction |
| --- | --- |
| Payment, `/api/summarize`, 0.001 USDC | `d18db8c6be88870846f2a60a7b6177bab2cb0861d0bf7b5676cd4d399d0609d9` |
| Payment, `/api/price-feed`, 0.0005 USDC | `052d95e19a127d4cd0a96ee350889ad5732bf2a57b765ae9ec935c1bd780dcd1` |
| Receipt for the price-feed payment, index 3 | `0b639403674d20fca51cebe5213872866e8d0cbedc39c7d3062269efc2b6e671` |

The contract now holds four receipts: indices 0 and 1 from the first round, written by hand, and 2 and 3 from this round, written by the server. `get` on index 2 returns the `d18db8c6...` payment hash and index 3 returns `052d95e1...`.

## The contract

| Field | Value |
| --- | --- |
| Contract id | `CAAARPBNBCU2QLPZOUZR3U4FREW4MRYKXQOHGRAF6TTH7XKVHXIO5ZTA` |
| Deploy | `5339c80d635ffaeccb369e2652e13279de1c923a05a7e59d635199abe2d5452a` |
| `init`, seller `GCGEWQ3ETR2V7PVE6EBGCXL3FVDKOCNDVFJLVD5RHM5DCPFY3TQHEGXY` | `6fec594a271e512ba7c5154effcd0b2a8d3c12f89efa912328791147fdc85bd7` |

Reading the contract back after the two records:

```bash
stellar contract invoke --id CAAARPBNBCU2QLPZOUZR3U4FREW4MRYKXQOHGRAF6TTH7XKVHXIO5ZTA \
  --source <SELLER_KEY_ALIAS> --network testnet -- count
# 2
stellar contract invoke --id CAAARPBNBCU2QLPZOUZR3U4FREW4MRYKXQOHGRAF6TTH7XKVHXIO5ZTA \
  --source <SELLER_KEY_ALIAS> --network testnet -- total_for_endpoint --endpoint summarize
# "10000"
stellar contract invoke --id CAAARPBNBCU2QLPZOUZR3U4FREW4MRYKXQOHGRAF6TTH7XKVHXIO5ZTA \
  --source <SELLER_KEY_ALIAS> --network testnet -- total_for_endpoint --endpoint price_feed
# "5000"
```

## The contract's own tests

`cargo test` in `contracts/receipt-registry` runs 8 tests and needs no network:

1. a receipt is read back unchanged
2. totals are kept per endpoint and per payer
3. the same transaction hash cannot be counted twice
4. a zero or negative amount is rejected
5. a caller without the seller's authorization cannot record
6. `init` runs only once
7. reading before `init`, or past the end, fails
8. the hash index finds the receipt for a hash

## Earlier proof, before this repository

The x402 payment path was proven on Stellar testnet before this repository existed: USDC charges settled through two facilitators, and a first run settled three payments from two payer keys across two endpoints. That work predates this repository, it is not part of what is described above, and the hashes for it are not reproduced here. What this repository claims is exactly what the tables above show.

## What is not proven

- The endpoints behind the paywall return demo data. The payments are real; the answers are not useful yet.
- The server records settles to its own log and does not call the contract automatically, so the receipts above were written by hand with the command in the contract README.
- The indexer reads Horizon, not the contract, and the dashboard shows the indexer's numbers.
- No hosted deployment. Everything runs on localhost.
- No mainnet, by design.
