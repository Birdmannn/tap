import {ccc} from '@ckb-ccc/core'

// A missing transaction is not a rejection. A distinct transaction spending
// the same input, committed on the canonical chain for six confirmations, is
// positive proof that these saved bytes cannot also commit on that chain.
export async function confirmedMaintenanceConflict(client:ccc.Client, pending:ccc.Transaction, history:string[]) {
  for(const raw of history){
    const candidate=ccc.Transaction.from(JSON.parse(raw))
    if(candidate.hash()===pending.hash()||!candidate.inputs.some(input=>pending.inputs.some(other=>input.previousOutput.eq(other.previousOutput))))continue
    const response=await client.getTransactionNoCache(candidate.hash())
    if(response?.status!=='committed'||!response.blockHash||response.transaction.hash()!==candidate.hash())continue
    const header=await client.getHeaderByHash(response.blockHash),tip=await client.getTipHeader()
    if(!header||tip.number-header.number<5n||(await client.getHeaderByNumberNoCache(header.number))?.hash!==response.blockHash)continue
    await client.cache.markUnusable(candidate.inputs.map(input=>input.previousOutput))
    return {hash:candidate.hash(),blockHash:response.blockHash}
  }
}

export async function maintenanceInputsLive(client:ccc.Client, transaction:ccc.Transaction) {
  let live=true
  for(const input of transaction.inputs){
    if(await client.getCellLiveNoCache(input.previousOutput))continue
    // Avoid selecting this input again from the SDK's collection cache.
    await client.cache.markUnusable(input.previousOutput)
    live=false
  }
  return live
}
