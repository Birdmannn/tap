export interface TreasuryDepositEntry {
  id:string
  type:'onchain'|'fiber'
  amount:string
  status:'confirming'|'confirmed'|'awaiting-backing'
  transactionHash?:string
  paymentHash?:string
  outputIndex?:number
  timestamp:number|null
  confirmations:number
}
export interface TreasuryDepositHistory {
  treasury:string
  entries:TreasuryDepositEntry[]
  nextCursor?:string
}
