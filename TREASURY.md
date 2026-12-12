# Treasury setup and the salary commitment

## Required follow-up: salary enforcement

The user explicitly deferred enforcement while authorizing the rest of treasury setup. This is a required product commitment, not an optional enhancement. Current setup is owner-controlled and testnet-only. Do not describe the reserve as permanently locked, display earned/spendable salary, enable mainnet treasury funding, or start Fiber payouts under this setup.

Before enabling the salary commitment:

- Specify and verify the maximum cumulative release at each chain-verified time, with integer arithmetic and retained fractional entitlement. Changing delivery frequency must not accelerate release.
- Prevent owner, operator, alternate transaction paths, state deletion, plan replacement, replay, and multiple-deposit/multiple-treasury transactions from bypassing the reserve rules.
- Define the policy activation/funding point, top-ups, fees, capacity occupancy, exhaustion, allowed payees, and which plan changes are allowed after activation.
- Design Fiber channel composition explicitly: who controls each key; exactly which funds enter a channel; cooperative/unilateral close, refund and force-close destinations; revocation/watchtower behavior; liquidity failures; and how funds return to the reserve. Ordinary Fiber channel funding alone does not enforce a salary plan.
- Design durable scheduling, transaction/payment reconciliation, idempotent retries, outages, and recovery. Browser timers and frontend arithmetic are not enforcement or payment receipts.
- Advances and raises remain deferred. Define their interaction with runway and future entitlement before implementing approvals.
- Test adversarial cases against CKB-VM and a real Fiber node, review independently, and verify deployment before mainnet use. An upgrade must not retain a bypass allowing the owner to restore the unrestricted setup lock.

## Implemented setup architecture

Reuse CKB's deployed `OutputTypeProxyLock`, pinned by CCC's network-specific immutable `data1` code hash and checked against a live dependency cell before setup/address discovery. There is no per-user binary deployment.

Each treasury creation transaction produces a state cell:

- Lock: the user's JoyID lock.
- Type: CKB's built-in TYPE_ID, derived from the finalized transaction's first input and state output index 0.
- Data: versioned `tap.treasury.setup` JSON containing the owner lock hash and a proposed CKB budget, daily rate, delivery interval and start condition.

The deposit address encodes `OutputTypeProxyLock` with the **state type-script hash** as its argument. Spending a deposit requires that type in a transaction output. TYPE_ID uniqueness means that reproducing this type requires continuing the existing state cell; its JoyID lock supplies owner authorization. The test-fund return transaction consumes the deposits and state together and recreates the state cell, with unchanged type, lock, capacity and plan. It does not burn the identity. Typed/data-bearing deposits are excluded from the supported plain-CKB return path.

Future enforcement can replace the state cell's JoyID lock with a verified policy lock while retaining its TYPE_ID and therefore its deposit address. That future lock must enforce reserve accounting and forbid downgrades on every continuation. This migration is a design path, not an implemented or verified enforcement guarantee. Do not burn or discard the treasury state while its deposit address still holds assets.

## User flow

1. Create a plan on the wallet page. Names and plans will be public on-chain. Amounts use exact shannons; interval and timestamp limits are validated.
2. Review the actual state-cell capacity and fee. The expected contract payment is a plan input, not a wallet debit or a balance claim.
3. Approve the prepared transaction in JoyID. The popup starts directly from the approval click; returned transaction content must match the reviewed hash.
4. Save the signed transaction before submitting. Unknown submission outcomes remain visible with the original hash. Retry sends only the identical signed transaction.
5. Wait for commitment and indexer discovery before showing a treasury address as confirmed. Restore treasury plans from on-chain owner cells rather than treating localStorage as treasury truth.
6. Refresh to read actual indexed plain-CKB deposits; the visible page also refreshes every 30 seconds and on focus. Return test funds through a separately reviewed JoyID transaction that preserves the state cell.

All success/error toasts use the existing lowercase header panel. Wallet/network changes and component unmounts prevent stale operation results from authorizing a new submission. Local pending records are scoped by wallet and network and validated before reuse.

## Sources and verification limits

