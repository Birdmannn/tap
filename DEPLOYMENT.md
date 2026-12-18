# Tap deployment plan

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

The current repo can be staged on testnet after adding the Linux Fiber service, systemd units, EBS backup/restore, TLS/DNS, and a production environment file. It should not be presented as a mainnet financial service yet: the repository itself records that the contract is testnet-only, independent review is outstanding, and the complete funded salary/reimbursement round trip still needs verification.

The selected deployment account is the authenticated `default` profile in `eu-north-1`. Its current IAM user cannot inspect or provision EC2, Route 53 or billing, so an account administrator must grant deployment permissions or provide a separate deployer role. The first deployment target is testnet staging with `app.thetaprotocol.xyz` and `api.thetaprotocol.xyz`. If CloudFront is used, its ACM certificate must be created in `us-east-1`, even though the EC2 resources remain in `eu-north-1`.

The deployer needs permission to create and inspect EC2/VPC/security-group/EBS resources, attach an SSM instance profile, allocate an Elastic IP, create or update the required S3/CloudFront/ACM resources, and manage the two DNS records. `iam:PassRole` should be limited to the dedicated SSM instance role. Billing/Cost Explorer permission is optional for deployment but required to verify AWS credits. Do not grant the application runtime IAM permissions or put AWS credentials on the EC2 host.

The first IAM bootstrap can be done in the AWS console: create `TapEc2SsmRole` trusted by `ec2.amazonaws.com`, attach `AmazonSSMManagedEC2InstanceCore`, and grant the `mugiwara` deployer `iam:PassRole` only on `arn:aws:iam::235178188696:role/TapEc2SsmRole`. This lets the host register with Systems Manager without opening SSH or storing an AWS access key on the host.
