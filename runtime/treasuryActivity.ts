import {ccc} from '@ckb-ccc/core'
import {chainMedianTime,decodeReserve,reserveCapacity,reserveClock,reserveScripts} from '../src/enforcedTreasury.ts'
import {fallbackPaymentForBalance,paymentForBalance} from '../src/treasuryFlow.ts'
import type {TreasuryActivity} from '../src/treasuryActivity.ts'
import type {TreasurySetup} from './treasurySetup.ts'
import {projectEarnings} from './earnings.ts'

export async function walletTreasuryActivity(setup:TreasurySetup,owner:string):Promise<TreasuryActivity[]> {
  const allowed=new Set(setup.ledger.db.prepare('SELECT treasury FROM treasury_setups WHERE owner=?').all(owner).map(row=>row.treasury as string))
  if(!allowed.size)return []
  const now=await chainMedianTime(setup.client),updatedAt=Date.now(),activities:TreasuryActivity[]=[]
  const prefix=ccc.Script.from({codeHash:setup.deployment.codeHash,hashType:'data1',args:'0x'})
  let count=0
  for await(const cell of setup.client.findCellsOnChain({script:prefix,scriptType:'type',scriptSearchMode:'prefix',withData:true})){
    if(++count>500)throw new Error('Treasury activity scan limit reached.')
    const type=cell.cellOutput.type,treasury=type?.hash()
    if(!type||!treasury||!allowed.has(treasury))continue
    const state=decodeReserve(cell.outputData)
    const expected=reserveScripts(setup.deployment,state.owner,`0x${type.args.slice(66)}`)
    if(state.owner!==owner||!type.eq(expected.type)||!cell.cellOutput.lock.eq(expected.lock)||cell.cellOutput.capacity!==reserveCapacity(state))throw new Error('Treasury activity identity or accounting mismatch.')
    // Project earned intervals even between batched on-chain reimbursements.
    // A just-committed event can be ahead of the current median window.
    const projected=projectEarnings(state,now<state.flow.lastEvent?state.flow.lastEvent:now).projected
    const clock=reserveClock(projected),active=Boolean(clock&&now>=clock.through&&projected.flow.balance>0n)
    const summary=setup.ledger.deliverySummary(treasury,owner,state.flow.released)
    const totalDeposited=state.flow.balance+state.flow.credit+state.flow.released
    if(summary.principal>totalDeposited)throw new Error('Payout history exceeds treasury deposits; reconcile activity.')
    activities.push({treasury,owner,stateRef:`${cell.outPoint.txHash}:${cell.outPoint.index}`,updatedAt,active,phase:projected.flow.funded?'salary':active?'fallback':'waiting',
      payment:String(active?(clock!.normal?paymentForBalance(projected.plan,projected.flow.balance):fallbackPaymentForBalance(projected.plan,projected.flow.balance)):0n),
      interval:Number(clock?.interval??BigInt(state.plan.interval)),totalDeposited:String(totalDeposited),remaining:String(totalDeposited-summary.principal),
      remainingSalary:String(projected.flow.balance),totalSiphoned:String(summary.principal),rewards:'0'})
  }
  return activities
}
