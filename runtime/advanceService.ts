import { ccc } from '@ckb-ccc/core'
import { findEarningState, verifyEarnings } from './earnings.ts'
import type {VerifiedEarnings} from './earnings.ts'
import type { ReserveDeployment } from '../src/enforcedTreasury.ts'
import { PaymentLedger } from './ledger.ts'
import { FiberClient } from './fiber.ts'

export class SalaryAdvances {
  private readonly refreshes=new Map<string,Promise<VerifiedEarnings>>()
  constructor(readonly client:ccc.Client,readonly deployment:ReserveDeployment,readonly fiber:FiberClient,readonly ledger:PaymentLedger){}
  async refresh(treasury:string) {
    if(!this.ledger.db.prepare('SELECT 1 FROM registered WHERE treasury=?').get(treasury))throw new Error('This treasury is not registered for Tap salary processing.')
    const pending=this.refreshes.get(treasury)
    if(pending)return pending
    // Balance polling and salary delivery share the same in-flight proof.
    // This is not a result cache: the next completed cycle verifies again.
    const refresh=(async()=>{
      try {
        const cell=await findEarningState(this.client,this.deployment,treasury)
        const earned=await verifyEarnings(this.client,this.deployment,cell,await this.fiber.fundingLock())
        this.ledger.observe(earned)
        return earned
      }catch(error){this.ledger.freeze(treasury);throw error}
    })()
    this.refreshes.set(treasury,refresh)
    try{return await refresh}finally{if(this.refreshes.get(treasury)===refresh)this.refreshes.delete(treasury)}
  }
  async balance(treasury:string,owner:string) {
    const earned=await this.refresh(treasury)
    if(earned.owner!==owner)throw new Error('This treasury belongs to another wallet.')
    return {earned:earned.entitled,spendable:this.ledger.balance(treasury,owner),reimbursed:this.ledger.released(treasury,owner),operatorExposure:this.ledger.exposure()}
  }
}
