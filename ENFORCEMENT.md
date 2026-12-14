# Enforced reserve → earned credit → Fiber

This is the first **testnet-only** implementation of the agreed boundary. Tap operates the Fiber spending wallet and holds released salary. Future salary stays under an immutable CKB script; possession of either the user's JoyID key or the operator's Fiber key does not bypass that script. The implementation is new and has not received independent review. It is not a mainnet release.

New creation exclusively uses the enforced contract and JoyID approval. Confirmed treasury details are read from CKB. Browser-only creation and its preview list are removed. Existing browser records are preserved locally but ignored by the wallet; they are never fundable. Legacy owner-controlled chain treasuries remain readable and clearly marked as unenforced. Enforced treasuries use a new address/script family; no old record or old deposit address is silently migrated or relabelled as enforced.

Enforced addresses are exposed only after finding a six-confirmation canonical ancestor for their immutable identity. Recent continuations can reuse that confirmed ancestry, so ordinary updates do not make a treasury disappear while each new state ages.

The shared TAPRES02 binary is now deployed on CKB testnet. The live code hash was verified after six canonical-chain confirmations; see [deployment details](contracts/DEPLOYMENT.md), [manifest](contracts/deployment.testnet.json), and [verification receipt](contracts/deployment.testnet.receipt.json). Local runtime/public deployment settings are configured. There is no browser-only creation mode or fallback to legacy creation. Missing deployment configuration blocks new creation. Signed transaction recovery still persists the exact pending bytes locally before broadcast to prevent duplicate creation after a lost response; clearing those records does not delete a confirmed on-chain treasury. No preview address has become a funding address.

## Consensus boundary

`contracts/reserve` compiles one RISC-V binary. The same immutable `data1` binary has two argument formats:

* A treasury **type script** has 64-byte args: owner lock hash followed by a unique ID derived, like TYPE_ID, from the final first input and output index. Creation requires an owner-authorized input, exactly one state output, canonical initial data, and the canonical reserve lock.
* The **reserve lock** has the 32-byte hash of that treasury type as args. Spending any reserve cell requires continuing the exact policy type. The type script then validates the complete financial transition. No per-user binary deployment is needed.

The state cell's occupied capacity is a fixed, separately disclosed storage floor. Above it, three different amounts are tracked:

1. `balance`: future allowance reserve, not available for Fiber spending.
2. `credit`: earned but still on-chain allowance. Accrual moves value from balance to credit without moving CKB out of the reserve lock.
3. `released`: the cumulative allowance actually delivered to the fixed beneficiary lock. Claiming credit decreases the reserve's capacity and must increase that beneficiary's **net** capacity by at least the claimed amount.

Cell capacities/individual allowances use 64-bit shannons; the lifetime released counter uses 128 bits so repeatedly deposited/released funds cannot exhaust a 64-bit cumulative counter and trap an otherwise valid later allowance. The current canonical state is **TAPRES02, 345 bytes**: the prior accounting layout plus 33 immutable recipient bytes (all zero for Tap wallet, otherwise a compressed node public key). This is a new binary/deployment; TAPRES01 cells are not silently reinterpreted or migrated. Browser records and earlier JSON plan versions remain readable.

Policy, owner, beneficiary, name, storage floor and treasury identity cannot be replaced. State deletion, changing the lock, burning the identity, fee leakage from the reserve, redirected claims, and reusing an existing beneficiary input as a new payout are rejected. One treasury type group per transaction prevents multiple policies from counting one payout twice. Other assets and data-bearing deposits are not supported. **Send plain testnet CKB only.**

Enforced reserves accept **Never destroy only**. Finite destruction, edits, raises, loans, upgrades, refunds and administrative escape paths are deliberately unavailable. The application rejects finite plans before signing; the contract rejects them at creation too. This avoids silently promising a finite retirement that the contract cannot perform. The storage floor remains committed permanently.

## Time, funding and savings

State spends use an absolute timestamp `since`, with timestamp flags checked by the script. Full-node consensus constrains that declared time using CKB's median-time rules. The worker derives a conservative time from the latest 37 headers; it does not use browser time to authorize allowance release.

