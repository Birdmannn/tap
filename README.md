# Tap — Treasury Allowance Protocol

Turn irregular contract earnings into a salary you pay yourself.

## Run locally

Node 22.12+ is required (developed with Node 24).

```sh
npm install
npm run dev
```

JoyID uses **CKB testnet by default**. Optional configuration:

```sh
cp .env.example .env.local
```

Set `VITE_CKB_NETWORK=mainnet` or `testnet`, then restart Vite. Optionally configure a trusted public `VITE_CKB_RPC_URL` for the CCC client. Unknown values fail rather than silently choosing a network. A production build embeds the selected network; rebuild to change it. Deploy over HTTPS for browser passkey support. The application must permit JoyID popup windows. Configure production hosting to serve `index.html` for `/wallet` and `/wallet/setup` so direct visits and reloads reach the app. No API keys are required for connection. Treasury creation additionally requires all four public contract/node settings in `.env.example`; missing settings block creation instead of saving a local plan.

## Implemented

- An enforced **testnet** reserve, compiled and tested in CKB-VM, with immutable salary policy, earned-credit accounting, fixed-beneficiary releases and an operator Fiber/SQLite service. Recipient choices support a saved personal node destination or the shared Tap wallet; the private operator service also handles treasury-specific Fiber deposit invoices and on-chain backing settlement. The address-hover file icon opens a Fiber receive panel backed by a local testnet API (`npm run runtime:api`). The Send panel now uses fresh JoyID-authorized invoice payments and verified earned CKB balances. Operator-funded advances remove the reimbursement-batch wait, and the final smaller payment is handled. The main spendable balance is now in CKB. Personal-node treasuries wait for a ready private channel and support an authorized live node balance connection; Tap-wallet balances stay separate. Full treasury advance/reimbursement verification remains outstanding. See [ENFORCEMENT.md](ENFORCEMENT.md) before configuring or funding it. Tap and a separate recipient Fiber 0.10.1 node previously verified direct testnet keysend payments. Their original channel has now been cooperatively closed to let the next treasury setup create a fresh channel; both nodes remain running. The complete treasury salary flow remains unverified. The shared reserve contract is deployed on testnet (see [deployment receipt](contracts/DEPLOYMENT.md)).

- JoyID-only CCC `JoyId.CkbSigner` connection, using the same signer implementation as FON. The popup starts directly from the login icon or Connect with JoyID button.
- Explicit mainnet/testnet JoyID endpoints and metadata.
- Successful connections navigate to `/wallet`. Connected users get wallet and home (circle-question-mark) icons before logout, with the current page underlined. Each page remembers its own scroll position across icon switches, browser back/forward, and reloads in the same tab. Direct wallet reloads are supported; disconnected wallet visits return home.
- Address network and checksum validation before displaying a connected wallet.
- Address display, copy, explorer link, disconnect, pending state, duplicate-attempt protection, and readable connection/cancellation errors.
- Owner-controlled CKB testnet treasury setup: public salary plans, unique TYPE_ID state cells, separate deposit addresses, actual fee review and JoyID approval, confirmation/indexer discovery, plain-CKB balance refresh, and a read-only view of created treasuries.
- Wallet/network-scoped signed transaction recovery; retries reuse the original transaction. Only pending signed transaction bytes are retained locally for recovery; confirmed treasury records are discovered from CKB and do not depend on localStorage. Enforced identities require confirmed on-chain ancestry before an address is shown. Legacy setups remain clearly labelled as unenforced.
- Responsive monochrome header, hover info panel, blurred backdrop, tooltip, and fixed compact-on-scroll behavior. Compact sizing persists across navigation and returns after toast expiry; deliberate scrolling resumes normal sizing.
- Plain-language “what?” and “how?” homepage guides with alternating external numbering, keyboard-focusable cards, subtle motion, and a real JoyID connection in the first usage step. Planned capabilities are distinguished from features available today.

The application uses the actual CCC JoyID signer; it contains no mocked wallet responses or simulated treasury controls. Legacy demo localStorage data is ignored. CCC saves network-specific public connection metadata under `tap.joyid.connections.v1` and restores it on reload. Disconnect clears that signer connection; it does not delete or log out the user's JoyID account. Invalid saved metadata is discarded. Pending, success, error, disconnect, and copy feedback appears inside the expanding “i” header panel, below its permanent protocol line. Completed messages are lowercase and clear and collapse the header after at least 3 seconds (50 ms per character); pending connection feedback stays until the attempt finishes.

A client wallet connection is not a server-authenticated account session. Future protected server operations must verify fresh signed challenges and authorize actions server-side; a submitted address alone is insufficient.

## Treasury status