- [Proxy lock implementation](https://github.com/ckb-devrel/ckb-proxy-locks/blob/main/contracts/output-type-proxy-lock/src/entry.rs)
- [CKB script/address model](https://docs.nervos.org/docs/ckb-fundamentals/ckb-address)
- [CKB transaction structure](https://github.com/nervosnetwork/rfcs/blob/master/rfcs/0022-transaction-structure/0022-transaction-structure.md)
- [CCC transaction composition](https://docs.ckbccc.com/en/docs/guides/compose-transactions)

During implementation, direct read-only POST requests to `https://testnet.ckb.dev/` and `https://testnet.ckbapp.dev/` returned HTTP 403 in the agent environment. No real wallet signature, transaction broadcast, passkey approval, or Fiber payment was performed by the agent. Runtime code must verify the deployment and fail if it cannot do so; local protocol/RPC fixtures are not evidence of a real network transaction.

Verification completed: production build and lint passed; 14 unit tests and 30 browser tests passed. Coverage includes integer amounts, unique IDs/addresses, state-preserving returns, incorrect deployment, changed signing responses, cancellation, wallet changes during approval, storage failure, unknown submission recovery, multiple treasuries, mobile layout, and existing wallet/header/scroll flows. These are local tests with explicit fixtures; no live CKB-VM or Fiber acceptance is implied.


## Current creation and lifetime flow (supersedes earlier return controls)

Commence is available only on a confirmed-empty wallet, after lookup succeeds and pending-transaction recovery completes. It navigates to the authenticated `/wallet/setup` page. A wallet with existing treasuries instead offers New treasury, which opens the same setup route. The creation manager stays mounted between wallet and setup so signing state, duplicate-action guards and pending recovery survive those route changes. Confirmation of a new treasury returns to the wallet, and its address is shown only after on-chain discovery. Neither the unsigned form/review nor a pending creation exposes a treasury deposit address.

New state data uses schema version 2. `plan.destroyAt` is either null (never) or an absolute Unix timestamp in seconds. The form offers Never destroy by default or a future earliest destruction date, interpreted in the user's local timezone; the stored timestamp is absolute. It must be later than the planned start when a start is specified, and cannot already have passed at review or signing. This is a chosen lifetime endpoint, separate from budget exhaustion or estimated salary runway. Version-1 states remain discoverable and conservatively display Never because they contain no destruction authorization. Pending signed version-1 creations remain readable.

Created treasury views are read-only: no editing, destruction, or test-fund return button, even if funded. The useTreasuries action interface accepts creation plans only and refuses to sign/retry legacy return actions; old pending transactions can still be checked for confirmation. The return builder remains an isolated tested primitive from the previous implementation and is not reachable from the application flow. There is no automatic destruction, and no destruction transaction or edit path is enabled after a finite date yet. Never means that destruction must never become eligible in Tap.

This interface restriction is not consensus enforcement. The state cell is still JoyID-owned under the previously deferred owner-controlled testnet model; a separately constructed transaction could bypass UI restrictions. Before claiming on-chain immutability, the future policy lock must enforce the unchangeable lifetime endpoint, forbid editing/destruction before it, handle Never without an escape path, preserve payout/asset accounting, and define how any eventual destruction safely settles remaining assets. Do not burn TYPE_ID while deposits remain controlled by its output-presence proxy. These requirements extend the salary enforcement follow-up above.

Latest flow verification: build and lint passed, with 15 unit tests and 37 browser tests. Coverage includes Commence routing, pending recovery across setup reloads, confirmed-only addresses, never/finite destruction policies, invalid/passed dates, read-only funded views, fresh drafts after leaving unsigned review, authenticated route guards, and prior header/scroll behavior. On-chain lifetime enforcement remains deferred.


Presentation update: `/wallet/setup` remains the authenticated route but renders the existing setup form/review inside the shared header, with a scrolling form surface and an animated footer join. The background wallet is inert. The hook is shared across the routes and independent of toast expiry, preserving all creation, pending recovery, lifetime, and confirmed-address behavior. Header navigation/cancel closes the presentation without broadcasting an unsigned review.


Draft exit behavior: changed setup forms are suspended, not discarded, on Escape/outside dismissal and header navigation. The restored info panel asks `quitting? you will lose all changes.` Back to editing restores the form; quit discards it. Unsent preparation/signing is invalidated and an open signing popup is closed when suspending. Submitted transactions and signed pending recovery records are retained and do not become discardable drafts.

## Funding threshold and savings plans (v3)

New treasuries use `FundingPlan`: `initialDeposit`, `payment` (per delivery), `interval`, `startMode` (`cap` or `time`), `startAt`, `savings` (null or `{ mode, curve, minimum }`), and the existing name/destruction policy. All CKB amounts are positive integer shannon strings. `payment <= initialDeposit`; savings requires `0 < minimum <= payment`. A time-based start must be in the future at creation, and any destruction date must be after that start. The form replaces Expected payment and Salary per day with Initial deposit minimum and Starting payment. Changing frequency now changes how often that whole payment is due; it does not divide a daily salary.

`encodePlan` records these plans as version 3. Versions 1 and 2 retain their original budget/daily semantics and remain readable, including pending signed transactions. Schema/version mismatches are rejected rather than interpreting an old budget as an activation threshold. Review and confirmed cards display every new policy choice. Creation still only funds the identity cell's storage and fee; it does not deposit the requested minimum.

The initial minimum applies to confirmed treasury funds, excluding identity storage and fees. Activation requires that balance and, for `time`, the selected time. Late funding starts the clock when funding arrives. Activation is latched once; later depletion does not reapply the threshold. The first payment is due one full interval after activation. Deposits change future amounts without moving the payment clock.

`treasuryFlow.ts` contains deterministic BigInt policy calculations and activation/payment transitions. Let R = initial minimum, A = starting payment, B = current available balance, M = minimum payment. With savings off, the target is A. Linear savings targets floor(A × B / R). Steep savings below R targets floor(A × B² / R²); this falls faster near R and approaches the minimum gently. At/above R, both curves use proportional A × B / R growth. Apply the minimum M, then (in capped mode) the maximum A, and finally limit to actual B. A final remainder below M is paid as that remainder; an empty treasury pays zero. These curves describe response to **remaining balance**, not a fixed decline per day. Dynamic mode may exceed A; capped mode cannot. R stays fixed after deposits, so additional funding can restore or increase the rate. Calculation rounds down only to whole shannons; no floating point enters payment arithmetic.

These are saved policies and calculation building blocks, not a live payment executor. The existing owner-controlled testnet deployment does not enforce the threshold, savings rules, or lifetime commitment on-chain, and no Fiber transfer worker is enabled. A future executor must persist activation and payment checkpoints, process funding/payment events in chronological order (a new deposit cannot change already-due historical payments), account for fees/reserves, and atomically settle idempotent transfers. A current balance alone cannot establish past activation. `disburseFlow` advances one due interval per transition and assumes those chronological checkpoints; it is not a wall-clock timer or a substitute for that executor.

Tests cover exact threshold/time activation, late funding, fixed/dynamic/capped rates, both curves, minimum/remainder/empty handling, monotonicity and no overdrafts, full uint64 precision, checkpoints/top-ups, invalid policies, v3 round-trips and legacy compatibility. Browser fixtures cover conditional savings fields, chart calculations, validation, draft restoration, review/back, signed creation, and recovery of the policy after reload at desktop and phone widths.

## Waiting fallback without refunds (v4)

The user explicitly rejected pre-activation refunds and approved defaults of a 30-day wait from the **first confirmed deposit** followed by **0.000001% of the remaining available balance per minute**. New setups record `wait: { seconds, rate }` in version 4. Wait is configurable from 60 seconds to 365 days; the form offers whole minutes/hours/days. The configurable rate is constrained to 0.00000001%–0.0001% per minute. It is stored as an integer in hundred-millionths of a percentage point: the default string `100` means 0.000001%, i.e. a balance fraction of 1/100,000,000 per minute, not 0.000001 of the balance. Percentage parsing and payment arithmetic use BigInt. Existing v3 plans have no wait policy and are not retroactively changed; v1/v2 budget/daily plans and signed recovery records also retain their semantics. Version/policy mismatches are rejected.

While confirmed available balance remains below the initial minimum, the first fallback payment becomes due 60 seconds after `max(firstDepositAt + wait.seconds, startAt)`. The chosen start time therefore still prevents earlier payments. Additional deposits never restart this clock. Each fallback minute pays `max(1 shannon, floor(balance × rate / 10,000,000,000))`, with zero paid from an empty treasury. The one-shannon floor is essential: pure proportional rounding would otherwise leave a small permanently unpaid balance. At the approved default, 800 CKB initially yields 0.000008 CKB per minute; subsequent amounts use the remaining balance.

Reaching the initial minimum uses **current available balance**, not the sum of lifetime deposits. Funding latches once reached, and fallback stops. If a scheduled start is still in the future, funds wait for that time. Normal activation is `max(fundedAt, startAt)`, followed by the user's full delivery interval before the first normal payment. The configured fixed/savings policy then applies permanently; dropping below the original minimum does not reactivate fallback. A confirmed deposit at exactly a fallback boundary is processed first, allowing the cap to switch modes without a simultaneous fallback deduction. No refund/destruction path is introduced by this policy; it works with both Never destroy and finite lifetime plans.

`createWaitingFlow`, `depositWaitingFlow` and `disburseWaitingFlow` model this sequence with first-deposit, funding, salary and fallback checkpoints. The executor must feed verified deposit events chronologically and settle earlier due intervals before applying a later deposit; the calculator rejects attempts to fund overdue historical intervals with a new balance. Empty intervals are skipped without debt, so later deposits cannot pay old empty minutes. One transition settles one due payment, and updated checkpoints must be persisted with idempotent delivery. These functions are policy building blocks, not a live timer or payment service. The real Fiber executor must handle fees, channel minimums/liquidity, and accumulation/batching of tiny credits; a one-shannon calculated entitlement does not imply that every such credit can be routed individually. Existing testnet owner control and deferred on-chain enforcement remain unchanged.

Review and confirmed cards display the chosen wait, percentage, and one-shannon rounding floor. Reset restores approved defaults; draft restoration and unsigned-review Back preserve custom choices. Unit tests cover first-deposit anchoring, no premature payments, exact percentage units, floor/dust exhaustion, top-ups, cap activation, scheduled starts, empty periods, chronological settlement, uint64 precision, malformed policies, and compatibility. Browser checks cover the new values through defaults, validation, reset, draft restoration, signed creation and reload.

## Browser-saved plans for treasury-list UI work (current default)

The user explicitly requested temporary browser storage so the listed-treasury UI can be developed. `VITE_TREASURY_STORAGE=browser` is now the default; `chain` restores the existing owner-controlled testnet creation/discovery flow. Wallet connection remains JoyID-only. Browser mode mounts a separate local manager instead of the on-chain manager, so creating, reviewing, saving, listing and refreshing plans do not request a treasury signature, query the treasury indexer, or submit a transaction. The empty-wallet Commence state does not depend on an available treasury RPC. Existing signed pending records and confirmed on-chain states are not deleted or rewritten; chain mode can still read/recover them.

Browser creation is form → exact policy review → Save treasury → listed treasury. Full salary, funding, start, savings, wait, fallback and destruction settings are retained. Saving clears the changed-draft guard and restores the wallet layout through the existing transition, with a lowercase header success toast. There is no generated deposit address, fake balance, confirmation claim, payment timer, or transfer in this mode. Listed local records are marked `saved in this browser`, remain view-only, and expose no copy-address/explorer/edit/destruction action. A second plan uses New treasury; Commence only appears when the scoped list is empty.

`browserTreasuries.ts` stores one record per UUID under `tap.treasury.browser.v1:<network>:<encoded-wallet>:<uuid>`. Records include version, identity, wallet, network, save time and validated FundingPlan. Separate keys avoid replacing another tab's concurrent save. Reads validate scope, UUID/key consistency, metadata and policy; past start/lifetime dates remain readable rather than making an existing plan disappear. Invalid records are kept and reported, not discarded. Writes validate creation dates again and confirm storage persistence before reporting success. Failed writes retain the review and can be retried; a cleared review ref prevents duplicate saves. Storage events refresh other tabs. Wallet/network changes remount the local manager so another wallet's list cannot carry over. Local data is only on that origin/browser/device and is removed by browser-data clearing.

This supersedes the earlier on-chain-only listing behavior **for UI development**, not the deferred salary/funding enforcement requirements. Browser records are editable by the browser owner and are not authorization, proof of funding, an immutable commitment or an on-chain treasury. A future chain migration must explicitly review/deploy/confirm the plan before any funding address or payment behavior becomes available; do not treat localStorage as financial truth. Chain tests explicitly select their original manager, while browser tests use `storage=browser` in the test-only fixture and verify local saves even with a stalled RPC. Unit/browser coverage includes persistence, multiple records, all saved settings, reload, wallet/network isolation, storage corruption/failures, cross-tab updates, no approval/broadcast, and retaining unrelated wallet/pending data.