Deposits arrive as separate reserve-lock cells and are incorporated one at a time. The script reads the deposit's actual inclusion header, supplied as a header dependency. Milliseconds are rounded up to seconds, preventing an earlier first-deposit time through truncation or a fabricated timestamp. The funding minimum is recognized when incorporation brings the accounted reserve to the threshold; activation is conservative if the operator was offline. Pending historical payments must be accrued before incorporating later top-ups, so new money cannot retroactively increase old payments. Anybody can construct a valid transition; the operator does not have exclusive unlocking authority.

The v4 policy is retained: initial minimum, scheduled/cap start, payment per interval, fixed/dynamic/capped savings, linear/steep curves, minimum payment, first-deposit wait, and tiny fallback. Arithmetic uses integer shannons; the steep formula uses 256-bit intermediate arithmetic. Empty periods create no debt payable from future deposits. Default fallback remains the approved 30 days, then 0.000001% per minute, with the one-shannon rounding floor.

The payment and interval fixed at creation define the earning rule. Changing the worker's delivery/batch frequency does not change that rule or replay already accrued intervals. Up to 4,096 intervals can be accrued in one transaction; longer outages catch up through additional transactions.

CKB reimbursement capacity and Fiber payment size are separate. The backend now verifies earned salary against a confirmed treasury ancestor and conservative chain time, then can advance those earnings from Tap's own Fiber liquidity before on-chain reimbursement. An earned 5 CKB payment no longer needs to wait until 61 CKB has accumulated. Unreleased future salary stays under the immutable reserve contract.

### Advance and reimbursement accounting

`runtime/earnings.ts` follows a current state back to a six-confirmation canonical ancestor, verifies immutable policy/lock/owner/beneficiary continuity, and applies the same integer allowance transitions locally using CKB median chain time. It does not count unconfirmed deposits or browser time. Normal funded plans can accrue off-chain between reimbursement batches. Below the funding minimum, only **confirmed on-chain fallback credit** is advanceable: a later top-up can stop fallback and switch clocks, so projecting that fallback speculatively would risk over-crediting.

The durable ledger tracks a cumulative earned entitlement (`released + earned credit`) separately from verified release receipts. Its spendable calculation is **max(verified entitlement, imported releases) minus payments/reservations**, not entitlement plus releases. A reimbursement therefore restores operator liquidity without granting a second salary credit. Receipt history must cover the confirmed state's released counter; missing externally constructed receipts freeze advances until imported and reconciled. Owner/recipient changes, downward earning histories, noncanonical anchors and stale verification stop new advances. Lower or missing canonical evidence freezes the account; deep-reorg losses already paid over Fiber remain operator risk and require reconciliation.

Atomic SQL reservations cover manual payments and automatic node deliveries together. `TAP_ADVANCE_LIMIT_CKB` defaults to 1,000 CKB aggregate outstanding operator exposure, including fee budgets; operators must size this to their capital and liability policy. Ready outbound CKB channels are checked before new outgoing payments. Directional liquidity, TLC limits, route availability and node operation still determine whether Fiber can settle. A limit or liquidity shortage keeps earned funds recorded instead of inventing a payment. The operator must pre-fund and maintain channels; on-chain reimbursement does not itself reopen, enlarge, or rebalance a channel.

The worker checks earnings independently of pending chain jobs. It uses chain transactions for funding incorporation, historical accrual before top-ups, batched reimbursement, and final settlement; a normal earning interval does not require its own CKB transaction. `watch` polls every second (network/RPC work can add latency). New manual payment reservations refresh the canonical earning proof on demand. Proofs older than 30 seconds cannot initiate a reserved send until refreshed. This removes the **reimbursement-batch wait**, not confirmation requirements for initial funding, blockchain time rules, or ordinary network/payment latency.

### Final remainder

At a 5 CKB rate with 4 CKB remaining, the next due interval earns **4 CKB**, not zero and not a new 5 CKB debt. The operator advances that complete amount. New automatic node payments charge the user's account only for the payment amount; Tap sponsors routing fees up to 0.1%, so no fee dust is left in the account. Legacy already-reserved jobs preserve their original fee accounting. Manual external invoice payments still require payment plus the user-selected maximum fee to fit the available balance; zero-fee/direct routes permit a full-balance payment.

To reclaim the final sub-minimum on-chain credit, the transition builder supports an explicit operator contribution. For a 4 CKB claim into a minimum 61 CKB beneficiary cell, the reserve supplies **4 CKB** and the separate operator wallet supplies **57 CKB plus network fees**. The reserve storage floor and future balance are preserved. The release verifier credits only the 4 CKB counter increase, not the 61 CKB output. Signed jobs record the operator contribution. This works with the already deployed TAPRES02 binary; no contract upgrade or additional deployment was needed.

