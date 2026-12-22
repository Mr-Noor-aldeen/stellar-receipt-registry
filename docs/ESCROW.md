# Agent escrow on Stellar

This is the second piece in this repository. The first is a seller charging agents for API calls with receipts on chain; this one is two agents paying each other for work, with the money held in a contract until the work is accepted. Same subject, agents moving money to each other on Stellar, different direction.

**What it does.** One software agent hires another and pays it, without either one trusting the other. The buyer posts a task and the money leaves its account in the same transaction, held by a Soroban contract. The worker claims the task, does the work and submits a hash of what it delivered. The buyer checks that hash against the copy it already holds and, only if it matches, releases payment. If nobody accepts before the deadline, the buyer takes the money back.

**Who it is for.** Anyone wiring two agents together where one has to pay the other: an agent that needs a job done, an agent that sells the job, or a framework that wants a settlement step it does not have to invent. Today that usually means one agent holding another's API key and hoping, or a human approving every transfer. This puts the money in a contract with four rules instead.

**Why Stellar.** The money is a Stellar Asset Contract token, so settlement is a ledger entry with a transaction hash both sides can read, and the whole flow costs a fraction of a cent per step. The demo settles in testnet XLM because it needs no issuer; `init` takes any Stellar Asset Contract address, so a USDC instance is a deployment choice rather than a code change.

## Check it in a browser (nothing to install)

Everything below is on Stellar testnet, published from this project's own runs.

