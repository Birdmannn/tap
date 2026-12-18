# Tap testnet deployment

## Live deployment

Tap is live at **https://app.thetaprotocol.xyz**, with the API at
**https://api.thetaprotocol.xyz**, on CKB testnet. Both existing Fiber nodes and the
payment ledger were migrated to the AWS host on 18 December 2026. The original
funding address and node public keys were preserved. All 12 channel IDs, balances
and latest commitment hashes on each node matched the stopped snapshot before
payouts resumed. The nodes reconnected successfully, ledger integrity and all 40
table counts passed, and the contract deployment was verified against testnet.

The API, salary worker, CKB transport and both nodes run as systemd services. No
local node or local API/worker is required for the hosted app. The local node
directories are frozen historical copies; the development launchers now refuse
to restart them when `.tap-runtime/migrated-to-aws.json` exists. Restoring those
copies after the hosted nodes advance can invalidate channel commitments.

HTTPS is active for both hostnames, with automated renewal. The first certificate
expires on 18 March 2027. Public SPA routes, browser rendering on desktop/mobile,
the browser-to-API request, accepted/rejected CORS origins, private RPC listeners
and service health were checked. User-signed JoyID wallet/payment flows on the
new origin still need a user browser test. Sign in with the same JoyID wallet to
access the existing treasuries; browser login sessions do not move across origins.

AWS is suitable for hosting Tap. The first deployment should be a testnet staging environment. The current enforced treasury contract is testnet-only, and `src/enforcedTreasury.ts` rejects a mainnet client. Mainnet needs a separately deployed and reviewed contract, updated network configuration, watchtower/backup operations, and a complete live salary/reimbursement verification.

## Recommended AWS layout

Use one persistent Linux EC2 instance for the first staging deployment:

```text
browser
  │ HTTPS
  ├── static Tap build (S3 + CloudFront, or Caddy on EC2)
  └── https://api.thetaprotocol.xyz
         │ private/local HTTP
         ├── Tap API :8229
         ├── Tap worker
         └── Fiber RPC :8227

Fiber P2P :8228 ── public TCP ── other Fiber nodes
```

The Fiber RPC must stay private. Only the Fiber P2P port should be reachable from the internet, plus HTTPS for the public API or reverse proxy. The API should accept requests only from the deployed web origin. Do not expose CKB keys, Fiber RPC credentials, SQLite, or the operator wallet files to the browser.

For staging, use an encrypted gp3 EBS volume for the Fiber data directory and `.tap-runtime/payments.sqlite`, with automated snapshots and a tested restore procedure. Use an Elastic IP or stable DNS for the Fiber peer address. Manage the instance through Systems Manager rather than opening SSH to the world. Require IMDSv2 and encrypt the volume.

Start with an ARM64 Graviton instance only after verifying the official Fiber Linux ARM64 binary. If that binary is unavailable, use an x86_64 instance. A small burstable instance is enough for a low-volume testnet node, but Fiber channel count, routing traffic, CKB RPC latency and SQLite work should be monitored before sizing production. Disable unlimited CPU-credit mode on burstable instances unless its cost is intentional.

## Services on the EC2 host

Run these as separate systemd services with a dedicated non-root user:

- Fiber node, with its data directory on EBS, RPC bound to `127.0.0.1:8227`, and P2P listening/announcing on `8228`.
- `runtime/cli.ts watch`, which owns salary verification, reserve maintenance, liquidity, reimbursements and recovery.
- `runtime/depositApi.ts`, bound to `127.0.0.1:8229` and reverse-proxied over HTTPS.
- Caddy or Nginx for TLS, API proxying and security headers if the frontend is served from the same host.

The checked-in `scripts/fiber-local.mjs` is a macOS arm64 development helper. It is not the production Linux launcher. Production must install a pinned official Linux Fiber release, verify its checksum, write a locked-down config, and preserve the node directory across restarts.

## Frontend hosting

Build the frontend with the production values embedded:

```sh
VITE_CKB_NETWORK=testnet
VITE_TAP_API_URL=https://api.thetaprotocol.xyz
VITE_TAP_RESERVE_CODE_HASH=...
VITE_TAP_RESERVE_TX_HASH=...
VITE_TAP_RESERVE_OUTPUT_INDEX=0
VITE_TAP_FIBER_FUNDING_ADDRESS=ckt1...
npm run build
```

