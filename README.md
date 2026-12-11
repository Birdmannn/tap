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

Set `VITE_CKB_NETWORK=mainnet` or `testnet`, then restart Vite. Optionally configure a trusted public `VITE_CKB_RPC_URL` for the CCC client. Unknown values fail rather than silently choosing a network. A production build embeds the selected network; rebuild to change it. Deploy over HTTPS for browser passkey support. The application must permit JoyID popup windows. Configure production hosting to serve `index.html` for `/wallet` and `/wallet/setup` so direct visits and reloads reach the app. No API keys are required for connection.

## Implemented

- JoyID-only CCC `JoyId.CkbSigner` connection, using the same signer implementation as FON. The popup starts directly from the login icon or Connect with JoyID button.
- Explicit mainnet/testnet JoyID endpoints and metadata.
- Successful connections navigate to `/wallet`. Connected users get wallet and home (circle-question-mark) icons before logout, with the current page underlined. Each page remembers its own scroll position across icon switches, browser back/forward, and reloads in the same tab. Direct wallet reloads are supported; disconnected wallet visits return home.
- Address network and checksum validation before displaying a connected wallet.
- Address display, copy, explorer link, disconnect, pending state, duplicate-attempt protection, and readable connection/cancellation errors.
- Owner-controlled CKB testnet treasury setup: public salary plans, unique TYPE_ID state cells, separate deposit addresses, actual fee review and JoyID approval, confirmation/indexer discovery, plain-CKB balance refresh, and a read-only view of created treasuries.
- Wallet/network-scoped signed transaction recovery; retries reuse the original transaction. Addresses are shown as confirmed only after on-chain discovery. Salary enforcement is deferred and clearly labeled.
- Responsive monochrome header, hover info panel, blurred backdrop, tooltip, and fixed compact-on-scroll behavior. Compact sizing persists across navigation and returns after toast expiry; deliberate scrolling resumes normal sizing.
- Plain-language “what?” and “how?” homepage guides with alternating external numbering, keyboard-focusable cards, subtle motion, and a real JoyID connection in the first usage step. Planned capabilities are distinguished from features available today.

The application uses the actual CCC JoyID signer; it contains no mocked wallet responses or simulated treasury controls. Legacy demo localStorage data is ignored. CCC saves network-specific public connection metadata under `tap.joyid.connections.v1` and restores it on reload. Disconnect clears that signer connection; it does not delete or log out the user's JoyID account. Invalid saved metadata is discarded. Pending, success, error, disconnect, and copy feedback appears inside the expanding “i” header panel, below its permanent protocol line. Completed messages are lowercase and clear and collapse the header after at least 3 seconds (50 ms per character); pending connection feedback stays until the attempt finishes.

A client wallet connection is not a server-authenticated account session. Future protected server operations must verify fresh signed challenges and authorize actions server-side; a submitted address alone is insufficient.

## Treasury status

The wallet page now creates **owner-controlled testnet treasuries** using the deployed CKB OutputTypeProxyLock and a JoyID-owned TYPE_ID state cell. It records a proposed plan, derives a separate address per treasury, reads confirmed indexed plain-CKB deposits, and presents created treasuries as read-only. Commence opens a treasury form inside the expanding header (`/wallet/setup`) only from an empty wallet; the footer rises to join its bottom edge; existing treasuries use New treasury. The setup records Never destroy or a future earliest destruction date, and exposes the address only after confirmed creation. It reuses shared code rather than deploying a binary per user.

**Salary enforcement, automatic allowances, Fiber payouts, a durable scheduler, advances, and raises remain unimplemented.** Lifetime and read-only restrictions are currently app rules; the owner-controlled state does not enforce them against external transactions. Editing/destruction transactions are not exposed, including after a finite lifetime endpoint. This setup does not lock the reserve to a salary schedule, and mainnet treasury creation is disabled. The intended enforcement upgrade can retain the treasury address by preserving the state TYPE_ID, but its security still needs design and verification. Read [TREASURY.md](TREASURY.md) before enabling any salary commitment or mainnet funding.

`src/salary.ts` is an unused calculation module from the initial prototype; its unit tests cover arithmetic only. It is not imported by the live interface and is not an authorization, scheduler, or settlement implementation.

## Checks

```sh
npm run build
npm run lint
npm test
npx playwright install chromium
npm run test:e2e
```

Browser tests use an isolated JoyID protocol fixture at the wallet origin to exercise SDK callbacks, cancellation, retry, origin filtering, network/address validation, and disconnect. Treasury tests inject an isolated client and ledger only in a separate test HTML entry; those fixtures are absent from the production bundle. They exercise actual transaction builders and JoyID popup handling, confirmation, uncertain-submission recovery, and fund returns. Fixtures do not prove actual passkey authentication or CKB-VM acceptance. A real JoyID account holder must complete that check in their browser, including Safari. No automated test signs or broadcasts a real network transaction. Direct read-only checks to both public testnet RPC endpoints returned HTTP 403 in the agent environment; runtime deployment verification fails closed if it cannot read and verify the expected script.

Header tests cover hover, keyboard and touch interaction, reduced motion, and desktop/mobile scrolling. `TAP_BROWSER_EXECUTABLE` can point to an existing Chromium executable for tests. Stop an existing Vite process before the test runner starts its own server.

The installed JoyID SDK brings transitive `elliptic` low-severity audit advisories. No private-key generation or elliptic signing is used by this connection flow; follow upstream updates rather than force-downgrading the SDK. The ethers WebSocket dependency is constrained to a patched compatible 8.x release.

## Next milestones

1. Implement and independently verify the required salary commitment in [TREASURY.md](TREASURY.md), including allowed payout paths, state continuity, channel close destinations, and recovery.
2. Add a server-owned Fiber integration and durable schedules. Reconcile payment outcomes before retries and expose confirmed receipts.
3. Verify the enforcement migration and live testnet transaction flow before enabling mainnet treasury creation and funding.

See [STYLING.md](STYLING.md) for design context and [FURTHER.md](FURTHER.md) for the product discussion.

Integration comparison and verification: [WALLET.md](WALLET.md).

CCC JoyID reference: https://docs.ckbccc.com/en/docs/packages/wallet-integrations/joy-id
