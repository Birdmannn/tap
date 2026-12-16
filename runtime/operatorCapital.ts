import {randomUUID} from 'node:crypto'
import {ccc} from '@ckb-ccc/core'
import type {TreasurySetup} from './treasurySetup.ts'
import {capitalTables} from './capitalTables.ts'
import {capitalPolicy} from './capitalPolicy.ts'
import type {CapitalPolicy} from './capitalPolicy.ts'

type Direction='funding-to-payout'|'payout-to-funding'
type Job={id:string;direction:Direction;amount:string;fee_limit:string;source_lock:string;target_lock:string;raw:string|null;hash:string|null;state:string;created_at:number;updated_at:number;last_attempt:number}
type Wallet={lock:ccc.Script;cells:ccc.Cell[];balance:bigint}
const min=(...n:bigint[])=>n.reduce((a,b)=>a<b?a:b)
const testnetGenesis='0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606'

export class OperatorCapital {
  private running=false
  constructor(readonly setup:TreasurySetup,readonly fundingSigner:ccc.Signer,readonly payoutSigner:ccc.Signer,readonly policy:CapitalPolicy=capitalPolicy()){capitalTables(setup.ledger.db)}
  private save(message:string,extra:Record<string,unknown>={}){
    const now=Date.now();this.setup.ledger.db.prepare('INSERT INTO operator_capital_status VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot,checked_at=excluded.checked_at').run(JSON.stringify({message,...extra,checkedAt:now}),now)
    return message
  }
  private async identity(){
    const {client,fiber}=this.setup
    if(client.addressPrefix!=='ckt'||this.fundingSigner.client!==client||this.payoutSigner.client!==client)throw new Error('Operator capital management requires the same testnet client.')
    const [funding,payout,native,genesis,info]=await Promise.all([this.fundingSigner.getRecommendedAddressObj(),this.payoutSigner.getRecommendedAddressObj(),fiber.fundingLock(),client.getHeaderByNumberNoCache(0),fiber.call<{chain_hash:string}>('node_info')])
    if(!genesis||genesis.hash!==testnetGenesis||info.chain_hash!==genesis.hash||!funding.script.eq(native)||payout.script.eq(native))throw new Error('Operator capital wallet identity or network mismatch.')
    return {funding:funding.script,payout:payout.script}
  }
  async wallet(lock:ccc.Script):Promise<Wallet>{
    const {client}=this.setup,tip=await client.getTipHeader(),unique=new Map<string,ccc.Cell>()
    let count=0
    for await(const cell of client.findCellsOnChain({script:lock,scriptType:'lock',scriptSearchMode:'exact',withData:true})){
      if(++count>500)throw new Error('Operator wallet scan limit reached.')
      if(!cell.cellOutput.type&&cell.outputData==='0x'&&cell.cellOutput.lock.eq(lock))unique.set(`${cell.outPoint.txHash}:${cell.outPoint.index}`,cell)
    }
    const candidates=[...unique.values()]
    const cells:ccc.Cell[]=[]
    for(let i=0;i<candidates.length;i+=4){
      const batch=await Promise.all(candidates.slice(i,i+4).map(async cell=>{
        const parent=await client.getTransactionNoCache(cell.outPoint.txHash),header=parent?.status==='committed'&&parent.blockHash?await client.getHeaderByHash(parent.blockHash):undefined
        if(!header||tip.number-header.number<5n||(await client.getHeaderByNumberNoCache(header.number))?.hash!==parent!.blockHash)return
        const output=parent!.transaction.outputs[Number(cell.outPoint.index)]
        if(parent!.transaction.hash()!==cell.outPoint.txHash||!output?.eq(cell.cellOutput)||parent!.transaction.outputsData[Number(cell.outPoint.index)]!==cell.outputData)return
        const live=await client.getCellLiveNoCache(cell.outPoint,true)
        if(!live||live.cellOutput.type||live.outputData!=='0x'||!live.cellOutput.lock.eq(lock)||live.cellOutput.capacity!==cell.cellOutput.capacity)return
        return live
      }));cells.push(...batch.filter((c):c is ccc.Cell=>Boolean(c)))
    }
    return {lock,cells,balance:cells.reduce((n,c)=>n+c.cellOutput.capacity,0n)}
  }
  private busy(direction?:Direction){
    const db=this.setup.ledger.db
    const checks=[['wallet_withdrawals',"status NOT IN ('done','cancelled')"],['liquidity_channel_jobs',"state IN ('opening','pending','unknown')"],['recipient_channels',"state IN ('opening','channel-pending','unknown')"],['node_funding_jobs',"state IN ('opening','pending','unknown')"],['channel_migrations',"phase NOT IN ('done','failed')"],['channel_recycling',"state<>'done'"]]
    return checks.some(([table,where])=>!(table==='wallet_withdrawals'&&direction==='funding-to-payout')&&db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(table)&&db.prepare(`SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`).get())
  }
  private recentSpend(){
    const since=Date.now()-86400_000
    return this.setup.ledger.db.prepare("SELECT amount FROM operator_capital_jobs WHERE state<>'failed' AND (created_at>=? OR updated_at>=? OR state<>'done')").all(since,since).reduce((n,r)=>n+BigInt(r.amount as string),0n)
  }
  private validate(job:Job,tx:ccc.Transaction,locks:{funding:ccc.Script;payout:ccc.Script}){
    if(!['funding-to-payout','payout-to-funding'].includes(job.direction))throw new Error('Unknown capital transfer direction.')
    const from=job.direction==='funding-to-payout'?locks.funding:locks.payout,to=job.direction==='funding-to-payout'?locks.payout:locks.funding
    if(!from.eq(ccc.Script.from(JSON.parse(job.source_lock)))||!to.eq(ccc.Script.from(JSON.parse(job.target_lock)))||tx.hash()!==job.hash||tx.inputs.length===0||new Set(tx.inputs.map(i=>`${i.previousOutput.txHash}:${i.previousOutput.index}`)).size!==tx.inputs.length||tx.outputsData.some(d=>d!=='0x')||tx.outputs.some(o=>o.type||(!o.lock.eq(from)&&!o.lock.eq(to))))throw new Error('Saved operator capital transaction does not match its approved wallets.')
    const outputs=tx.outputs.filter(o=>o.lock.eq(to))
    if(outputs.length!==1||outputs[0].capacity!==BigInt(job.amount))throw new Error('Saved operator capital amount changed.')
  }
  private async progress(job:Job,locks:{funding:ccc.Script;payout:ccc.Script}){
    const {client,ledger}=this.setup,db=ledger.db
    if(!job.raw||!job.hash){
      // Signing never broadcasts. An abandoned pre-sign lease can be retired;
      // its original builder must win the preparing CAS before it can submit.
      if(Date.now()-job.created_at>120_000)db.prepare("UPDATE operator_capital_jobs SET state='failed',error='pre-sign preparation expired without a submitted transaction',updated_at=? WHERE id=? AND state='preparing' AND raw IS NULL").run(Date.now(),job.id)
      return this.save('preparing an operator wallet transfer',{jobId:job.id})
    }
    const tx=ccc.Transaction.from(JSON.parse(job.raw));this.validate(job,tx,locks)
    const fee=await tx.getFee(client)
    if(fee<0n||fee>BigInt(job.fee_limit))throw new Error('Saved operator transfer exceeds its approved network fee.')
    const receipt=await client.getTransactionNoCache(job.hash as ccc.Hex)
    if(receipt?.status==='committed'&&receipt.blockHash){
      const header=await client.getHeaderByHash(receipt.blockHash),tip=await client.getTipHeader()
      if(header&&tip.number-header.number>=5n&&(await client.getHeaderByNumberNoCache(header.number))?.hash===receipt.blockHash){
        if(receipt.transaction.hash()!==tx.hash())throw new Error('Capital receipt does not match the saved transaction.')
        db.prepare("UPDATE operator_capital_jobs SET state='done',error='',updated_at=? WHERE id=? AND state NOT IN ('done','failed')").run(Date.now(),job.id)
        return this.save('operator wallet transfer confirmed',{jobId:job.id,hash:job.hash,direction:job.direction,amountCkb:ccc.fixedPointToString(BigInt(job.amount))})
      }
      return this.save('waiting for six confirmations on the operator wallet transfer',{jobId:job.id,hash:job.hash})
    }
    if(!receipt&&Date.now()-job.last_attempt>=30000){
      const now=Date.now()
      if(db.prepare("UPDATE operator_capital_jobs SET state='submitting',last_attempt=?,updated_at=? WHERE id=? AND state NOT IN ('done','failed') AND last_attempt<=?").run(now,now,job.id,now-30000).changes){
        try{
          const hash=await client.sendTransaction(tx,'passthrough',{maxFeeRate:10000});if(hash!==job.hash)throw new Error('Unexpected capital transaction hash.')
          db.prepare("UPDATE operator_capital_jobs SET state='pending',error='' WHERE id=? AND state NOT IN ('done','failed')").run(job.id)
        }catch{db.prepare("UPDATE operator_capital_jobs SET state='unknown',error='broadcast outcome uncertain; retaining the same signed transfer' WHERE id=? AND state NOT IN ('done','failed')").run(job.id)}
      }
    }
    return this.save('checking the saved operator wallet transfer; no duplicate transfer will be created',{jobId:job.id,hash:job.hash})
  }
  async once(){
    if(this.running)return
    this.running=true
    const db=this.setup.ledger.db
    try{
      const locks=await this.identity(),existing=db.prepare("SELECT * FROM operator_capital_jobs WHERE state NOT IN ('done','failed')").get() as unknown as Job|undefined
      if(existing)return await this.progress(existing,locks)
      if(!this.policy.enabled)return this.save('new operator wallet transfers are disabled')
      if(this.busy('funding-to-payout'))return this.save('waiting for channel funding before balancing operator cash')
      const [funding,payout]=await Promise.all([this.wallet(locks.funding),this.wallet(locks.payout)]),p=this.policy
      const balances={fundingCkb:ccc.fixedPointToString(funding.balance),payoutCkb:ccc.fixedPointToString(payout.balance)}
      let goal=db.prepare('SELECT direction,target FROM operator_capital_goal WHERE id=1').get() as {direction:Direction;target:string}|undefined
      if(goal&&BigInt(goal.target)!==(goal.direction==='funding-to-payout'?p.payoutTarget:p.fundingTarget)){db.prepare('DELETE FROM operator_capital_goal').run();goal=undefined}
      if(payout.balance<p.payoutLow&&goal?.direction!=='funding-to-payout')goal={direction:'funding-to-payout',target:String(p.payoutTarget)}
      else if(!goal&&(funding.balance<p.fundingLow||payout.balance>p.payoutHigh)&&payout.balance>p.payoutTarget)goal={direction:'payout-to-funding',target:String(p.fundingTarget)}
      if(!goal)return this.save('operator cash reserves are healthy',balances)
      if(this.busy(goal.direction))return this.save('reserved withdrawals protect payout cash until their outcome is known',balances)
      db.prepare('INSERT INTO operator_capital_goal VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET direction=excluded.direction,target=excluded.target').run(goal.direction,goal.target)
      const forward=goal.direction==='funding-to-payout',source=forward?funding:payout,target=forward?payout:funding,signer=forward?this.fundingSigner:this.payoutSigner
      const floor=forward?p.fundingLow:p.payoutTarget,feeBuffer=p.fee,minimum=BigInt(ccc.CellOutput.from({lock:target.lock,capacity:0n}).occupiedSize)*100_000_000n
      const deficit=forward?p.payoutTarget-target.balance:funding.balance<p.fundingTarget?p.fundingTarget-funding.balance:source.balance-p.payoutTarget
      const excess=source.balance>floor+feeBuffer?source.balance-floor-feeBuffer:0n
      if((forward&&target.balance>=p.payoutTarget)||( !forward&&source.balance<=p.payoutTarget)||deficit<minimum){db.prepare('DELETE FROM operator_capital_goal').run();return this.save('operator cash target reached',balances)}
      const budget=p.daily>this.recentSpend()?p.daily-this.recentSpend():0n,amount=min(deficit,excess,p.maximum,budget)
      if(amount<minimum)return this.save('operator cash balancing needs unreserved capital or daily transfer capacity',{...balances,direction:goal.direction})
      const now=Date.now(),latest=db.prepare('SELECT updated_at FROM operator_capital_jobs ORDER BY updated_at DESC LIMIT 1').get()
      if(latest&&now-Number(latest.updated_at)<p.cooldown*1000)return this.save('operator cash balancing is waiting for its cooldown',balances)
      const id=randomUUID();let acquired=false
      db.exec('BEGIN IMMEDIATE')
      try{
        const active=db.prepare("SELECT 1 FROM operator_capital_jobs WHERE state NOT IN ('done','failed')").get(),recent=db.prepare('SELECT updated_at FROM operator_capital_jobs ORDER BY updated_at DESC LIMIT 1').get()
        if(!active&&!this.busy(goal.direction)&&this.recentSpend()+amount<=p.daily&&(!recent||now-Number(recent.updated_at)>=p.cooldown*1000)){
          db.prepare("INSERT INTO operator_capital_jobs(id,direction,amount,fee_limit,source_lock,target_lock,state,created_at,updated_at) VALUES(?,?,?,?,?,?,'preparing',?,?)").run(id,goal.direction,String(amount),String(p.fee),JSON.stringify(source.lock),JSON.stringify(target.lock),now,now);acquired=true
        }
        db.exec('COMMIT')
      }catch(error){db.exec('ROLLBACK');throw error}
      if(!acquired)return this.save('operator wallet transfer is already reserved',balances)
      try{
        const cells=[...source.cells].sort((a,b)=>a.cellOutput.capacity>b.cellOutput.capacity?-1:1),selected:ccc.Cell[]=[]
        let capacity=0n
        const changeMinimum=BigInt(ccc.CellOutput.from({lock:source.lock,capacity:0n}).occupiedSize)*100_000_000n
        for(const cell of cells.slice(0,32)){selected.push(cell);capacity+=cell.cellOutput.capacity;if(capacity>=amount+changeMinimum+p.fee)break}
        if(capacity<amount+changeMinimum+p.fee)throw new Error('Confirmed operator inputs cannot fit the bounded transfer and change.')
        const tx=ccc.Transaction.from({inputs:selected.map(c=>({previousOutput:c.outPoint})),outputs:[{lock:target.lock,capacity:amount}],outputsData:['0x']})
        await this.setup.client.cache.recordCells(selected)
        await tx.completeFeeBy(signer,undefined,undefined,{maxFeeRate:10000})
        const fee=await tx.getFee(this.setup.client)
        if(fee<0n||fee>p.fee||source.balance-amount-fee<floor||tx.inputs.length!==selected.length||tx.inputs.some((i,n)=>!i.previousOutput.eq(selected[n].outPoint)))throw new Error('Operator fee, reserve or confirmed input policy changed.')
        const signed=await signer.signTransaction(tx)
        if(signed.hash()!==tx.hash())throw new Error('Operator signer changed the prepared transaction.')
        const job={id,direction:goal.direction,amount:String(amount),fee_limit:String(p.fee),source_lock:JSON.stringify(source.lock),target_lock:JSON.stringify(target.lock),hash:signed.hash()} as Job
        this.validate(job,signed,locks)
        if(db.prepare("UPDATE operator_capital_jobs SET raw=?,hash=?,state='submitting',updated_at=? WHERE id=? AND state='preparing' AND raw IS NULL").run(signed.stringify(),signed.hash(),Date.now(),id).changes)return await this.progress(db.prepare('SELECT * FROM operator_capital_jobs WHERE id=?').get(id) as unknown as Job,locks)
        return this.save('operator transfer preparation was superseded before broadcast')
      }catch(error){
        db.prepare("UPDATE operator_capital_jobs SET state='failed',error=?,updated_at=? WHERE id=? AND state='preparing' AND raw IS NULL").run(error instanceof Error?error.message:'operator preparation failed',Date.now(),id)
        throw error
      }
    }catch(error){return this.save(error instanceof Error?error.message:'operator cash balancing will retry')}
    finally{this.running=false}
  }
}