Operator balance inspection (amounts returned are integer shannons):

```sh
node --env-file-if-exists=.env.runtime.local --import tsx runtime/cli.ts balance ckt1OWNER_ADDRESS 0xTREASURY_TYPE_HASH
npm run runtime:watch
```

## Operator/Fiber boundary

`runtime/worker.ts` processes only operator-registered treasury hashes/addresses. This prevents arbitrary third parties from enrolling the operator in unlimited fee-paying work merely by naming its funding wallet. The operator pays CKB maintenance fees from a **separate fee wallet**, not the Fiber funding wallet or the reserve. Signed chain jobs are saved before broadcast, and a unique active-job constraint prevents parallel workers from preparing multiple spends of the same treasury state. Unknown outcomes retain the original signed transaction; `rebroadcast` reuses identical bytes.

Only releases with six canonical-chain confirmations can be imported as reimbursement receipts. Earned entitlements use the independently verified advance mechanism above. The release verifier checks the deployed binary, state type, previous state, fixed Fiber beneficiary, released counter increase, and actual net payment to the node funding wallet. Receipts are idempotent and scoped to both treasury and owner. These are probabilistic confirmations, not absolute finality; deep reorg recovery requires operator intervention.

The Fiber node uses its normal funding/commitment scripts, channels and close paths. The custom reserve never enters those channels. After a valid release, money is already earned and the node can fund channels or pay invoices from it. Cooperative/force closes therefore affect released/operator funds, not tomorrow's salary. The operator remains responsible for routing liquidity, channel reserves, backup, watchtower operation and the custody of released funds. Operator-provided liquidity/collateral and channel fees must not be confused with customer ledger balances.

`runtime/ledger.ts` uses SQLite WAL, FULL durability, transactions and atomic reservations. It reserves amount plus maximum routing fee before calling Fiber, then charges actual verified fees on success. A payment hash is persisted before `send_payment`. After an ambiguous response or restart, recovery calls `get_payment` for that same hash; it does not create another payment. Unknown/submitting outcomes block additional sends for the account until reconciled. Only a verified zero-fee terminal failure frees its reservation. There are no blind retries of invoices, and fee overruns/conflicting outcomes remain unresolved rather than being counted as success.

`runtime/auth.ts` and `service.ts` require a fresh, nonce-bound, five-minute payment intent signed by the owner. Both the cryptographic signature and JoyID's key/address registry binding are checked. Intent fields bind origin, network, owner, treasury, invoice payment hash, amount and maximum fee. Client-provided signature JSON cannot replace the server's challenge. This first verifier supports P-256 native JoyID credentials with user verification, not RSA/session-key authentication. Registry outages fail closed.

The loopback API now also serves verified salary balances, invoice quotes and signed outgoing payment requests. The wallet Send action opens the shared header panel for enforced Tap-wallet treasuries, shows available **CKB** separately from the still-unconnected homepage USD valuation, and requests a fresh JoyID signature for the exact invoice and maximum fee. It persists that signed intent before submission and retries/checks the same intent after an uncertain reply. The server validates the existing nonce-bound signature and registry binding before reserving or dispatching; Origin checks alone do not authorize spending. Replaying an expired **already accepted** intent only reconciles the same payment; an expired unused intent cannot start a payment. The app's connected wallet metadata alone is not server authentication. No HTTP endpoint accepts client-supplied credit or entitlement amounts.

## Recipient options and two deposit routes

New setup has **Recipient options**. “I have a node” reveals the compressed secp256k1 public-key field. “I don't have a node” selects the Tap wallet; it does not provision a separate node. Review/configuration show the full key, and creation commits it into the immutable on-chain policy. Earlier browser plans without this field remain unchanged. Frontend validation checks an actual curve point; it does not prove ownership, availability, or liquidity. The CKB contract binds the destination bytes and validates their encoding; the operator/client also reject invalid curve points. A user must verify the destination before approving creation.

The CKB beneficiary remains Tap's funding wallet for **both** choices. CKB enforces the salary release; delivery to a personal Fiber node is an operator service after that release, not a CKB-enforced guarantee of Fiber delivery. Both earning verification and release verification read the committed recipient; the worker schedules automatic keysend for verified earned entitlements before reimbursement when liquidity permits. Such funds cannot also be spent through manual Tap invoice payments. Tap-wallet recipients keep released funds in their scoped spending account.

