import type {WalletTransfer} from './walletTransfer'

export function walletTransferStatus(payment:WalletTransfer){
  if(payment.status==='failed')return payment.failureReason||'the payment failed. no funds were sent.'
  if(payment.status==='succeeded')return payment.withdrawal||payment.transactionHash?'on-chain withdrawal confirmed.':'fiber payment sent.'
  if(payment.transactionHash)return 'on-chain withdrawal sent. waiting for confirmation.'
  if(payment.status==='unknown')return 'checking your saved payment. tap will keep trying.'
  if(payment.status==='onchain-pending')return 'fiber payment received. preparing your on-chain withdrawal.'
  if(payment.withdrawal)return payment.source==='tap'?'preparing your on-chain withdrawal.':'fiber payment is in progress. the on-chain withdrawal will follow.'
  return 'fiber payment is in progress.'
}
