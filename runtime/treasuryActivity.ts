import {ccc} from '@ckb-ccc/core'
import {chainMedianTime,decodeReserve,reserveCapacity,reserveClock,reserveScripts} from '../src/enforcedTreasury.ts'
import {fallbackPaymentForBalance,paymentForBalance} from '../src/treasuryFlow.ts'
import type {TreasuryActivity} from '../src/treasuryActivity.ts'
import type {TreasurySetup} from './treasurySetup.ts'
import {projectEarnings} from './earnings.ts'

interface ActivitySnapshot {cells:string[];chainTime:string;observedAt:number}

export async function activityChainTime(client:ccc.Client){
  if(!(client instanceof ccc.ClientJsonRpc))return chainMedianTime(client)
  const tip=await client.getTipHeader()
  // The native RPC computes the same 37-block window in one read. This is
  // display-only; reserve/spending verification keeps its existing checks.
  const median=await client.requestor.request('get_block_median_time',[tip.hash])
  if(typeof median!=='string'||!/^0x[0-9a-f]{1,16}$/i.test(median)||BigInt(median)>tip.timestamp)throw new Error('Cannot read the canonical treasury chain time. Tap will retry automatically.')
  return BigInt(median)/1000n
}

async function activitySnapshot(setup:TreasurySetup,owner:string):Promise<ActivitySnapshot>{
  const allowed=new Set(setup.ledger.db.prepare('SELECT treasury FROM treasury_setups WHERE owner=?').all(owner).map(row=>row.treasury as string))
  if(!allowed.size)return {cells:[],chainTime:'0',observedAt:Date.now()}
  const now=await activityChainTime(setup.client),cells:string[]=[]
  const prefix=ccc.Script.from({codeHash:setup.deployment.codeHash,hashType:'data1',args:'0x'})
  let count=0
  for await(const cell of setup.client.findCellsOnChain({script:prefix,scriptType:'type',scriptSearchMode:'prefix',withData:true})){
    if(++count>500)throw new Error('Treasury activity scan limit reached.')
    const type=cell.cellOutput.type,treasury=type?.hash()
    if(!type||!treasury||!allowed.has(treasury))continue
    checkedState(setup,cell,owner)
    cells.push(JSON.stringify(cell,(_,value)=>typeof value==='bigint'?`0x${value.toString(16)}`:value))
  }
  return {cells,chainTime:String(now),observedAt:Date.now()}
}

function checkedState(setup:TreasurySetup,cell:ccc.Cell,owner:string){
  const type=cell.cellOutput.type
  if(!type||type.codeHash!==setup.deployment.codeHash||type.hashType!=='data1'||type.args.length!==130)throw new Error('Treasury activity identity mismatch.')
  const state=decodeReserve(cell.outputData)
  const expected=reserveScripts(setup.deployment,state.owner,`0x${type.args.slice(66)}`)
  if(state.owner!==owner||!type.eq(expected.type)||!cell.cellOutput.lock.eq(expected.lock)||cell.cellOutput.capacity!==reserveCapacity(state))throw new Error('Treasury activity identity or accounting mismatch.')
  return state
}

