import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { ccc } from '@ckb-ccc/core'

async function main() {
  const action = process.argv[2] || 'estimate', binary = new Uint8Array(await readFile('contracts/artifacts/tap-reserve'))
  const codeHash = ccc.hashCkb(binary), client = new ccc.ClientPublicTestnet({ url: process.env.TAP_CKB_RPC_URL || 'https://testnet.ckb.dev/', fallbacks: [] })
  const key = process.env.TAP_OPERATOR_FEE_PRIVATE_KEY || (await readFile(process.env.TAP_OPERATOR_FEE_KEY_FILE || '.tap-runtime/fee.key', 'utf8')).trim()
  const signer = new ccc.SignerCkbPrivateKey(client, key), owner = await signer.getRecommendedAddressObj()
  const storage = BigInt(ccc.CellOutput.from({ lock: owner.script, capacity: 0n }).occupiedSize + binary.length) * 100_000_000n
  await mkdir('.tap-runtime', { recursive: true, mode: 0o700 })
  if (action === 'estimate') { console.log(JSON.stringify({ network: 'testnet', codeHash, bytes: binary.length, codeStorageCKB: ccc.fixedPointToString(storage), feeWallet: owner.toString(), broadcast: false }, null, 2)); return }
  if (action === 'prepare') {
    const tx = ccc.Transaction.from({ outputs: [{ lock: owner.script, capacity: storage }], outputsData: [ccc.hexFrom(binary)] })
    await tx.completeInputsByCapacity(signer); await tx.completeFeeBy(signer, undefined, undefined, { maxFeeRate: 10_000 })
    const prepared = await signer.prepareTransaction(tx)
    const review = { network: 'testnet', codeHash, storage: String(storage), fee: String(await prepared.getFee(client)), address: owner.toString(), transaction: JSON.parse(prepared.stringify()) }
    await writeFile('.tap-runtime/deployment-review.json', JSON.stringify(review, null, 2), { mode: 0o600 })
    console.log('Prepared .tap-runtime/deployment-review.json. No signature or broadcast was requested.'); return
  }
  if (action === 'broadcast') {
    let signed: ccc.Transaction
    const saved = await readFile('.tap-runtime/deployment-signed.json', 'utf8').then(JSON.parse, () => undefined)
    if (saved) {
      signed = ccc.Transaction.from(saved.transaction)
      if (signed.hash() !== saved.hash || ccc.hashCkb(signed.outputsData[0]) !== codeHash) throw new Error('Saved deployment does not match the reviewed binary.')
    } else {
      const review = JSON.parse(await readFile('.tap-runtime/deployment-review.json', 'utf8')), tx = ccc.Transaction.from(review.transaction)
      if (review.network !== 'testnet' || review.address !== owner.toString() || review.codeHash !== codeHash || tx.outputs[0].capacity !== storage || ccc.hashCkb(tx.outputsData[0]) !== codeHash || tx.outputs.some(o => !o.lock.eq(owner.script) || o.type)) throw new Error('Deployment review changed.')
      if (await tx.getFee(client) > 100_000_000n) throw new Error('Deployment fee exceeds one CKB.')
      for (const input of tx.inputs) if (!(await input.getCell(client)).cellOutput.lock.eq(owner.script)) throw new Error('Deployment can spend only the operator fee wallet.')
      const expectedHash = tx.hash()
      signed = await signer.signTransaction(tx)
      if (signed.hash() !== expectedHash) throw new Error('Signing changed the reviewed deployment.')
      await writeFile('.tap-runtime/deployment-signed.json', JSON.stringify({ hash: signed.hash(), transaction: JSON.parse(signed.stringify()) }), { flag: 'wx', mode: 0o600 })
    }
    console.log(await client.sendTransaction(signed, 'passthrough', { maxFeeRate: 10_000 })); return
  }
  if (action === 'check') {
    const saved = JSON.parse(await readFile('.tap-runtime/deployment-signed.json', 'utf8')), tx = await client.getTransactionNoCache(saved.hash)
    if (tx?.status !== 'committed' || !tx.blockHash) throw new Error('Deployment is not committed; preserve the signed record.')
    const header = await client.getHeaderByHash(tx.blockHash), tip = await client.getTipHeader()
    if (!header || tip.number - header.number < 5n || (await client.getHeaderByNumberNoCache(header.number))?.hash !== tx.blockHash) throw new Error('Wait for six canonical-chain confirmations.')
    const outPoint = { txHash: saved.hash, index: 0 }, cell = await client.getCellLiveNoCache(outPoint, true)
    if (!cell || ccc.hashCkb(cell.outputData) !== codeHash) throw new Error('Live deployment does not match the local contract binary.')
    const manifest = { network: 'testnet', codeHash, outPoint }
    await writeFile('contracts/deployment.testnet.json', JSON.stringify(manifest, null, 2) + '\n')
    console.log('Verified contracts/deployment.testnet.json. Configure this exact deployment in Tap.'); return
  }
  throw new Error('Use estimate, prepare, broadcast, or check.')
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Deployment failed.'); process.exitCode = 1 })