S3 + CloudFront is a good static host. Configure SPA fallback so `/wallet` and `/wallet/setup` return `index.html`, serve HTTPS, and allow JoyID popup windows. For this deployment, use `app.thetaprotocol.xyz` for the frontend and `api.thetaprotocol.xyz` for the API. Set `TAP_ORIGIN=https://app.thetaprotocol.xyz` exactly and configure the API’s CORS policy for that origin only.

## Runtime secrets and durable files

Keep these on the private EC2 volume or in a secrets manager, never in `VITE_` variables, Git, AMIs, logs or browser storage:

- Fiber secret key, password and node config/data directory.
- Operator fee key.
- Separate capital funding key and password.
- Separate payout key.
- Wallet intake master.
- Recipient connection tokens and wallet-operation credentials.
- `.tap-runtime/payments.sqlite` and its recovery records.

Back up the Fiber data directory, password, channel database and SQLite ledger together. A key alone does not recover channel state. Test restore on an isolated instance before relying on it.

## AWS security groups

- TCP 443: public, restricted by the reverse proxy and application origin policy.
- TCP 8228: public Fiber P2P; restrict source only if the chosen Fiber topology permits it.
- TCP 8227, 8229, SQLite and all key paths: private/no public ingress.
- SSH: closed; use SSM. If a temporary break-glass rule is required, restrict it to one administrator IP and remove it afterward.

## Current launch boundary

The testnet deployment includes the Linux Fiber services, systemd units, snapshot scheduling, TLS/DNS and a production environment file. It should not be presented as a mainnet financial service: the contract is testnet-only, independent review and a tested backup restore remain outstanding, and the complete funded salary/reimbursement round trip needs separate verification.

The selected deployment account is `235178188696`, accessed through the `tap-root` profile. STS reports an assumed `AccountFullAccessRole` session rather than a literal root principal. The deployment uses `eu-north-1`; EC2 reads in `us-east-1` were explicitly denied by an Organizations policy. The first deployment target is testnet staging with `app.thetaprotocol.xyz` and `api.thetaprotocol.xyz`. If CloudFront is used, its ACM certificate must be created in `us-east-1`, even though the EC2 resources remain in `eu-north-1`.

The deployer needs permission to create and inspect EC2/VPC/security-group/EBS resources, attach an SSM instance profile, allocate an Elastic IP, create or update the required S3/CloudFront/ACM resources, and manage the two DNS records. `iam:PassRole` should be limited to the dedicated SSM instance role. Billing/Cost Explorer permission is optional for deployment but required to verify AWS credits. Do not grant the application runtime IAM permissions or put AWS credentials on the EC2 host.

The deployed host uses the existing `EC2-SSM-Role` instance profile and is online in Systems Manager. Its source-download policy permits `s3:GetObject` only on the deployment artifact. No administrator credentials are installed on the host.

## Provisioned staging host (18 December 2026)

- EC2 instance: `i-04e7dc09f1011c720`, Amazon Linux 2023, `eu-north-1`.
- Instance type: `t3.small` (2 vCPU, 2 GiB); AWS rejected `t3.medium` because the account requires a free-tier eligible type. CPU credits are set to `standard`.
- Elastic IP: `51.21.14.251`.
- Persistent root volume: 100 GiB encrypted gp3, retained on termination.
- Security group: `sg-02343ad7e3d69e09b`; only TCP 80, 443 and Fiber P2P 8228 have public ingress. IMDSv2 is required; SSH and RPC have no ingress rules.
- Node `v22.24.0` installed with its published SHA-256 checked; `npm ci` and `npm run build` passed on the host.
- Official Linux x86_64 portable Fiber `v0.10.1` installed at `/opt/tap/bin/fnn`; archive SHA-256: `a60206ba5f7056ba939cb889c9468f9892f9279c4e735ff3cdd555a692586bd7`.
- Application source: `/opt/tap/app`. Private, encrypted S3 source artifact: `s3://tap-testnet-deploy-235178188696-eun1/tap-source-staging-v2.tar.gz`. Environment files, keys, local node state and payment ledger are excluded.

The production frontend has been built with `https://api.thetaprotocol.xyz` and the existing verified funding address. Systemd definitions for the API, worker, both Fiber nodes and CKB RPC transport are installed and enabled. The transport is running and has successfully read the testnet chain tip. Nginx serves the compiled frontend and reverse-proxies the API over HTTPS; Certbot 5.12.1 handles certificate renewal. See [deploy/aws/README.md](deploy/aws/README.md) for the deployment scripts and service definitions.