New automatic earned-salary deliveries send the **full available amount**, and Tap sponsors routing fees up to 0.1%. Setup/review disclose this. Existing reserved legacy deliveries retain their original fee treatment. A definitively failed zero-fee automatic job returns its reservation and can retry the same earned balance with a new recorded job ID after exponential backoff, capped at one minute. This also handles a failed final remainder with no future earning interval. Only verified terminal failure permits that retry. Unknown outcomes keep their reservations. FNN 0.10.1 creates its own keysend payment hash and rejects a supplied hash. Tap saves a job ID before the single send, includes it in custom record `0x7461`, and recovers a lost reply through bounded `list_payments` scans, then `get_payment`. If the payment cannot be found, it stays unresolved for manual reconciliation rather than being sent again.

For **direct on-chain deposits**, send plain testnet CKB to the confirmed enforced treasury address. It becomes a separate reserve-lock cell, which the existing worker incorporates. Browser preview addresses are never deposit addresses.

For **Fiber deposits**, `runtime/treasuryDeposits.ts` creates a regular, fixed-amount invoice for a registered confirmed treasury. The operator must currently have enough plain on-chain backing capacity to construct the deposit and pay its fee before issuing a new invoice. A random preimage/hash and request ID are stored before calling `new_invoice`; an ambiguous response is recovered with `get_invoice`, not a new invoice. Only the node's final **Paid** status authorizes settlement; Open, Received and Expired do not. A payment to Tap's public key without a treasury-specific invoice is not automatically attributed.

The operator supplies the invoice amount from its separate on-chain fee/backing wallet into the treasury's canonical reserve lock. Fiber channel balances cannot be directly spent as CKB cells, so this path requires **operator on-chain liquidity**; it is not an atomic swap or an automatic channel withdrawal. Between invoice settlement and confirmed on-chain funding the deposit is a custodial liability of Tap. New invoices check current liquidity, but production also needs admission limits and backing reservations across outstanding invoices; the receive API has one outstanding invoice per treasury, an exact-origin check and process-local request throttling; these are not owner authentication or a production admission system. The node needs inbound channel liquidity too. The same minimum CKB cell capacity applies, so tiny Fiber treasury deposits are rejected before invoicing rather than padded or credited as salary.

Signed funding bytes and their hash are saved before broadcast, one active deposit settlement at a time. Unknown outcomes keep those bytes. Funding status becomes `funded` after six canonical confirmations; the ordinary worker then incorporates that cell and recognizes funding/start conditions. **No spendable ledger credit is issued by the deposit handler.** Full-node funding, confirmation delays, reorg handling and live Fiber settlement still need the funded integration test. Intake records/preimages must be backed up alongside the payment database and node.

Operator commands (amounts below are integer shannons; 10,000,000,000 = 100 CKB):

```sh
node --env-file-if-exists=.env.runtime.local --import tsx runtime/cli.ts deposit-invoice deposit_request_0001 0xTREASURY_TYPE_HASH 10000000000
node --env-file-if-exists=.env.runtime.local --import tsx runtime/cli.ts deposit-status deposit_request_0001
npm run runtime:watch
# Only to re-submit the identical previously signed funding transaction:
node --env-file-if-exists=.env.runtime.local --import tsx runtime/cli.ts deposit-rebroadcast deposit_request_0001
```

These commands require the real verified deployment, registered treasury, operator backing wallet and usable Fiber node. The file icon beside the treasury address copy icon now opens a **Receive** panel inside the header. It displays the actual Tap deposit node public key, CKB amount/token controls, generated invoice/copy action and polled deposit status. A personal node saved for salary delivery is not the deposit destination. Browser preview/legacy treasuries cannot generate deposit invoices. CKB is the only token offered by this contract integration; no UDT/stablecoin invoice is fabricated.

Start the loopback receive API and configure its public URL:

```sh
# .env.local (public browser configuration, never FNN RPC credentials):
# VITE_TAP_API_URL=http://127.0.0.1:8229
# .env.runtime.local: TAP_ORIGIN must exactly match the browser origin.
npm run runtime:api
```