function snapshotActivity(setup:TreasurySetup,owner:string,snapshot:ActivitySnapshot):TreasuryActivity[]{
  const now=BigInt(snapshot.chainTime),updatedAt=Date.now(),activities:TreasuryActivity[]=[]
  const allowed=new Set(setup.ledger.db.prepare('SELECT treasury FROM treasury_setups WHERE owner=?').all(owner).map(row=>row.treasury as string))
  for(const raw of snapshot.cells){
    const cell=ccc.Cell.from(JSON.parse(raw)),treasury=cell.cellOutput.type!.hash()
    if(!allowed.has(treasury))continue
    const state=checkedState(setup,cell,owner)
    // Project earned intervals even between batched on-chain reimbursements.
    // A just-committed event can be ahead of the current median window.
    const projected=projectEarnings(state,now<state.flow.lastEvent?state.flow.lastEvent:now).projected
    const clock=reserveClock(projected)
    const summary=setup.ledger.deliverySummary(treasury,owner,state.flow.released)
    // Shared-wallet salary arrives as verified ledger credit, not a payment
    // from Tap's node to itself. External spending remains the only delivery
    // eligible for reimbursement; this total is for display alone.
    let siphoned=summary.principal
    if(state.plan.recipient?.mode!=='node'){
      const account=setup.ledger.db.prepare("SELECT entitled,frozen FROM earning_accounts WHERE treasury=? AND owner=? AND public_key=''").get(treasury,owner)
      if(account&&!account.frozen&&BigInt(account.entitled as string)>siphoned)siphoned=BigInt(account.entitled as string)
    }
    const totalDeposited=state.flow.balance+state.flow.credit+state.flow.released
    if(siphoned>totalDeposited)throw new Error('Salary history exceeds treasury deposits; reconcile activity.')
    const remaining=totalDeposited-siphoned
    const available=projected.flow.balance<remaining?projected.flow.balance:remaining
    const active=Boolean(clock&&now>=clock.through&&available>0n)
    activities.push({treasury,owner,stateRef:`${cell.outPoint.txHash}:${cell.outPoint.index}`,updatedAt,chainUpdatedAt:snapshot.observedAt,active,phase:projected.flow.funded?'salary':active?'fallback':'waiting',
      payment:String(active?(clock!.normal?paymentForBalance(projected.plan,available):fallbackPaymentForBalance(projected.plan,available)):0n),
      interval:Number(clock?.interval??BigInt(state.plan.interval)),totalDeposited:String(totalDeposited),remaining:String(remaining),
      remainingSalary:String(available),totalSiphoned:String(siphoned),rewards:'0'})
  }
  return activities
}

export async function walletTreasuryActivity(setup:TreasurySetup,owner:string):Promise<TreasuryActivity[]>{
  return snapshotActivity(setup,owner,await activitySnapshot(setup,owner))
}

// Display-only observations. Never use this cache to authorize salary or spending.
// A slow chain read must not block successful-payment totals or create parallel scans.
export class TreasuryActivityReader {
  private readonly reads=new Map<string,{pending?:Promise<void>;attemptedAt:number;failed:boolean}>()
  constructor(readonly setup:TreasurySetup,private readonly waitMs=1000,private readonly refreshMs=10_000){
    setup.ledger.db.exec('CREATE TABLE IF NOT EXISTS treasury_activity_snapshots(owner TEXT PRIMARY KEY,snapshot TEXT NOT NULL)')
  }
  async read(owner:string){
    const db=this.setup.ledger.db
    if(!db.prepare('SELECT 1 FROM treasury_setups WHERE owner=?').get(owner))return {activities:[]}
    const saved=()=>{const row=db.prepare('SELECT snapshot FROM treasury_activity_snapshots WHERE owner=?').get(owner);return row?JSON.parse(row.snapshot as string) as ActivitySnapshot:undefined}
    let snapshot=saved()
    let entry=this.reads.get(owner)
    if(!entry){entry={attemptedAt:0,failed:false};this.reads.set(owner,entry)}
    if(!entry.pending&&Date.now()-entry.attemptedAt>=this.refreshMs){
      entry.attemptedAt=Date.now()
      const current=entry
      current.pending=activitySnapshot(this.setup,owner).then(next=>{
        db.prepare('INSERT INTO treasury_activity_snapshots VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET snapshot=excluded.snapshot').run(owner,JSON.stringify(next));current.failed=false
      }).catch(()=>{current.failed=true}).finally(()=>{current.pending=undefined})
    }
    if(!snapshot&&entry.pending){
      let timer:ReturnType<typeof setTimeout>|undefined
      try{await Promise.race([entry.pending,new Promise<void>(resolve=>{timer=setTimeout(resolve,this.waitMs)})])}finally{clearTimeout(timer)}
      snapshot=saved()
    }
    if(!snapshot)throw new Error('treasury activity is reconnecting. tap will retry automatically.')
    const delayed=entry.failed||Date.now()-snapshot.observedAt>30_000
    return {activities:snapshotActivity(this.setup,owner,snapshot),...(delayed?{warning:'treasury chain details are delayed. payout totals are still updating while tap reconnects.'}:{})}
  }
}
