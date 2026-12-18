// Amounts are integer shannons. These records describe observed chain state
// and credited shared-wallet salary or successful node payouts; the browser
// never uses them to authorize a payment or reimbursement.
export interface TreasuryActivity {
  treasury: string
  owner: string
  stateRef: string
  updatedAt: number
  chainUpdatedAt?: number
  active: boolean
  phase: 'waiting' | 'salary' | 'fallback'
  payment: string
  interval: number
  totalDeposited: string
  remaining: string
  remainingSalary: string
  totalSiphoned: string
  rewards: string
}