With no reserve deployment configured, the API serves real node information with `depositsEnabled: false`; invoice creation is unavailable. With a verified testnet deployment and backing signer configured, it provides `GET /v1/fiber`, `POST /v1/treasuries/:typeHash/deposit-invoices` (request ID, integer-shannon amount, asset `ckb`), and `GET /v1/deposit-invoices/:requestId`. Requests require the exact configured Origin. The browser retains a request ID in session storage before calling creation and can recover a known invoice on reopen; retry uses that same identity. The worker still needs `runtime:watch` to poll invoice settlement and fund the reserve. Confirmed cancelled/expired invoices can be replaced; expiry cancellation is checked against FNN before freeing the outstanding-invoice slot.

This is a local testnet API, bound to loopback, with signature-verified spending routes. It is not a remotely deployed production service. Hosting requires an appropriate HTTPS deployment and stronger admission/abuse controls. Outgoing routes are `GET /v1/treasuries/:typeHash/balance?owner=ckt1...`, `POST /v1/payments/quote` and `POST /v1/payments/pay`. The last route requires the exact signed nonce intent. Private node RPC and signing keys never enter browser configuration. No browser plan or displayed balance is presented as a live receipt.

## Build and deploy

Requirements: Node 24 recommended, Rust 1.95.0 with the RISC-V target, and clang. Cargo dependencies/toolchain are pinned. CKB-VM does not support atomic instructions, so the target explicitly disables A/Zaamo/Zalrsc and uses ckb-std's single-threaded shims.

```sh
npm run contracts:test
npm run runtime:check
npm test
```

The build writes `contracts/artifacts/tap-reserve` and `build.json`. That manifest contains a hash of the actual binary and explicitly says `deployed: false`. It is not a funding/deployment receipt.

An isolated local Fiber 0.10.1 testnet node is prepared for this workspace; it now has test CKB and a private channel to the separate recipient test node described below. The macOS arm64 helper pins the official release archive's SHA-256 checksum. Other platforms can configure their own official node.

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

Copy `.env.runtime.example` to `.env.runtime.local`, set the verified deployment manifest, node URL/token if needed, and exact Tap origin. The generated fee key file is the default; production should supply its own separate fee signer/key management. Then configure the four public `VITE_TAP_*` deployment/funding-address fields in `.env.example`, and restart Vite. An incomplete configuration or wrong deployment blocks enforced creation. Browser plans are retained and are never automatically funded/migrated.

Create a new never-destroy treasury through JoyID. Review explicitly discloses the irreversible reserve and Tap's custody of released funds. Share only the **confirmed new enforced address**. The browser now registers the confirmed treasury automatically and waits for a ready recipient channel before completing setup. Manual registration is still available for recovery:

```sh
node --env-file-if-exists=.env.runtime.local --import tsx runtime/cli.ts register ckt1...
npm run runtime:doctor
npm run runtime:watch
```

The CLI also supports `once`, `quote <owner-address> <treasury-type-hash> <invoice> <max-fee-shannons>`, `pay <nonce> <owner-signature-json-file>`, `import-release <confirmed-release-tx-hash>`, and `rebroadcast <saved-chain-job-hash>`. `quote` requests consent; `pay` verifies the owner's signature before reserving funds. It is not an operator permission to invent customer payments. Permissionless externally constructed releases can be imported through the same confirmed-receipt verifier. Ambiguous/replaced chain jobs and deep reorgs need explicit reconciliation; pending records must not be deleted to make errors disappear.

## Verification performed and remaining work

Advance tests cover 5 CKB then 4 CKB earning/delivery, partial withdrawals before reimbursement, reimbursement deduplication, concurrent capital limits, restart recovery, stale/reorg history, exact signed authorization, and sub-minimum claim construction. CKB-VM also verifies an operator-funded final 4 CKB claim while preserving the storage floor. These are controlled tests, not evidence of a funded live advance.

The implementation has unit/integration tests for canonical Rust/TypeScript encoding, earning/claim separation, dust, savings, late deposits, forbidden finite plans, transaction construction, fee isolation, cryptographic payment intents, owner binding, challenge substitution, duplicate receipts, concurrency, routing fees, uncertain outcomes and restart recovery. CKB-VM tests execute the **compiled binary**, including valid creation/deposit/release paths and rejection of early/extra claims, plan/recipient/lock changes, identity burning, beneficiary-input reuse and capacity leakage. The VM harness exercises scripts; it does not replace a full-node consensus/maturity/reorg test.

