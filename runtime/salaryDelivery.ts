import type {SalaryAdvances} from './advanceService.ts'
import type {PaymentLedger} from './ledger.ts'
import type {FiberClient,FiberChannel} from './fiber.ts'
import {salaryChannels} from './migrationGuards.ts'

// Runs independently of on-chain maintenance and channel settlement. Both API
// and worker may drive it: the durable ledger, not the timer, admits each send.
export class SalaryDelivery {
  private running=false
  constructor(readonly advances:Pick<SalaryAdvances,'refresh'>,readonly fiber:FiberClient,readonly ledger:PaymentLedger){}
  async once(){
    if(this.running)return
    this.running=true
    try{
      const units=new Map<string,bigint>()
      for(const entry of this.ledger.db.prepare('SELECT treasury FROM registered').all())try{
        const earned=await this.advances.refresh(entry.treasury as string);units.set(earned.treasury,earned.paymentUnit??1n)
      }catch(error){console.error(`Salary ${entry.treasury}: ${error instanceof Error?error.message:'verification unavailable'}`)}
      for(const row of this.ledger.db.prepare("SELECT id FROM salary_deliveries WHERE status IN ('reserved','submitting','pending','unknown')").all())await this.ledger.dispatchSalary(this.fiber,row.id as string)
      for(const account of this.ledger.db.prepare("SELECT treasury,owner,public_key,verified_at FROM earning_accounts WHERE frozen=0 AND public_key<>''").all())try{
        if(!this.ledger.db.prepare('SELECT 1 FROM node_balance_checks WHERE public_key=? AND owner=?').get(account.public_key,account.owner))continue
        if(Date.now()-Number(account.verified_at)>20_000){const earned=await this.advances.refresh(account.treasury as string);units.set(earned.treasury,earned.paymentUnit??1n)}
        const unit=units.get(account.treasury as string),amount=this.ledger.balance(account.treasury as string,account.owner as string)
        if(unit===undefined||amount<=0n)continue
        const {channels}=await this.fiber.call<{channels:FiberChannel[]}>('list_channels',{})
        const options=salaryChannels(this.ledger.db,channels,account.public_key as string).filter(c=>/^0x[0-9a-f]{72}$/i.test(c.channel.channel_outpoint??''))
        options.sort((a,b)=>Number(BigInt(a.channel.created_at??'0')-BigInt(b.channel.created_at??'0'))||a.channel.channel_id.localeCompare(b.channel.channel_id))
        const selected=options.find(c=>c.available>=(amount<unit?amount:unit))
        if(!selected)continue
        const job=this.ledger.reserveEarnedSalary(account.treasury as string,account.owner as string,selected.available,unit,{channel:selected.channel,channels})
        await this.ledger.dispatchSalary(this.fiber,job.id as string)
      }catch(error){if(error instanceof Error&&/uncertain|No earned salary|liquidity limit|Refresh the verified|retry is waiting|channel migration/.test(error.message))continue;throw error}
    }finally{this.running=false}
  }
}