The wallet page now creates **owner-controlled testnet treasuries** using the deployed CKB OutputTypeProxyLock and a JoyID-owned TYPE_ID state cell. It records a proposed plan, derives a separate address per treasury, reads confirmed indexed plain-CKB deposits, and presents created treasuries as read-only. Commence opens a treasury form inside the expanding header (`/wallet/setup`) only from an empty wallet; the footer rises to join its bottom edge; existing treasuries use New treasury. The setup records Never destroy or a future earliest destruction date, and exposes the address only after confirmed creation. It reuses shared code rather than deploying a binary per user.

**New treasury creation always uses the enforced testnet contract and JoyID approval.** Plans and balances load from confirmed CKB state. Browser-only creation has been removed; old preview records are preserved locally but are not listed or converted into funding addresses. Legacy owner-controlled chain setups remain read-only and unenforced. The contract supports never-destroy policies only. Its shared binary is deployed on testnet; independent review and the complete funded salary/payment flow are still outstanding. Enforced Tap-wallet treasuries can open a signed Send flow with verified earned CKB balances. Operator advances, automatic channel setup and live CKB balance reading are implemented. The complete treasury advance/reimbursement round trip, loans and raises remain outstanding. Grid amounts use live CKB values. Mainnet treasury creation remains disabled. Read [ENFORCEMENT.md](ENFORCEMENT.md) for the current implementation and [TREASURY.md](TREASURY.md) for legacy behavior and prior design requirements.

`src/salary.ts` is an unused calculation module from the initial prototype; its unit tests cover arithmetic only. It is not imported by the live interface and is not an authorization, scheduler, or settlement implementation.

## Checks

```sh
npm run build
npm run lint
npm test
npx playwright install chromium
npm run test:e2e
```

Browser tests use an isolated JoyID protocol fixture at the wallet origin to exercise SDK callbacks, cancellation, retry, origin filtering, network/address validation, and disconnect. Treasury tests inject an isolated client and ledger only in a separate test HTML entry; those fixtures are absent from the production bundle. They exercise actual transaction builders and JoyID popup handling, confirmation, uncertain-submission recovery, and fund returns. Fixtures do not prove actual passkey authentication or CKB-VM acceptance. A real JoyID account holder must complete that check in their browser, including Safari. No automated test signs or broadcasts a real network transaction. Earlier public testnet RPC checks returned HTTP 403; later read-only CKB testnet and real local Fiber RPC checks succeeded during reserve implementation. The enforced contract is deployed on testnet; a funded end-to-end test remains outstanding. Runtime deployment verification fails closed if it cannot verify the expected script.

Header tests cover hover, keyboard and touch interaction, reduced motion, and desktop/mobile scrolling. `TAP_BROWSER_EXECUTABLE` can point to an existing Chromium executable for tests. Stop an existing Vite process before the test runner starts its own server.

The installed JoyID SDK brings transitive `elliptic` low-severity audit advisories. No private-key generation or elliptic signing is used by this connection flow; follow upstream updates rather than force-downgrading the SDK. The ethers WebSocket dependency is constrained to a patched compatible 8.x release.

## Next milestones

1. Verify a complete earned advance → routed payment → on-chain reimbursement using the deployed testnet reserve and operator tools in [ENFORCEMENT.md](ENFORCEMENT.md).
2. Add USD valuation for secondary metrics, production deposit/channel admission controls, backup/watchtower management, and reconciliation operations. Bounded channel replenishment and successful-payout weekly/early settlement are implemented; use `npm run runtime:liquidity` to inspect confirmed funding capacity and recipient thresholds. Browser Send and treasury-specific Receive APIs are implemented; their funded integration still needs verification.
3. Obtain independent contract/integration review and full-node adversarial/reorg coverage before considering mainnet. Existing browser/legacy treasuries must never be represented as enforced without an explicit new commitment.

See [STYLING.md](STYLING.md) for design context and [FURTHER.md](FURTHER.md) for the product discussion.

Integration comparison and verification: [WALLET.md](WALLET.md).

CCC JoyID reference: https://docs.ckbccc.com/en/docs/packages/wallet-integrations/joy-id

Node-balance approval is remembered across reloads and renews with successful visible-wallet reads. Seven days without successful reads requires fresh JoyID consent. Logout clears the saved read grant and requests server revocation; this does not stop salary delivery. See [ENFORCEMENT.md](ENFORCEMENT.md#remembered-node-balance-permission-and-logout) for scope and recovery behavior.

The liquidity worker now tries bounded circular rebalancing before funding another channel, and can consolidate parallel channels for single-part payments. Rebalancing has per-payment/daily fee limits, protected donor liquidity and durable recovery without duplicate sends. Inspect recent jobs with `npm run runtime:liquidity`; see [ENFORCEMENT.md](ENFORCEMENT.md#rebalancing-before-channel-funding) for limits and the verified live 1 CKB test.
