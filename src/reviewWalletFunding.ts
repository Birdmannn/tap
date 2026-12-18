import {ccc} from '@ckb-ccc/core'
import type {TreasuryReview} from './treasury'

export async function readReviewWalletFunding(signer:ccc.Signer,review:TreasuryReview){
  const addresses=await signer.getAddressObjs()
  if(!addresses.some(address=>address.toString()===review.owner))throw new Error('This review belongs to a different wallet. Return to the form and review again.')
  const owns=(lock:ccc.Script)=>addresses.some(address=>address.script.eq(lock))
  const plain=(output:ccc.CellOutput,data:ccc.Hex)=>owns(output.lock)&&!output.type&&data==='0x'
  const seen=new Set<string>()
  let balance=0n,count=0
  // Read live, plain CKB rather than counting token/data-cell capacity as cash.
  for(const {script} of addresses)for await(const cell of signer.client.findCellsOnChain({script,scriptType:'lock',scriptSearchMode:'exact',withData:true,filter:{scriptLenRange:[0,1],outputDataLenRange:[0,1]}})){
    if(++count>4096)throw new Error('Wallet balance scan limit reached. Please consolidate wallet cells before reviewing.')
    const key=`${cell.outPoint.txHash}:${cell.outPoint.index}`
    if(seen.has(key)||!plain(cell.cellOutput,cell.outputData))continue
    seen.add(key);balance+=cell.cellOutput.capacity
  }
  const inputs=await Promise.all(review.transaction.inputs.map(input=>signer.client.getCellLiveNoCache(input.previousOutput,true)))
  const inputsLive=inputs.every(Boolean)
  let required=review.action==='create'?review.storage+review.fee:review.fee
  if(inputsLive){
    // Net cost to plain wallet CKB, excluding change. A return transaction can
    // fund its fee from the reserve input instead of needing new wallet cash.
    const otherInputs=inputs.reduce((sum,cell)=>sum+(cell&&!plain(cell.cellOutput,cell.outputData)?cell.cellOutput.capacity:0n),0n)
    const otherOutputs=review.transaction.outputs.reduce((sum,output,index)=>sum+(!plain(output,review.transaction.outputsData[index])?output.capacity:0n),0n)
    const cost=otherOutputs+review.fee-otherInputs
    required=cost>0n?cost:0n
  }
  return {balance,required,inputsLive,sufficient:balance>=required}
}

export type ReviewWalletFunding=Awaited<ReturnType<typeof readReviewWalletFunding>>
