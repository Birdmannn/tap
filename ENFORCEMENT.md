# Enforced reserve → earned credit → Fiber

This is the first **testnet-only** implementation of the agreed boundary. Tap operates the Fiber spending wallet and holds released salary. Future salary stays under an immutable CKB script; possession of either the user's JoyID key or the operator's Fiber key does not bypass that script. The implementation is new and has not received independent review. It is not a mainnet release.

The existing browser records and legacy owner-controlled treasuries are unchanged. Browser preview addresses cannot receive funds. Enforced treasuries use a new address/script family; no old record or old deposit address is silently migrated or relabelled as enforced.

Enforced addresses are exposed only after finding a six-confirmation canonical ancestor for their immutable identity. Recent continuations can reuse that confirmed ancestry, so ordinary updates do not make a treasury disappear while each new state ages.

## Consensus boundary

`contracts/reserve` compiles one RISC-V binary. The same immutable `data1` binary has two argument formats:

* A treasury **type script** has 64-byte args: owner lock hash followed by a unique ID derived, like TYPE_ID, from the final first input and output index. Creation requires an owner-authorized input, exactly one state output, canonical initial data, and the canonical reserve lock.
* The **reserve lock** has the 32-byte hash of that treasury type as args. Spending any reserve cell requires continuing the exact policy type. The type script then validates the complete financial transition. No per-user binary deployment is needed.

The state cell's occupied capacity is a fixed, separately disclosed storage floor. Above it, three different amounts are tracked:

1. `balance`: future allowance reserve, not available for Fiber spending.
2. `credit`: earned but still on-chain allowance. Accrual moves value from balance to credit without moving CKB out of the reserve lock.
3. `released`: the cumulative allowance actually delivered to the fixed beneficiary lock. Claiming credit decreases the reserve's capacity and must increase that beneficiary's **net** capacity by at least the claimed amount.

Cell capacities/individual allowances use 64-bit shannons; the lifetime released counter uses 128 bits so repeatedly deposited/released funds cannot exhaust a 64-bit cumulative counter and trap an otherwise valid later allowance. The canonical state is 312 bytes.

Policy, owner, beneficiary, name, storage floor and treasury identity cannot be replaced. State deletion, changing the lock, burning the identity, fee leakage from the reserve, redirected claims, and reusing an existing beneficiary input as a new payout are rejected. One treasury type group per transaction prevents multiple policies from counting one payout twice. Other assets and data-bearing deposits are not supported. **Send plain testnet CKB only.**

Enforced v1 accepts **Never destroy only**. Finite destruction, edits, raises, loans, upgrades, refunds and administrative escape paths are deliberately unavailable. The application rejects finite plans before signing; the contract rejects them at creation too. This avoids silently promising a finite retirement that the contract cannot perform. The storage floor remains committed permanently.

## Time, funding and savings

State spends use an absolute timestamp `since`, with timestamp flags checked by the script. Full-node consensus constrains that declared time using CKB's median-time rules. The worker derives a conservative time from the latest 37 headers; it does not use browser time to authorize allowance release.

Deposits arrive as separate reserve-lock cells and are incorporated one at a time. The script reads the deposit's actual inclusion header, supplied as a header dependency. Milliseconds are rounded up to seconds, preventing an earlier first-deposit time through truncation or a fabricated timestamp. The funding minimum is recognized when incorporation brings the accounted reserve to the threshold; activation is conservative if the operator was offline. Pending historical payments must be accrued before incorporating later top-ups, so new money cannot retroactively increase old payments. Anybody can construct a valid transition; the operator does not have exclusive unlocking authority.

The v4 policy is retained: initial minimum, scheduled/cap start, payment per interval, fixed/dynamic/capped savings, linear/steep curves, minimum payment, first-deposit wait, and tiny fallback. Arithmetic uses integer shannons; the steep formula uses 256-bit intermediate arithmetic. Empty periods create no debt payable from future deposits. Default fallback remains the approved 30 days, then 0.000001% per minute, with the one-shannon rounding floor.

The payment and interval fixed at creation define the earning rule. Changing the worker's delivery/batch frequency does not change that rule or replay already accrued intervals. Up to 4,096 intervals can be accrued in one transaction; longer outages catch up through additional transactions.

