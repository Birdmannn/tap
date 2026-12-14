import { ccc } from '@ckb-ccc/core'
import { findEarningState, verifyEarnings } from './earnings.ts'
import type { ReserveDeployment } from '../src/enforcedTreasury.ts'
import { PaymentLedger } from './ledger.ts'
import { FiberClient } from './fiber.ts'

export class SalaryAdvances {
  constructor(readonly client:ccc.Client,readonly deployment:ReserveDeployment,readonly fiber:FiberClient,readonly ledger:PaymentLedger){}
  async refresh(treasury:string) {
    if(!this.ledger.db.prepare('SELECT 1 FROM registered WHERE treasury=?').get(treasury))throw new Error('This treasury is not registered for Tap salary processing.')
    try {
      const cell=await findEarningState(this.client,this.deployment,treasury)
      const earned=await verifyEarnings(this.client,this.deployment,cell,await this.fiber.fundingLock())
      this.ledger.observe(earned)
      return earned
    }catch(error){this.ledger.freeze(treasury);throw error}
  }
  async balance(treasury:string,owner:string) {
    const earned=await this.refresh(treasury)
    if(earned.owner!==owner)throw new Error('This treasury belongs to another wallet.')
    return {earned:earned.entitled,spendable:this.ledger.balance(treasury,owner),reimbursed:this.ledger.released(treasury,owner),operatorExposure:this.ledger.exposure()}
  }
}
