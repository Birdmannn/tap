# Tap — Treasury Allowance Protocol

Turn irregular contract earnings into a salary you pay yourself.

## Run locally

Node 22.12+ is required (developed with Node 24).

```sh
npm install
npm run dev
```

JoyID uses **CKB mainnet by default**. Optional configuration:

```sh
cp .env.example .env.local
```

Set `VITE_CKB_NETWORK=mainnet` or `testnet`, then restart Vite. Unknown values fail rather than silently choosing a network. A production build embeds the selected network; rebuild to change it. Deploy over HTTPS for browser passkey support. The application must permit JoyID popup windows. No API keys are required for connection.

## Implemented

- Real `@joyid/ckb` authentication popup opened directly from the login icon or Connect with JoyID button.
- Explicit mainnet/testnet JoyID endpoints and metadata.
- Address network and checksum validation before displaying a connected wallet.
- Address display, copy, explorer link, disconnect, pending state, duplicate-attempt protection, and readable connection/cancellation errors.
- Responsive monochrome header, hover info panel, blurred backdrop, tooltip, and fixed compact-on-scroll behavior.
- Plain-language “what?” and “how?” homepage guides with alternating external numbering, keyboard-focusable cards, subtle motion, and a real JoyID connection in the first usage step. Planned capabilities are distinguished from features available today.

The application uses the actual JoyID SDK; it contains no mocked wallet responses or simulated treasury controls. Legacy demo localStorage data is ignored. The connection is held in memory: reloading requires reconnecting. Disconnect clears Tap's local connection; it does not delete or log out the user's JoyID account.

A client wallet connection is not a server-authenticated account session. Future protected server operations must verify fresh signed challenges and authorize actions server-side; a submitted address alone is insufficient.

## Treasury status

Wallet connection is implemented. Treasury contracts, funding, balances, Fiber payouts, a durable scheduler, advances, and raises are **not implemented**. The homepage explains the planned salary journey; treasury creation is not exposed as an available action. Tap exposes no deposit or transfer action and does not claim a locked treasury exists.

`src/salary.ts` is an unused calculation module from the initial prototype; its unit tests cover arithmetic only. It is not imported by the live interface and is not an authorization, scheduler, or settlement implementation.

## Checks

```sh
npm run build
npm run lint
npm test
npx playwright install chromium
npm run test:e2e
```

Browser tests use an isolated JoyID protocol fixture at the wallet origin to exercise SDK callbacks, cancellation, retry, origin filtering, network/address validation, and disconnect. Fixtures are test-only; they do not prove an actual passkey authentication. A real JoyID account holder must complete that check in their browser, including Safari. No automated test signs or broadcasts a transaction.

Header tests cover hover, keyboard and touch interaction, reduced motion, and desktop/mobile scrolling. `TAP_BROWSER_EXECUTABLE` can point to an existing Chromium executable for tests. Stop an existing Vite process before the test runner starts its own server.

The installed JoyID SDK brings transitive `elliptic` low-severity audit advisories. No private-key generation or elliptic signing is used by this connection flow; follow upstream updates rather than force-downgrading the SDK.

## Next milestones

1. Design and verify CKB treasury enforcement, including allowed payout paths, channel close destinations, and recovery.
2. Add a server-owned Fiber integration and durable schedules. Reconcile payment outcomes before retries and expose confirmed receipts.
3. Add real treasury funding and salary plans only once those mechanisms are implemented and verified.

See [STYLING.md](STYLING.md) for design context and [FURTHER.md](FURTHER.md) for the product discussion.

SDK reference: https://docs.joyid.dev/guide/ckb/connect
