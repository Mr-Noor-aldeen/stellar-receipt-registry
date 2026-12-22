# agent-escrow (Soroban)

An escrow for work one agent does for another. The buyer's money leaves its account when the task is posted, sits in this contract, and leaves again only on acceptance or on a refund after the deadline. Neither side has to trust the other's bookkeeping: every step is a transaction the other side can read.

## Functions

| Function | Who signs | What it does |
| --- | --- | --- |
| `init(token)` | anyone, once | Stores the Stellar Asset Contract address the escrow settles in. Refuses a second call. |
| `post(owner, amount, deadline) -> u64` | the buyer | Moves `amount` from the buyer into the contract and creates a task. Refuses a non-positive amount. |
| `claim(worker, id)` | the worker | Takes an open task. Refuses a task that is not open. |
| `submit(worker, id, result_hash)` | the claimed worker | Records a 32-byte hash of the deliverable. Refuses anyone but the claimed worker, and any task not claimed. |
| `accept(owner, id)` | the buyer | Pays the worker the escrowed amount. Refuses unless something was submitted. |
| `refund(owner, id)` | the buyer | After the deadline, returns the money. Refuses before the deadline and on a task that is already paid or refunded. |
| `get(id) -> Task` | nobody | Reads one task back. |
| `count() -> u64` | nobody | Number of tasks posted. |
| `token() -> Address` | nobody | The token this contract settles in. |

`Task` carries `id`, `owner`, `worker` (empty until claimed), `amount`, `deadline`, `status` and `result_hash`. Status is a number so clients read it straight off the chain: 0 open, 1 claimed, 2 submitted, 3 paid, 4 refunded.

Amounts are in the token's atomic units, so 5 XLM is `50000000` at seven decimals.

Refusals are panics with a message (`"task is not open"`, `"deadline has not passed"`, and so on) rather than typed error codes. That is readable on testnet and it is not what a production contract should do: a version that expects to be called by software that handles failure should return typed errors so the caller can branch on them without parsing strings.

## Build and test

```bash
rustup target add wasm32v1-none
cargo test                     # 9 tests, no network
stellar contract build         # writes agent_escrow.wasm
```

The tests cover a task paid only on acceptance, a refund only after the deadline, and the refusals: a claimed task claimed twice, a stranger submitting someone else's task, accepting work that was never submitted, refunding a paid task, refunding early, and posting with no money in it.
