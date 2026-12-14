# Tap reserve deployment — CKB testnet

The shared **TAPRES02** reserve binary is deployed. One binary serves both the treasury reserve lock (32-byte args) and unique treasury state type (64-byte args). `tap-policy` is a linked Rust library, not a separately deployed contract. New treasuries reuse this binary.

- Transaction: [0x010b668cd2eee637de7e5364b91cc93b387a0ff6d681e2148868afaad3e886bd](https://pudge.explorer.nervos.org/transaction/0x010b668cd2eee637de7e5364b91cc93b387a0ff6d681e2148868afaad3e886bd)
- Code-cell output index: **0**
- Code hash: `0x647c26d15d6f8a162af7a5a138bfe4f10c5d1d83512f29dde100bcbd5a8c3d73`
- Script hash type: **data1**
- Block: **23379551**
- Confirmations at receipt verification: **15**
- Binary size: **54,160 bytes**
- Code-cell capacity: **54221 testnet CKB**
- Deployment fee: **0.0054624 CKB**
- Contract source commit: `82b23f83cf3e1d263f9f16412143c4c785902875`

The fee wallet received 100,000 free testnet CKB from the official Nervos faucet; the deployment returned 45,778.9945376 CKB as change. No mainnet funds were used. The private fee key and signed recovery records remain in ignored local files.

The deployed bytes were read back from the live code cell and matched against the compiled binary after at least six canonical-chain confirmations. All **17 Rust/CKB-VM tests** passed before broadcast, and the operator doctor verified this deployment and the Fiber/CKB network match afterward.

Machine-readable configuration: [deployment.testnet.json](deployment.testnet.json). Verification receipt: [deployment.testnet.receipt.json](deployment.testnet.receipt.json).

Local public deployment variables and the runtime manifest are configured. Browser storage mode is retained; existing browser treasuries are still previews. A real treasury requires chain mode and JoyID approval of a new setup. The Fiber node currently has zero channels; this deployment does not establish channel liquidity or prove a complete salary/payment round trip. See [ENFORCEMENT.md](../ENFORCEMENT.md) for setup and remaining verification.
