import {ccc} from '@ckb-ccc/core'

export interface SubmissionDiagnostic {
  hash:string;outcome:'rejected'|'blocked'|'unknown';message:string;rpcCode?:number;detail:string
  fee?:{actualShannons:string;maximumShannons:string;signedBytes:number;estimatedBytes:number}
  script?:{source:string;index:string;errorCode:number;codeHash:string}
}
export class TreasurySubmissionError extends Error {
  readonly diagnostic:SubmissionDiagnostic
  constructor(diagnostic:SubmissionDiagnostic){super(diagnostic.message);this.name='TreasurySubmissionError';this.diagnostic=diagnostic}
}
class FeePolicyError extends Error {}
const clean=(value:unknown,limit=4000)=>String(value??'').replace(/\p{Cc}/gu,' ').slice(0,limit)

// The exact signed bytes have already been saved. A failed RPC or cache update
// is not evidence that submission failed: reconcile the same hash first.
export async function submitSavedTreasury(client:ccc.Client,transaction:ccc.Transaction,hash:string,review?:{owner:string;reviewedFee?:string}):Promise<string>{
  if(transaction.hash()!==hash)throw new Error('Saved transaction hash mismatch. Nothing was sent.')
  let feeDetails:SubmissionDiagnostic['fee']
  try{
    let maximumRate=10_000n
    if(review){
      const owner=await ccc.Address.fromString(review.owner,client),joyid=await client.getKnownScript(ccc.KnownScript.JoyId)
      if(owner.script.codeHash!==joyid.codeHash||owner.script.hashType!==joyid.hashType)throw new Error('Fee recovery requires the reviewed JoyID owner.')
      const index=await transaction.findInputIndexByLock(owner.script,client)
      if(index===undefined)throw new Error('The saved transaction has no approval input for this JoyID owner.')
      const estimate=transaction.clone(),witness=estimate.getWitnessArgs(index)??ccc.WitnessArgs.from({})
      // Match CCC JoyID.prepareTransaction's conservative 1000-byte lock.
      // Signing replaces this placeholder without changing inputs/outputs/fee.
      witness.lock=`0x${'00'.repeat(1000)}`;estimate.setWitnessArgs(index,witness)
      const actual=await transaction.getFee(client),maximum=estimate.estimateFee(10_000n)<100_000_000n?estimate.estimateFee(10_000n):100_000_000n
      const signedBytes=transaction.toBytes().length+4
      feeDetails={actualShannons:String(actual),maximumShannons:String(maximum),signedBytes,estimatedBytes:estimate.toBytes().length+4}
      if(actual<0n||actual>maximum)throw new FeePolicyError('The saved transaction fee exceeds its original JoyID estimation budget. Nothing new was submitted.')
      if(review.reviewedFee!==undefined&&actual!==BigInt(review.reviewedFee))throw new FeePolicyError('The saved transaction fee differs from the fee approved in review. Nothing new was submitted.')
      maximumRate=maximum*1000n/BigInt(signedBytes)
    }
    const sent=await client.sendTransaction(transaction,'passthrough',{maxFeeRate:maximumRate})
    if(sent!==hash)throw new Error('The node returned a different transaction hash.')
    return hash
  }catch(cause){
    let rejectedReason:string|undefined
    try{
      const response=await client.getTransactionNoCache(hash)
      if(response&&['pending','proposed','committed'].includes(response.status)&&response.transaction.hash()===hash)return hash
      if(response?.status==='rejected')rejectedReason=response.reason
    }catch{/* Keep the signed transaction and report uncertainty if status cannot be checked. */}
    const error=cause instanceof Error?cause:undefined
    const diagnostic:SubmissionDiagnostic={hash,outcome:'unknown',message:'Submission is unresolved. Check this saved transaction or retry the same signed transaction.',detail:clean(error?.message??cause)}
    if(feeDetails)diagnostic.fee=feeDetails
    if(cause instanceof ccc.ErrorClientBase){diagnostic.rpcCode=cause.code;diagnostic.detail=clean(`${cause.message}\n${cause.data}`)}
    if(cause instanceof FeePolicyError){diagnostic.outcome='blocked';diagnostic.message=cause.message}
    else if(rejectedReason){diagnostic.outcome='rejected';diagnostic.message=`CKB rejected this transaction: ${clean(rejectedReason,155)}. The signed transaction is retained.`;diagnostic.detail=clean(rejectedReason)}
    else if(cause instanceof ccc.ErrorClientVerification){
      diagnostic.outcome='rejected'
      diagnostic.script={source:cause.source,index:String(cause.sourceIndex),errorCode:cause.errorCode,codeHash:cause.scriptCodeHash}
      diagnostic.message=`CKB rejected this transaction: ${cause.source} script ${cause.sourceIndex} failed with code ${cause.errorCode}. The signed transaction is retained.`
    }else if(cause instanceof ccc.ErrorClientMaxFeeRateExceeded){
      diagnostic.outcome='blocked';diagnostic.message='Submission stopped: the signed transaction exceeds the maximum fee rate. The signed transaction is retained.'
    }else if(cause instanceof ccc.ErrorClientResolveUnknown){
      diagnostic.message='CKB reported an unresolved transaction input. Check the saved transaction before retrying.'
    }else if(cause instanceof ccc.ErrorClientBase&&cause.code!==undefined){
      diagnostic.message=`CKB RPC error ${cause.code}: ${clean(cause.message.replace(/^Client request error\s*/,'').trim(),130)}. The signed transaction is retained.`
    }
    throw new TreasurySubmissionError(diagnostic)
  }
}