CKB output capacity is a real delivery constraint. Tiny allowances accumulate as credit until they can form the beneficiary's minimum CKB output; they are not fabricated Fiber receipts. Thus earning precision can be per second while actual on-chain releases are batched. There is no claim of a Fiber payment every second, no prefunding of a channel from future salary, and no current operator advance against unclaimed credit. Supporting an operator liquidity advance would be a separate, explicitly reviewed mechanism.

## Operator/Fiber boundary

`runtime/worker.ts` processes only operator-registered treasury hashes/addresses. This prevents arbitrary third parties from enrolling the operator in unlimited fee-paying work merely by naming its funding wallet. The operator pays CKB maintenance fees from a **separate fee wallet**, not the Fiber funding wallet or the reserve. Signed chain jobs are saved before broadcast, and a unique active-job constraint prevents parallel workers from preparing multiple spends of the same treasury state. Unknown outcomes retain the original signed transaction; `rebroadcast` reuses identical bytes.

Only releases with six canonical-chain confirmations can be credited to a user's SQLite ledger. The release verifier checks the deployed binary, state type, previous state, fixed Fiber beneficiary, released counter increase, and actual net payment to the node funding wallet. Receipts are idempotent and scoped to both treasury and owner. These are probabilistic confirmations, not absolute finality; deep reorg recovery requires operator intervention.

The Fiber node uses its normal funding/commitment scripts, channels and close paths. The custom reserve never enters those channels. After a valid release, money is already earned and the node can fund channels or pay invoices from it. Cooperative/force closes therefore affect released/operator funds, not tomorrow's salary. The operator remains responsible for routing liquidity, channel reserves, backup, watchtower operation and the custody of released funds. Operator-provided liquidity/collateral and channel fees must not be confused with customer ledger balances.

`runtime/ledger.ts` uses SQLite WAL, FULL durability, transactions and atomic reservations. It reserves amount plus maximum routing fee before calling Fiber, then charges actual verified fees on success. A payment hash is persisted before `send_payment`. After an ambiguous response or restart, recovery calls `get_payment` for that same hash; it does not create another payment. Unknown/submitting outcomes block additional sends for the account until reconciled. Only a verified zero-fee terminal failure frees its reservation. There are no blind retries of invoices, and fee overruns/conflicting outcomes remain unresolved rather than being counted as success.

`runtime/auth.ts` and `service.ts` require a fresh, nonce-bound, five-minute payment intent signed by the owner. Both the cryptographic signature and JoyID's key/address registry binding are checked. Intent fields bind origin, network, owner, treasury, invoice payment hash, amount and maximum fee. Client-provided signature JSON cannot replace the server's challenge. This first verifier supports P-256 native JoyID credentials with user verification, not RSA/session-key authentication. Registry outages fail closed.

These modules are currently a **private operator CLI/service library**. They do not expose an address-only authenticated HTTP API. Browser send/receive actions, live USD pricing, receipt/balance API wiring and per-user attribution of new incoming Fiber invoices remain unconnected; those controls stay unavailable. The app's connected wallet metadata alone is not server authentication.

## Build and deploy

Requirements: Node 24 recommended, Rust 1.95.0 with the RISC-V target, and clang. Cargo dependencies/toolchain are pinned. CKB-VM does not support atomic instructions, so the target explicitly disables A/Zaamo/Zalrsc and uses ckb-std's single-threaded shims.

```sh
npm run contracts:test
npm run runtime:check
npm test
```

The build writes `contracts/artifacts/tap-reserve` and `build.json`. That manifest contains a hash of the actual binary and explicitly says `deployed: false`. It is not a funding/deployment receipt.

An isolated **unfunded** local Fiber 0.10.1 testnet node has been prepared for this workspace. The macOS arm64 helper pins the official release archive's SHA-256 checksum. Other platforms can configure their own official node.

```sh
npm run fiber:prepare
npm run fiber:start
npm run fiber:status
npm run contracts:deploy -- estimate
```

`fiber:status` records the public node funding address and separate fee address in `.tap-runtime/public-node.json`. The node/password files live under `.fiber/tap-testnet`; the fee key lives under `.tap-runtime/fee.key`. These directories are ignored by Git and private files are created with owner-only permissions. Back them up before funding. The local password file is a development convenience, not a production secret manager. RPC binds to loopback; production needs its own deployment, credentials and backups.

