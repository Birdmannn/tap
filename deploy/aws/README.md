# AWS testnet deployment

See [DEPLOYMENT.md](../../DEPLOYMENT.md) for the instance, IP and launch status.

`install-host.sh` installs service definitions, private durable directory links and
HTTP ACME challenge handling. It does not start payment services. Nginx serves only
the compiled frontend at `/var/www/tap`; it never serves the application directory.
Install `nginx-https.conf` only after obtaining the `tap-testnet` certificate for
both `app.thetaprotocol.xyz` and `api.thetaprotocol.xyz`. `activate-https.sh` verifies
both DNS records, obtains the certificate with the webroot challenge, installs the
TLS configuration and enables automatic renewal.

The existing operator node, recipient test node and ledger must be stopped together
for migration. Back up both entire node directories, `.env.runtime.local` and the
runtime database/keys. Both nodes must keep their original key, password and latest
channel store. Never start a stale local copy after the AWS copy has run.

Transfer the state using an AES-256-GCM envelope whose random key is encrypted with
the destination host's RSA-OAEP SHA-256 public key. Store only encrypted envelopes
in the private S3 artifact. `decrypt-state.mjs` authenticates the envelope before
writing any plaintext. Neither wallet keys nor passwords belong in SSM parameters,
command output, the frontend build or Git.

After import, run `configure-migrated-state.mjs`, verify ledger integrity/table
counts, and create `/var/lib/tap/runtime/state-imported`. Start the CKB transport
and both Fiber services, verify both original public keys and all channel IDs and
balances, then run `npm run runtime:doctor` with the migrated environment. Start
the API and worker only after those checks pass and
`/var/lib/tap/runtime/migration.complete` has been created. Confirm CORS accepts the deployed
origin and rejects other origins. Enable the services for reboot recovery.

The recipient test node stays private on ports 8237/8238; it is hosted alongside
Tap only to preserve the current operator-approved test adapter. Its original
public key and funds remain unchanged. This is hosted custody of that test node,
not permission to connect arbitrary external users' private RPC endpoints.

If import fails before the VPS nodes start, restore local services from the exact
stopped snapshot. Once VPS nodes have started, stop them and migrate their latest
state back before any rollback. Starting the pre-migration backup could invalidate
channel commitments. Do not force-close channels as part of this deployment.