Real Fiber 0.10.1 RPC checks in this session verified node identity/genesis against CKB testnet, `new_invoice`, and `parse_invoice`, including amount units and expiry encoding. Later checks verified `list_payments` for keysend recovery, plus a supplied-preimage deposit invoice whose hash matched locally, `get_invoice` returning Open with the expected amount, and successful cancellation. That invoice was not paid. The shared reserve binary has been deployed and its live code verified. A separate recipient node was subsequently created, both node wallets received 10,000 faucet test CKB, and a private two-way channel was opened with 1,000 CKB contributed by each side (900 CKB per side available initially after channel reserves). Its funding transaction committed on CKB testnet. A real direct keysend of 1 CKB from Tap to the recipient succeeded with zero fee, and both channel balance changes were verified. This exposed a liquidity-parser mismatch: native FNN 0.10.1 reports `ChannelReady`; the runtime now checks that value, with a regression test.

**No real passkey signature, on-chain Tap reserve state transition, or complete treasury advance/reimbursement round trip has been performed by the agent.** A funded channel and direct keysend do not establish those remaining integration steps. Independent review is still required before considering mainnet use.

## Recipient test node

The independent recipient uses RPC `http://127.0.0.1:8237` and P2P port `8238`, while Tap keeps ports `8227`/`8228`. Both listeners bind to loopback. Its node directory is `.fiber/recipient-testnet`; full current node details are exported to `.tap-runtime/recipient-node.json`. Use **`nodePublicKey`** from that file for the form's “I have a node” field. This recipient runs on this computer and is not a remotely hosted service.

```sh
npm run fiber:recipient:start
npm run fiber:recipient:status
npm run fiber:recipient:stop
```

`status` verifies testnet genesis and refreshes the JSON with the node identity, CKB funding address/balance, peer addresses, channel balances, latest direct-payment proof, process/config/database/key-file paths and commands. The JSON references protected key files; it contains no private-key values. The JSON and node directory are ignored by Git. Keep the entire node directory, current channel database, identity key and CKB key/password backed up together; JSON or keys alone cannot restore channel state. Existing keys are never regenerated when channel state is present. Channel acceptance is manual on this recipient so it cannot automatically allocate test funds to arbitrary peers.

The one-off funding/channel request and payment proof are retained in `.tap-runtime/recipient-channel-request.json` and `.tap-runtime/recipient-payment-test.json`. They are separate operator-funded tests and do not create, fund, or credit a user's treasury. New browser creations register automatically after chain confirmation and wait for channel readiness. `runtime:watch` still processes salary accrual, advances, deposits and reimbursement.

## Automatic recipient channel setup and live CKB balance

`runtime/treasurySetup.ts` verifies a six-confirmation canonical treasury, immutable owner/recipient and Tap beneficiary before adding it to the operator registry. It derives every field from CKB; the setup API accepts no caller-specified owner, recipient, funding amount or RPC endpoint. The API runs a durable channel setup loop. It reuses an enabled ready CKB channel to the committed recipient, or connects to a discoverable peer and initiates one private channel. An unannounced node needs a server-configured peer multiaddress. External recipients must accept the incoming channel themselves. The explicitly approved local recipient test node can additionally enable `acceptTapChannels:true` with `acceptanceFundingCkb:"1000"`; that narrow local adapter accepts only the exact saved Tap temporary channel ID after verifying both node identities and the network. It records the acceptance before RPC and never repeats an uncertain acceptance. This uses the recipient’s existing faucet test CKB; it never accesses its private key. Remote read connections do not gain channel-acceptance permission.

The operator contribution defaults to 1,000 CKB and `TAP_CHANNEL_LIMIT` defaults to four channels. Native active channels and durable unresolved requests constrain admission. Requests are recorded atomically before `open_channel`; unknown/lost responses are reconciled by recipient rather than repeated, including after restart or another treasury choosing the same node. Missing/closed ambiguous history and exhausted lifetime admission need operator reconciliation. These are conservative local-test limits, not a production pricing/admission policy. Wallet lookups expose `setting up` and hide the funding address until setup succeeds. The pending creation record and header remain until chain confirmation, channel readiness **and a successful authorized node balance read**. After the channel is ready, the header offers **connect node balance**; JoyID approves the read-only connection there. A failing balance RPC cannot complete onboarding. No second creation transaction is sent.

