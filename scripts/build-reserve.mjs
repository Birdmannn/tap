import { spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { ccc } from '@ckb-ccc/core'
const result = spawnSync('cargo', ['build', '--locked', '-p', 'tap-reserve', '--release', '--target', 'riscv64imac-unknown-none-elf'], { cwd: new URL('../contracts/', import.meta.url), stdio: 'inherit' })
if (result.status !== 0) process.exit(result.status ?? 1)
const binary = await readFile(new URL('../contracts/target/riscv64imac-unknown-none-elf/release/tap-reserve', import.meta.url))
await mkdir(new URL('../contracts/artifacts/', import.meta.url), { recursive: true })
await writeFile(new URL('../contracts/artifacts/tap-reserve', import.meta.url), binary)
const info = { protocol: 'TAPRES01', network: 'testnet', codeHash: ccc.hashCkb(binary), byteLength: binary.length, deployed: false }
await writeFile(new URL('../contracts/artifacts/build.json', import.meta.url), JSON.stringify(info, null, 2) + '\n')
console.log(JSON.stringify(info, null, 2))
