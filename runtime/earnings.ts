import { ccc } from '@ckb-ccc/core'
import { chainMedianTime, decodeReserve, reserveCapacity, reserveClock, reserveScripts, transitionReserve, verifyReserveDeployment } from '../src/enforcedTreasury.ts'
import type { ReserveDeployment, ReserveState } from '../src/enforcedTreasury.ts'
import type { TreasuryRecipient } from '../src/treasuryRecipient.ts'

export interface VerifiedEarnings {
  treasury: string; owner: string; entitled: bigint; released: bigint
  recipient: TreasuryRecipient; anchor: string; blockHash: string; chainTime: bigint
  paymentUnit?: bigint
}

// Normal-plan top-ups cannot reduce earned income, so projecting an older
// confirmed state excludes new deposits conservatively. Before the funding
// minimum is met, count only confirmed credit: a top-up can stop fallback and
// replace its clock, making speculative fallback advances unsafe.
export function projectEarnings(state: ReserveState, now: bigint) {
  let projected = state
  if (state.flow.funded) {
    for (let batch = 0; batch < 64; batch++) {
      const clock = reserveClock(projected)
      if (!clock || clock.through + clock.interval > now || !projected.flow.balance) break
      projected = transitionReserve(projected, {kind:'accrue',steps:4096}, now)
      if (batch === 63 && projected.flow.balance > 0n && reserveClock(projected)!.through + BigInt(projected.plan.interval) <= now) throw new Error('Earning catch-up limit reached; settle treasury batches first.')
    }
  }
  return { entitled: projected.flow.released + projected.flow.credit, projected }
}

export async function verifyEarnings(client: ccc.Client, deployment: ReserveDeployment, live: ccc.Cell, beneficiary: ccc.Script): Promise<VerifiedEarnings> {
  await verifyReserveDeployment(client,deployment)
  const type = live.cellOutput.type
  if (!type || type.codeHash !== deployment.codeHash || type.hashType !== 'data1' || type.args.length !== 130) throw new Error('Use an enforced treasury for salary advances.')
  const latest = decodeReserve(live.outputData), expected = reserveScripts(deployment,latest.owner,`0x${type.args.slice(66)}`)
  if (!type.eq(expected.type) || !live.cellOutput.lock.eq(expected.lock) || latest.beneficiary !== beneficiary.hash()) throw new Error('Earning identity or beneficiary mismatch.')
  const tip = await client.getTipHeader()
  let cell = live
  for (let depth=0;depth<64;depth++) {
    const state = decodeReserve(cell.outputData)
    if (!cell.cellOutput.type?.eq(type) || !cell.cellOutput.lock.eq(expected.lock) || cell.cellOutput.capacity !== reserveCapacity(state) || state.owner !== latest.owner || state.beneficiary !== latest.beneficiary || state.floor !== latest.floor || JSON.stringify(state.plan)!==JSON.stringify(latest.plan)) throw new Error('Earning policy continuity failed.')
    const tx = await client.getTransactionNoCache(cell.outPoint.txHash)
    if (tx?.status !== 'committed' || !tx.blockHash || tx.transaction.inputs.length>256) throw new Error('Earning state is not committed.')
    const output = tx.transaction.outputs[Number(cell.outPoint.index)]
    if (!output || !output.eq(cell.cellOutput) || tx.transaction.outputsData[Number(cell.outPoint.index)] !== cell.outputData) throw new Error('Earning state does not match its transaction.')
    const header = await client.getHeaderByHash(tx.blockHash)
    if (!header || (await client.getHeaderByNumberNoCache(header.number))?.hash !== tx.blockHash) throw new Error('Earning state is not on the canonical chain.')
    if (tip.number-header.number >= 5n) {
      const now = await chainMedianTime(client)
      if (now < state.flow.lastEvent) throw new Error('Chain time moved behind the confirmed earning state.')
      return {treasury:type.hash(),owner:state.owner,entitled:projectEarnings(state,now).entitled,released:state.flow.released,recipient:state.plan.recipient ?? {mode:'tap'},anchor:`${cell.outPoint.txHash}:${cell.outPoint.index}`,blockHash:tx.blockHash,chainTime:now,paymentUnit:state.flow.funded&&!state.plan.savings?BigInt(state.plan.payment):1n}
    }
    const inputs = await Promise.all(tx.transaction.inputs.map(input=>client.getCell(input.previousOutput)))
    const previous = inputs.filter((input):input is ccc.Cell=>Boolean(input?.cellOutput.type?.eq(type)))
    if (previous.length!==1) throw new Error('Treasury funding needs six confirmations before advances begin.')
    cell=previous[0]
  }
  throw new Error('No confirmed earning ancestor was found.')
}

export async function findEarningState(client: ccc.Client, deployment: ReserveDeployment, treasury: string) {
  if (!/^0x[0-9a-f]{64}$/.test(treasury)) throw new Error('Invalid treasury identity.')
  const prefix=ccc.Script.from({codeHash:deployment.codeHash,hashType:'data1',args:'0x'})
  let count=0
  for await (const cell of client.findCellsOnChain({script:prefix,scriptType:'type',scriptSearchMode:'prefix',withData:true})) {
    if(++count>500)throw new Error('Earning scan limit reached.')
    if(cell.cellOutput.type?.hash()===treasury)return cell
  }
  throw new Error('The enforced treasury is unavailable.')
}