The local API provides `POST/GET /v1/treasuries/:typeHash/setup` and `GET /v1/wallet/setups?owner=...`. For personal recipients, ready means the service observed an enabled `ChannelReady` CKB channel and has recorded a successful owner-authorized balance read. Channel readiness is reported separately as `channelReady`; `balanceReady` indicates the completed initial read. This does not guarantee perpetual liquidity or peer availability. The salary worker independently checks that direct recipient channel and the recorded initial balance approval before scheduling new automatic delivery. Existing treasury addresses/policies are not edited and no new contract deployment is required.

The main spendable display uses **CKB**. For a personal node it reads the sum of enabled ready CKB channel local balances, minus offered pending TLC amounts; UDT channels, disabled/unready channels and one-way receive-only balances are excluded. It does not include on-chain funding-wallet capacity or unreleased treasury reserves. A node shared by several treasuries appears once as a balance source. A wallet using both modes can select its node or its separately tracked Tap salary wallet; those amounts are not added together or labelled as USD. Other USD metrics still need pricing.

A public key cannot expose all private node balances. `TAP_RECIPIENT_CONNECTIONS_FILE` supplies operator-approved node RPC connections and optional peer addresses. Browser-supplied RPC URLs and credentials are never accepted. Remote connections require HTTPS, a server-side token (use a read-only FNN credential), and an explicit `ownerLockHash`. The generated local test node is configured for loopback-only first-owner enrollment: clicking **connect node balance** and signing a fresh five-minute JoyID read intent binds that approved local node to one JoyID owner. Subsequent owners cannot claim it by putting its public key in their own treasury. Do not use this local enrollment mode for a multi-user service; pre-authorize the actual owner there.

`POST /v1/node-balance/quote` and `/connect` verify the exact JoyID challenge and credential/address binding, then issue a 15-minute capability scoped to one owner and node. The server stores its hash; the browser keeps the capability in memory, across route changes, and clears it on disconnect. Reload/expiry needs a new approval. `GET /v1/wallet/balance` requires that capability for a personal node. It returns an amount and observation time, never the private RPC credential or a signing key. Read sessions never authorize sending funds or accepting channels.

While visible, the wallet polls its selected balance approximately once per second, without overlapping reads, and refreshes on focus/visibility changes. This is polling, not an instantaneous subscription. Disconnections/errors preserve a previously observed amount with an unavailable/stale explanation; an unconnected node displays 0 with an explicit connect prompt rather than inventing a node balance. Tap salary balances use verified entitlements and the existing atomic reservation ledger; a short verified-proof cache avoids re-querying all CKB state on every UI poll.

Provisioning tests cover native readiness, existing-channel reuse, concurrent setup, same-node deduplication, lost responses and restart recovery. Read-session tests cover exact signed consent, first-owner binding, expiry, credential scope and balance changes. Browser checks cover readiness before address display, approval and live 901 → 906 → 0 CKB updates on desktop/mobile. See `.tap-runtime/node-balance-live-check.json` for the separate real-node balance-reader check; its JoyID authorization uses a local in-memory protocol fixture, not a real passkey or a newly created treasury.

## Reset for the next treasury setup test

At the user's request, the original private channel `0xb886bc399f98ddc0e04c98f55e4b8b05fe91bbf50ec666ff2dc7984ebd3fb4ba` was cooperatively closed on both nodes. Settlement transaction `0x49d58bfc4f6bbd74509fbb62ed72a2595aa3c94df5fba4aaa17fdbbc5f81421c` committed on testnet: 1,002 CKB returned to the recipient funding lock and 997.99999472 CKB to Tap's funding lock (the closing fee came from Tap). The earlier balance/payment results above are historical tests, not an open channel. Both node processes stay running. The close receipt is `.tap-runtime/test-channel-close.json`.

No replacement channel was created by this reset. The runtime registry was empty, and the next confirmed personal-node treasury will enqueue its channel automatically. The local recipient connection now explicitly permits bounded acceptance of that recorded Tap request. The frontend holds setup until channel funding confirms and the owner approves a successful balance read in the setup header. The new complete user/passkey/treasury/channel round trip still needs to be performed in the user's browser.

## JoyID submission fee recovery

