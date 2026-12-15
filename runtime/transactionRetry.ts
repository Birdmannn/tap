import {ccc} from '@ckb-ccc/core'
import type {PaymentLedger} from './ledger.ts'

export const transactionRetryMs=60_000

export function recordTransactionAttempt(ledger:PaymentLedger,hash:string,now=Date.now()) {
  ledger.db.prepare('INSERT INTO transaction_attempts VALUES(?,?) ON CONFLICT(hash) DO UPDATE SET attempted_at=excluded.attempted_at').run(hash,now)
}

// CKB identifies a transaction by its hash. Resubmitting these exact signed
// bytes cannot create a second payment, even if the original reply was lost.
// Persist admission before RPC so restarts/concurrent workers share a cooldown.
export async function retrySavedTransaction(client:ccc.Client,ledger:PaymentLedger,hash:string,raw:string,now=Date.now()) {
  const transaction=ccc.Transaction.from(JSON.parse(raw))
  if(transaction.hash()!==hash)throw new Error('Saved transaction hash does not match its signed bytes.')
  const acquired=ledger.db.prepare('INSERT INTO transaction_attempts VALUES(?,?) ON CONFLICT(hash) DO UPDATE SET attempted_at=excluded.attempted_at WHERE transaction_attempts.attempted_at<=?').run(hash,now,now-transactionRetryMs).changes
  if(!acquired)return false
  const sent=await client.sendTransaction(transaction,'passthrough',{maxFeeRate:10_000})
  if(sent!==hash)throw new Error('Unexpected saved transaction hash.')
  return true
}
