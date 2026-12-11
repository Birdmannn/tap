# JoyID connection: Tap and FON

This comparison concerns JoyID only. FON's Pilot integration, permission manager, wallet chooser, and backend profile system are not part of Tap's connection implementation.

## Reference implementation

Read-only sources in `../freightonnervos/frontend`:

- `app/providers.tsx`: constructs a network-matched CCC client; captures the JoyID CKB signer; calls `signer.connect()` directly from the JoyID click; checks `isConnected()`; hands the retained signer to CCC through its connector bookkeeping.
- `app/_components/OwlWalletProvider.tsx`: starts the JoyID operation immediately, without waiting for the closing animation; exposes the selected signer and delegates disconnect to CCC.
- Installed `@ckb-ccc/joy-id/src/ckb/index.ts`: JoyID popup creation, retained address/public key/key type, connection storage, restore, disconnect, signing support.
- Installed `@ckb-ccc/joy-id/src/connectionsStorage/index.ts`: connection selection by wallet origin and address type.

FON uses `@ckb-ccc/core` 1.23.0 with `@ckb-ccc/joy-id` 1.2.0. Tap pins those same versions, with one core version across dependencies.

## What changed in Tap

Previously `src/wallet.ts` called the raw `@joyid/ckb.connect()` function, extracted the address, and kept only that address in React state. It did not retain a CCC signer or restore a connection after reload. Errors were rendered only in the first usage card, far below the login icon. Those were concrete differences, not proof of the exact cause of a user's failed login.

Tap now:

1. Constructs a CCC `JoyId.CkbSigner` synchronously with a matching CKB client and explicit JoyID origin.
2. Calls its `connect()` directly from the user action, preserving popup activation.
3. Confirms `isConnected()` and validates the returned address for the selected network.
4. Retains the signer for future signing operations; no signatures or transfers are requested by connecting.
5. Uses CCC's connection repository under `tap.joyid.connections.v1` to restore address/public-key/key-type metadata on reload.
6. Clears the signer and saved connection through `disconnect()`.
7. Shows pending, success, cancellation, disconnect, and copy feedback within the expanding `i` panel through `WalletFeedback.tsx`, below the permanent protocol line. New messages open the panel automatically; they do not replace the constant content. Completed messages are lowercase and clear and collapse the panel after at least 3 seconds (50 ms per character). The “joyid disconnected” notice uses FON amber (`#f59e0b`) and lasts 3 seconds. Pending feedback remains until the attempt finishes. There is no divider or close button.
8. Rejects malformed or wrong-network addresses and clears unusable saved connection data.

Only JoyID is exposed, so there is no need to mount FON's multi-wallet connector or reproduce its shadow-DOM event dispatch. Both header and page actions share one signer instance.

Saved metadata is a wallet preference, not authenticated server state. Future server operations must verify signed challenges; future signing still requires JoyID approval. Neither local metadata nor `isConnected()` proves fresh passkey authentication or grants spending authority.

## Configuration

- Default: testnet, `https://testnet.joyid.dev`.
- `VITE_CKB_NETWORK=mainnet`: `https://app.joy.id`.
- Optional `VITE_CKB_RPC_URL`: trusted public endpoint for the matching CKB network.
- HTTPS in deployment; localhost for development. Allow wallet popups. Never embed private RPC credentials in `VITE_` variables.

## Verification and limits

Build, lint, calculator unit tests, and browser integration tests pass. Browser wallet tests use test-only protocol fixtures at the actual wallet origin, with complete signer metadata. They cover connection from the header, origin filtering, response validation, cancellation and retry, restoration after reload, disconnect persistence, and recovery from corrupt stored data. They do not simulate a successful passkey login in production code.

An unmocked browser check navigated to the configured JoyID `/auth` URL but did not reach DOMContentLoaded within 20 seconds. Direct HTTP checks to both testnet and mainnet JoyID auth endpoints timed out after 15 seconds. Thus a live account's complete passkey flow remains unverified; the observed site-loading problem cannot be fixed by claiming the local callback tests prove a live connection.

No FON files were edited. No signatures or transactions were requested or broadcast during verification.

Dependencies: the compatible ethers `ws` override removes its high-severity advisory. Remaining audit findings are low-severity inherited elliptic advisories. Do not force-downgrade the wallet SDK to address them.


### Connected navigation

Fresh successful connection returns the validated address to `App`, which navigates to `/wallet`. Saved connections restore on that route before the disconnected-route fallback runs. The wallet controls are shared with the homepage. The connected header links to `/wallet` and `/` (question-mark icon) and keeps the active icon underlined. Disconnect returns a wallet visitor home; the shared header keeps the amber disconnection toast through the route change. Browser routing does not add server authentication or transaction approval.


### Treasury signing

`treasury.ts` prepares state/return transactions through the retained CCC JoyID signer, including fee estimates and sub-key proofs. `treasurySigning.ts` opens the CCC advanced JoyID popup synchronously from the final approval click with the same raw-transaction payload used by CCC, after all RPC preparation is complete. Its returned raw transaction must match the reviewed hash and include the JoyID group approval before submission. Proxy inputs can legitimately have no witnesses. Pending signed bytes are stored per transaction hash and scoped to wallet/network before submission; retries reuse those bytes.

The public client defaults to the SDK's public HTTPS endpoint rather than starting with WebSocket. `VITE_CKB_RPC_URL` still overrides it. This supports regular browser RPC requests and keeps signing independent of connection metadata. Treasury setup currently accepts only JoyID on CKB testnet; mainnet creation is not enabled while salary enforcement is deferred. See `TREASURY.md` for the ownership model, future enforcement requirement and verification limits.