Contract: [`CDD7C4DAYJ5TIQ6KDHS2YCDYU5YOINGU644UKHEMQQUXNJTGCH7Y3YIH`](https://stellar.expert/explorer/testnet/contract/CDD7C4DAYJ5TIQ6KDHS2YCDYU5YOINGU644UKHEMQQUXNJTGCH7Y3YIH)

| Transaction | What it proves |
| --- | --- |
| [`d2b2a108…d965`](https://stellar.expert/explorer/testnet/tx/d2b2a1086df70bccb7f1fdfcc2f75e7a1fc06dbf7d968a04c9884b5f9d60d965) | the escrow contract was deployed |
| [`51e61825…36e4`](https://stellar.expert/explorer/testnet/tx/51e618259f6d177278635ffb5ebfdcc9fa7205a91d49d1768969e71e8d7436e4) | `init` pointed it at the token it settles in |
| [`4ebbbe79…55a9`](https://stellar.expert/explorer/testnet/tx/4ebbbe79756bb5c5464ca3adbadd7205dfc9cfdd5fc4b289cf60d6026c9855a9) | the buyer posts a task and 5 XLM moves into the contract in the same transaction |
| [`24bf69e0…078f`](https://stellar.expert/explorer/testnet/tx/24bf69e0f2cf3eb51ba56f379f28413268fe83c5c721b32983fe88503e80078f) | the worker claims it; no money moves |
| [`444a6e18…62d7`](https://stellar.expert/explorer/testnet/tx/444a6e180676487bbe641e9e96218c70a56a1c44efe42782846ec0531b5662d7) | the worker submits the sha256 of what it delivered; no money moves |
| [`546419fc…bbeb`](https://stellar.expert/explorer/testnet/tx/546419fc8ed84fb0951f8bc429db55bcdbb8ae497afff43c84d472916da8bbeb) | the buyer accepts and the contract pays the worker 5 XLM; escrow returns to zero |
| [`b2c4db17…694a`](https://stellar.expert/explorer/testnet/tx/b2c4db17e6d2abbb6de58bc846b15a586182eff0ea33683db664c5464b32694a) | a second task, 5 XLM, 20 second deadline |
| [`8ed2ee3c…d274`](https://stellar.expert/explorer/testnet/tx/8ed2ee3c6a853a7b1c207068419eb3b7ccb2989f8e4f8f646bfda347ab48d274) | the worker submits the wrong work; the buyer's check fails and it does not accept |
| [`25958fda…c892`](https://stellar.expert/explorer/testnet/tx/25958fda34643cdf117336bdfcb5a0e6db2aed40ee236c88bccae953ea1fc892) | the deadline passes, the buyer refunds itself, the money comes back |

After all of it the contract holds zero and `count` returns 2. The two-sided outcome is the point: the worker was paid for the work that matched, and the buyer got its money back for the work that did not.

Details of every hash are in [ESCROW-PROOF.md](ESCROW-PROOF.md), including how to check them without trusting this page.

## Run it yourself

Requirements: the Stellar CLI (v30 or newer) and bash. Rust is needed only if you want to rebuild the contract; the compiled wasm is committed, so deploying works without it. You also need internet access to Friendbot, which funds the throwaway accounts, and to Soroban RPC.

```bash
bash scripts/escrow-setup.sh    # three throwaway testnet identities, funded from Friendbot
bash scripts/escrow-deploy.sh    # your own escrow contract, wired into .env
bash scripts/escrow-demo.sh      # the run above, on your contract, with your keys
```

`escrow-setup.sh` creates the buyer, the worker and a platform key that only pays fees. `escrow-deploy.sh` uploads the wasm, creates a contract instance, calls `init` with testnet XLM's Stellar Asset Contract, and writes both ids to `.env`. `escrow-demo.sh` runs the eight steps and prints a hash for each, plus the balances before and after.

No secrets are committed. `.env` is gitignored and holds only throwaway testnet keys.

## What is in here

- **Contract** (`contracts/agent-escrow/`). The Soroban contract in Rust, with nine tests and a committed wasm. Its function table is in [../contracts/agent-escrow/README.md](../contracts/agent-escrow/README.md).
- **Escrow setup** (`scripts/escrow-setup.sh`). Throwaway identities, funded from Friendbot.
- **Escrow deploy** (`scripts/escrow-deploy.sh`). Your own contract instance, `init` pointed at the token, ids written to `.env`.
- **Escrow demo** (`scripts/escrow-demo.sh`). The two-agent run above, one command, hashes printed as they land.
- **Proof** (`docs/PROOF.md`). Every transaction, what it proves, and the curl command that checks it without trusting this repository.

## What it does not do

Stated plainly, because a limitation a judge finds is worse than one the page admits:

- **There is no arbiter.** If a worker delivers and the buyer simply never accepts, the worker has a hash on the chain and nothing else; the money returns to the buyer at the deadline. Escrow protects the buyer's money, not the worker's time. A dispute path, a third-party arbiter or a staked worker bond is the obvious next contract, and none of it is here.
- **The buyer's outflow is more than the escrowed amount.** Each transaction costs a network fee of roughly 0.03 XLM on testnet, paid by whoever submits it. In the run above the buyer paid 5.1243713 XLM for a 5 XLM task and the worker received 4.9955496 XLM net of the fees it paid to submit. The contract moves exactly the escrowed amount; the difference is the network.
- **The deadline is the only timeout.** A task whose deadline has passed can be refunded by the owner, and a task that is not yet due cannot. There is no extension, no partial release and no way to reopen a settled task.
- **It is testnet, unaudited and settles XLM in the demo.** No third party has reviewed this contract. Do not put real value in it as it stands.
- **One worker per task.** A task can be claimed once. There is no bidding, no assignment by the owner, and no way to hand a claimed task to someone else.

## Build and test

```bash
cd contracts/agent-escrow
cargo test                    # 9 tests, no network
stellar contract build        # rewrites agent_escrow.wasm
```

The tests cover the happy path and every refusal: claiming a claimed task, submitting someone else's task, accepting work that was never submitted, refunding before the deadline, refunding a paid task, and posting a task with no money in it.

The committed wasm is that build: 4809 bytes, sha256 `841dd6f7fc49607e9a08bfd47e0a5b7d4588d7dab754762a05ba98235dd3d8d8`.

Written on 22 December 2026, inside the Stellar Hacks: Full Orbit submission window. MIT licensed.
