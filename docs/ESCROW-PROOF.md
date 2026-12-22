# Testnet proof

Every hash below resolves on Stellar testnet. Check any of them without trusting this repository:

```bash
curl -s https://horizon-testnet.stellar.org/transactions/<hash> | jq '{successful, ledger, created_at, source_account, fee_charged}'
```

Contract: `CDD7C4DAYJ5TIQ6KDHS2YCDYU5YOINGU644UKHEMQQUXNJTGCH7Y3YIH`
Read it directly: https://stellar.expert/explorer/testnet/contract/CDD7C4DAYJ5TIQ6KDHS2YCDYU5YOINGU644UKHEMQQUXNJTGCH7Y3YIH

## Deploy and init

| What | Transaction |
| --- | --- |
| contract deployed from the committed wasm | `d2b2a1086df70bccb7f1fdfcc2f75e7a1fc06dbf7d968a04c9884b5f9d60d965` |
| `init(token)` pointed it at testnet XLM's Stellar Asset Contract | `51e618259f6d177278635ffb5ebfdcc9fa7205a91d49d1768969e71e8d7436e4` |

## Task 1, paid on acceptance

| What | Transaction |
| --- | --- |
| buyer posts task 1, 5 XLM into the contract | `4ebbbe79756bb5c5464ca3adbadd7205dfc9cfdd5fc4b289cf60d6026c9855a9` |
| worker claims task 1 | `24bf69e0f2cf3eb51ba56f379f28413268fe83c5c721b32983fe88503e80078f` |
| worker submits sha256 `4f6cbfc02c3073d5e540dbeff474c01d5dd1e23eee9d2a42632fcca014dff112` | `444a6e180676487bbe641e9e96218c70a56a1c44efe42782846ec0531b5662d7` |
| buyer accepts, contract pays the worker 5 XLM | `546419fc8ed84fb0951f8bc429db55bcdbb8ae497afff43c84d472916da8bbeb` |

## Task 2, refunded when nobody accepts

| What | Transaction |
| --- | --- |
| buyer posts task 2, 5 XLM, 20 second deadline | `b2c4db17e6d2abbb6de58bc846b15a586182eff0ea33683db664c5464b32694a` |
| worker submits the wrong work | `8ed2ee3c6a853a7b1c207068419eb3b7ccb2989f8e4f8f646bfda347ab48d274` |
| deadline passes, buyer refunds, money returns | `25958fda34643cdf117336bdfcb5a0e6db2aed40ee236c88bccae953ea1fc892` |

## Reading the contract back

`count` returns 2. `get(1)` returns status 3 (paid) with the result hash above. `get(2)` returns status 4 (refunded). The contract's XLM balance is zero, which is the claim that matters: no money is stranded in it.

```bash
stellar contract invoke --id CDD7C4DAYJ5TIQ6KDHS2YCDYU5YOINGU644UKHEMQQUXNJTGCH7Y3YIH \
  --source-account platform --network testnet -- count
```

## What these hashes do not prove

They prove the contract did what it says for these two tasks. They do not prove the contract is safe for real money: it has not been audited, there is no arbiter, and the demo settles testnet XLM. Read "What it does not do" in the escrow page before pointing anything real at it.
