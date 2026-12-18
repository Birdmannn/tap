# Shared recipient-node RPC

The HTTPS endpoint is `https://api.thetaprotocol.xyz/fiber/recipient`. It forwards
single JSON-RPC requests to the existing recipient node on `127.0.0.1:8237`.
This is direct node access, independent of Tap's JoyID accounts. All callers share
the recipient node's balance and payment/invoice history. It does not create a
separate account or spending allowance.

Authentication is checked at a separate loopback gateway using signed Biscuit
bearer tokens. The node's private RPC, signing keys and funding keys are not
published. The gateway runs as `tap-rpc`, cannot read the node databases/keys, and
checks the expected node identity and CKB testnet genesis before listening.

The shared credential permits only the methods listed in `auth.mjs`: node info,
channel balance reads, payment sending/status/routing, and invoice creation,
parsing/status/cancellation/settlement. It does not allow channel management,
backups, peer management or developer RPCs. A token grants access to the existing
node's funds; there is no per-payment or cumulative spending limit.

Use the credential on your project backend. Browser-origin requests and JSON-RPC
batches/notifications are rejected. Requests need `Content-Type: application/json`
and `Authorization: Bearer <token>`. Use the private connection JSON's URL, token,
network, public key, expiry and example request. Do not put this JSON in Git or
frontend environment variables. No JoyID or Neuron wallet login is required.

The initial credential expires 30 days after issuance. Its root signing key is
`/etc/tap-recipient-rpc/issuer-private.key` (root-only), and the gateway's public
configuration/revocation allowlist is `/etc/tap-recipient-rpc/access.json`.

To revoke access immediately, use SSM as root and remove the credential's entry
from `enabledCredentials` in `access.json`, preserving valid JSON and file
permissions. The file is read on every request, so no node restart is needed.
An empty array disables all shared credentials. To rotate the root and issue a
replacement, first stop `tap-recipient-rpc`, securely archive the existing issuer
files/connection JSON, then run `issue.mjs` with new empty output paths and restart
the gateway. Never rotate or replace Fiber's node/funding keys for this purpose.

The Nginx location permits POST only, applies a five-request/second limit per IP
with a burst of 15, and never automatically retries the upstream. Requests are
limited to 64 KiB and responses to 2 MB. An uncertain send must be reconciled
through `get_payment`/`list_payments` before creating a replacement payment.

Install and test this isolated server dependency:

```sh
npm ci --prefix deploy/aws/fiber-rpc-access --ignore-scripts
node --experimental-wasm-modules --test deploy/aws/fiber-rpc-access/server.test.mjs
```

The gateway service is `tap-recipient-rpc.service`. RPC remains private on port
8237; the authenticated gateway remains private on port 8239. Nginx is the only
public entry point on 443. Authenticated tests can create/cancel invoices and use
Fiber's `dry_run` option to check a payment route without transferring funds.