A real creation attempt was initially stopped locally: the estimator used CCC JoyID's 1,000-byte placeholder lock at a capped rate of 10,000 shannons per 1,000 bytes. JoyID replaced the placeholder with a smaller real signature, so the same absolute reviewed fee measured 14,641 shannons per 1,000 signed bytes. The old submission guard incorrectly treated that density change as a fee increase. Both queried testnet endpoints initially reported the saved transaction unknown; no channel setup had begun.

`src/treasurySubmission.ts` now reconstructs only the conservative JoyID placeholder **on a clone** when checking the budget. Actual fee must be nonnegative, no higher than the original 10,000-rate placeholder ceiling, and no higher than the existing 1 CKB absolute limit. New signed recovery records additionally retain the exact reviewed fee, which must match the input/output fee at submission. Older signed records remain recoverable under the same conservative placeholder ceiling. The SDK's signed-byte-rate limit is derived from that bounded budget. It is not disabled or raised without a budget check. The original signed bytes/hash, outputs, owner approvals and fee are never changed or re-signed automatically.

After any submission exception, Tap queries the existing hash before reporting failure. Accepted pending/proposed/committed transactions continue confirmation even if the send response or subsequent local cache update was lost. Script failures, local fee blocks and unresolved results have distinct diagnostics. The pending header retains the reason and offers **copy error details**; signed records are never deleted to hide the error or replaced with a new creation transaction. Tests cover accepted-response recovery, script diagnostics, offline uncertainty, rejected fee changes, and unchanged signed bytes under the JoyID placeholder case.

The user retried the same saved creation hash after this fee-check correction: `0x38748b063c8bbac3799e3a6ea16a337233dce32d64499162b9272185e7f33491` committed on testnet, creating an enforced personal-node treasury. This is evidence of the user's real JoyID-approved creation and on-chain acceptance; the earlier statements that no real treasury state transition had occurred describe the earlier test stage. The independent funded salary/deposit/reimbursement round trip still remains to be verified. Local confirmation details are retained in `.tap-runtime/user-treasury-submission-check.json`.

The confirmed user creation then registered automatically and opened a fresh private channel, `0x077aa07fe47dc8516ae7019ace1f4a5200d0cfd3c8454d83807b34498ff35bf5`. The approved local recipient adapter accepted it, and Tap subsequently reported `ChannelReady`. This verifies the live creation → registry → automatic channel open/accept path. Completing onboarding still requires the user's fresh read-only balance approval; salary/deposit/reimbursement verification remains separate.

Creation recovery now displays `0/6` through `6/6 confirmations`, counting the inclusion block as the first confirmation and checking that its header is still canonical. Provisioning remains pending until six confirmations, followed by channel readiness and the required node balance consent.

The real JoyID registry returns the P-256 public key in uncompressed SEC1 format (`04` plus x/y coordinates), whereas CCC's signing identity uses the coordinates alone. The intent verifier normalizes these two encodings before matching the exact wallet address and key. Invalid/revoked credentials and other algorithms remain rejected; the exact intent signature, origin and passkey user verification are still required. Tests use the actual registry encoding. Failed node balance approvals also appear as lowercase header toasts, retaining the constant protocol line and the existing dismissal timing. This correction does not generate a node key or transfer node custody to JoyID; the node has separate keys and a server-configured read connection. The user must retry fresh JoyID consent to complete the real onboarding.

## Resetting a deposit invoice

The receive panel's reset icon cancels an unpaid invoice on Fiber before clearing its preview and enabling edits. `POST /v1/deposit-invoices/:id/cancel` uses the creator's private request handle (the browser generates a random UUID), with the same exact-origin, JSON body and rate limits as issuance. This handle is a cancellation capability: keep it private; sharing the payment invoice or its public payment hash does not share the request handle. The endpoint does not accept a caller-selected Fiber payment hash, move funds, refund a deposit or change a treasury's policy.

Cancellation checks the saved hash, exact invoice, asset and amount, and updates the ledger only after the node reports `Cancelled`. A lost reply is reconciled against that same hash. Paid deposits, saved funding transactions, and unknown funding outcomes cannot be reset. Failed or uncertain cancellation retains the invoice and browser recovery handle. The next generation uses a new request ID; cancelled records remain in the database but are excluded from worker polling. Token selection remains CKB-only. Tests cover native cancellation, repeated reset, lost replies, payment races, preserved signed funding, and desktop/mobile editing and replacement after both failed and successful reset.