The encrypted state transfer was authenticated and imported before node startup. Fiber units require `state-imported`; the API and worker require `migration.complete`, which was created only after the identity, channel, balance and contract checks passed. All four processes were observed running with zero restarts after activation. The ledger retained both registered treasuries and the existing payment history.

Daily encrypted EBS snapshots are configured through DLM policy `policy-0dab19afba2cce566`, targeting the `TapBackup=testnet-staging` volume tag, with seven snapshots retained. The new DLM role trust is restricted to this account and policy ARN. These are disk snapshots, not a tested application restore. The separate stopped migration checkpoint `snap-0b3adeeb3dd256e8c` completed successfully. Keep it as a historical recovery checkpoint; never restart an old channel snapshot after the current node has advanced.

Existing treasury policies refer to the current operator funding identity. Preserve that identity, Fiber channel database and Tap ledger during every future migration; copying only keys or starting two live copies can lose or fork channel state. Pause writes and processes for a consistent snapshot, retain a protected backup, transfer encrypted state, and start only one copy. The recipient test node now runs on the same VPS with its original identity; its RPC/P2P listeners remain loopback-only on 8237/8238. The operator-approved recipient adapter uses that private connection.

DNS uses `dns1.registrar-servers.com` and `dns2.registrar-servers.com`. Both `app.thetaprotocol.xyz` and `api.thetaprotocol.xyz` now resolve to `51.21.14.251`, independently checked after the records were added at the registrar. The apex domain remains under its existing registrar configuration.

## Operating the deployed services

Connect through SSM, without opening SSH:

```sh
aws ssm start-session --profile tap-root --region eu-north-1 --target i-04e7dc09f1011c720
```

On the VPS:

```sh
sudo systemctl status tap-api tap-worker tap-fiber@tap-testnet tap-fiber@recipient-testnet tap-ckb-rpc
sudo journalctl -u tap-api -u tap-worker --since '-10 minutes'
sudo systemctl list-timers tap-cert-renew.timer
```

Application source is `/opt/tap/app`, compiled static files are `/var/www/tap`,
durable state is `/var/lib/tap/runtime` and `/var/lib/tap/nodes`, and the protected
runtime environment is `/var/lib/tap/runtime/runtime.env`. `.tap-runtime` and
`.fiber` in the application directory are links to the durable locations. Never
replace those directories with a source release or use the source artifact as a
channel-state restore. The frontend has no runtime secrets.

Local operational metadata, including both public keys and funding addresses,
is in the ignored `.tap-runtime/aws-hosted-node-details.json`. Private keys and
passwords are not included in that metadata file. Never paste runtime secrets
into SSM commands or their logged output.

## Authenticated access for another project

The recipient node has an authenticated HTTPS RPC endpoint at
`https://api.thetaprotocol.xyz/fiber/recipient`, independent of Tap/JoyID login.
The original RPC stays private at `127.0.0.1:8237`. A separate loopback gateway on
8239 verifies scoped Biscuit bearer credentials before forwarding allowed calls.
No Fiber node, payment worker or existing wallet API restart was required.

The gateway service is `tap-recipient-rpc.service`. Configuration and the
revocation allowlist are `/etc/tap-recipient-rpc/access.json`; the issuer private
key is root-only at `/etc/tap-recipient-rpc/issuer-private.key`. The gateway runs
as a separate `tap-rpc` user and cannot read the node keys or databases.

The initial shareable connection file is `.tap-runtime/friend-node-access.json`
on the local machine, with mode 0600. It includes the RPC URL, node public key,
network, scoped bearer token, allowed methods and expiry of 17 January 2027.
This file is a secret: it permits spending from the existing recipient node's
balance and reading its payment history. No separate per-project balance or
spending limit is created. Use it from a backend, not a public frontend bundle.

An encrypted export delivered the credential without logging its plaintext.
Live HTTPS verification covered missing/invalid credentials, node identity,
reading the 12 existing channels, rejecting node administration, generating and
cancelling a receiving invoice, and a successful payment dry run. The dry run
created no payment session. Eleven gateway authentication/forwarding checks
passed both locally and on the VPS. Actual external-project transfers have not
been initiated as part of this setup.

See [the shared RPC runbook](deploy/aws/fiber-rpc-access/README.md) for exact
permissions, revocation and rotation. A backend example is provided at
`deploy/aws/fiber-rpc-access/example-client.mjs`.