Fund the **fee wallet** with enough testnet CKB for the single code-cell deployment plus fees/change (the estimate gives the exact storage capacity). Fund the **node wallet** separately with testnet liquidity and establish channels with an appropriate peer. The fee wallet is not a salary reserve. No node key, wallet key or RPC token belongs in `VITE_` variables.

Deployment has explicit review, signing and confirmation stages:

```sh
npm run contracts:deploy -- prepare
# Review .tap-runtime/deployment-review.json before signing.
npm run contracts:deploy -- broadcast
npm run contracts:deploy -- check
```

The signed transaction is saved before submission; repeating broadcast uses that same signed transaction. `check` waits for six canonical confirmations and verifies the live code cell before writing `contracts/deployment.testnet.json`.

Copy `.env.runtime.example` to `.env.runtime.local`, set the verified deployment manifest, node URL/token if needed, and exact Tap origin. The generated fee key file is the default; production should supply its own separate fee signer/key management. Then configure the four public `VITE_TAP_*` deployment/funding-address fields in `.env.example`, choose `VITE_TREASURY_STORAGE=chain`, and restart Vite. An incomplete configuration or wrong deployment blocks enforced creation. Browser plans are retained and are never automatically funded/migrated.

Create a new never-destroy treasury through JoyID. Review explicitly discloses the irreversible reserve and Tap's custody of released funds. Share only the **confirmed new enforced address**. Then register that address/hash with the operator:

```sh
node --env-file-if-exists=.env.runtime.local --import tsx runtime/cli.ts register ckt1...
npm run runtime:doctor
npm run runtime:watch
```

The CLI also supports `once`, `quote <owner-address> <treasury-type-hash> <invoice> <max-fee-shannons>`, `pay <nonce> <owner-signature-json-file>`, `import-release <confirmed-release-tx-hash>`, and `rebroadcast <saved-chain-job-hash>`. `quote` requests consent; `pay` verifies the owner's signature before reserving funds. It is not an operator permission to invent customer payments. Permissionless externally constructed releases can be imported through the same confirmed-receipt verifier. Ambiguous/replaced chain jobs and deep reorgs need explicit reconciliation; pending records must not be deleted to make errors disappear.

## Verification performed and remaining work

The implementation has unit/integration tests for canonical Rust/TypeScript encoding, earning/claim separation, dust, savings, late deposits, forbidden finite plans, transaction construction, fee isolation, cryptographic payment intents, owner binding, challenge substitution, duplicate receipts, concurrency, routing fees, uncertain outcomes and restart recovery. CKB-VM tests execute the **compiled binary**, including valid creation/deposit/release paths and rejection of early/extra claims, plan/recipient/lock changes, identity burning, beneficiary-input reuse and capacity leakage. The VM harness exercises scripts; it does not replace a full-node consensus/maturity/reorg test.

Real Fiber 0.10.1 RPC checks in this session verified node identity/genesis against CKB testnet, `new_invoice`, and `parse_invoice`, including amount units and expiry encoding. The node reports zero channels. **No contract deployment, funded channel, real passkey signature, on-chain reserve transition or routed payment has been performed by the agent.** The prepared wallets are unfunded. A complete live testnet round trip and independent contract/integration review are still required before considering mainnet use.

References used to verify the design/interfaces:

* [CKB transaction/TYPE_ID model](https://github.com/nervosnetwork/rfcs/blob/master/rfcs/0022-transaction-structure/0022-transaction-structure.md)
* [CKB since rules](https://github.com/nervosnetwork/rfcs/blob/master/rfcs/0017-tx-valid-since/0017-tx-valid-since.md)
* [Fiber RPC overview and authorization](https://www.fiber.world/docs/api-reference)
* [Official Fiber 0.10.1 release](https://github.com/nervosnetwork/fiber/releases/tag/v0.10.1)
* [Pinned Fiber payment API source](https://github.com/nervosnetwork/fiber/blob/v0.8.1/crates/fiber-json-types/src/payment.rs), [invoice API source](https://github.com/nervosnetwork/fiber/blob/v0.8.1/crates/fiber-json-types/src/invoice.rs) (subsequently checked against the live 0.10.1 node)
* Local CCC/JoyID signature and credential-verifier implementations, with explicit challenge-field sanitization and registry ownership checking.
