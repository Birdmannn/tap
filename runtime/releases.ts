import { ccc } from '@ckb-ccc/core'
import { decodeReserve, verifyReserveDeployment } from '../src/enforcedTreasury.ts'
import type { ReserveDeployment } from '../src/enforcedTreasury.ts'
import type { VerifiedRelease } from './ledger.ts'

export async function verifyReleasedSalary(client: ccc.Client, deployment: ReserveDeployment, txHash: ccc.Hex, fundingLock: ccc.Script): Promise<VerifiedRelease> {
  await verifyReserveDeployment(client, deployment)
  const tx = await client.getTransactionNoCache(txHash)
  if (tx?.status !== 'committed' || !tx.blockHash) throw new Error('Salary release is not committed.')
  const header = await client.getHeaderByHash(tx.blockHash), tip = await client.getTipHeader()
  if (!header || tip.number - header.number < 5n || (await client.getHeaderByNumberNoCache(header.number))?.hash !== tx.blockHash) throw new Error('Salary release needs six canonical-chain confirmations.')
  const candidates = tx.transaction.outputs.map((cell, index) => ({ cell, index })).filter(({ cell }) => cell.type?.codeHash === deployment.codeHash && cell.type.hashType === 'data1')
  if (candidates.length !== 1 || tx.transaction.inputs.length > 256) throw new Error('Ambiguous reserve release transaction.')
  const { cell, index } = candidates[0], after = decodeReserve(tx.transaction.outputsData[index])
  if (after.beneficiary !== fundingLock.hash()) throw new Error('Released funds did not belong to this Fiber node wallet.')
  const inputs = await Promise.all(tx.transaction.inputs.map(i => client.getCell(i.previousOutput)))
  if (inputs.some(c => !c)) throw new Error('Cannot resolve all release inputs.')
  const resolved = inputs.filter((c): c is ccc.Cell => c !== undefined)
  const previous = resolved.filter(c => c.cellOutput.type?.eq(cell.type!))
  if (previous.length !== 1) throw new Error('No unique previous reserve state.')
  const before = decodeReserve(previous[0].outputData)
  const amount = after.flow.released - before.flow.released
  if (amount <= 0n || before.owner !== after.owner) throw new Error('This transaction did not release new salary.')
  const sum = (cells: ccc.CellOutput[]) => cells.filter(c => c.lock.eq(fundingLock)).reduce((total, c) => total + c.capacity, 0n)
  if (sum(tx.transaction.outputs) - sum(resolved.map(c => c.cellOutput)) < amount) throw new Error('The Fiber funding wallet did not receive the release.')
  return { id: `${txHash}:${index}`, treasury: cell.type!.hash(), owner: after.owner, amount, recipient: after.plan.recipient }
}
