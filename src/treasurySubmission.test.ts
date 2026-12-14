import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {submitSavedTreasury,TreasurySubmissionError} from './treasurySubmission'
const tx=()=>ccc.Transaction.from({outputs:[{capacity:10000000000n,lock:{codeHash:`0x${'11'.repeat(32)}`,hashType:'type',args:'0x'}}],outputsData:['0x']})
function fixture(){const client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]}),transaction=tx();let sends=0;client.sendTransaction=async()=>{sends++;throw new Error('response lost')};client.getTransactionNoCache=async()=>undefined;return{client,transaction,hash:transaction.hash(),sends:()=>sends}}
test('a lost send/cache response reconciles the saved hash and reports acceptance without another send',async()=>{
 const f=fixture();f.client.getTransactionNoCache=async hash=>{assert.equal(hash,f.hash);return ccc.ClientTransactionResponse.from({transaction:f.transaction,status:'pending'})}
 assert.equal(await submitSavedTreasury(f.client,f.transaction,f.hash),f.hash);assert.equal(f.sends(),1)
})
test('script rejection preserves source, index, error code and full diagnostic details',async()=>{
 const f=fixture();f.client.sendTransaction=async()=>{throw new ccc.ErrorClientVerification({code:-302,message:'TransactionFailedToVerify',data:'validation failure'},'outputType',0,-8, 'data',`0x${'22'.repeat(32)}`)}
 await assert.rejects(submitSavedTreasury(f.client,f.transaction,f.hash),(cause:unknown)=>{
  assert(cause instanceof TreasurySubmissionError);assert.equal(cause.diagnostic.outcome,'rejected');assert.equal(cause.diagnostic.rpcCode,-302);assert.equal(cause.diagnostic.script!.errorCode,-8);assert.match(cause.message,/outputType script 0/);assert.match(cause.diagnostic.detail,/validation failure/);return true
 })
})
test('failed status lookup retains uncertainty and never constructs or sends a replacement',async()=>{
 const f=fixture();f.client.getTransactionNoCache=async()=>{throw new Error('RPC offline')}
 await assert.rejects(submitSavedTreasury(f.client,f.transaction,f.hash),(cause:unknown)=>{assert(cause instanceof TreasurySubmissionError);assert.equal(cause.diagnostic.outcome,'unknown');assert.equal(cause.diagnostic.hash,f.hash);return true});assert.equal(f.sends(),1)
})
test('local fee rejection and saved-hash mismatch stop with a useful reason',async()=>{
 const f=fixture();f.client.sendTransaction=async()=>{throw new ccc.ErrorClientMaxFeeRateExceeded(10000,20000)}
 await assert.rejects(submitSavedTreasury(f.client,f.transaction,f.hash),/maximum fee rate/)
 await assert.rejects(submitSavedTreasury(f.client,f.transaction,`0x${'ff'.repeat(32)}`),/hash mismatch/)
})

test('JoyID signing may raise byte density while retaining exactly the fee approved for its placeholder',async()=>{
 const client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]})
 const owner=await ccc.Address.fromKnownScript(client,ccc.KnownScript.JoyId,`0x0000${'11'.repeat(20)}`)
 const input=ccc.Cell.from({outPoint:{txHash:`0x${'22'.repeat(32)}`,index:0},cellOutput:{capacity:1000_00000000n,lock:owner.script},outputData:'0x'})
 client.getCell=async()=>input
 const transaction=ccc.Transaction.from({inputs:[ccc.CellInput.from(input)],outputs:[input.cellOutput.clone()],outputsData:['0x']})
 transaction.setWitnessArgs(0,{lock:`0x${'00'.repeat(1000)}`})
 const approvedFee=transaction.estimateFee(10_000)
 transaction.outputs[0].capacity-=approvedFee
 transaction.setWitnessArgs(0,{lock:`0x${'11'.repeat(180)}`})
 assert(await transaction.getFeeRate(client)>10_000n)
 const signedBytes=ccc.hexFrom(transaction.toBytes())
 let sends=0
 client.sendTransaction=async(tx,_validator,options)=>{
  sends++;assert.equal(ccc.hexFrom(ccc.Transaction.from(tx).toBytes()),signedBytes);assert.equal(tx.hash(),transaction.hash());assert((await ccc.Transaction.from(tx).getFeeRate(client))<=BigInt(options!.maxFeeRate!));return transaction.hash()
 }
 assert.equal(await submitSavedTreasury(client,transaction,transaction.hash(),{owner:owner.toString(),reviewedFee:String(approvedFee)}),transaction.hash())
 assert.equal(sends,1)
 await assert.rejects(submitSavedTreasury(client,transaction,transaction.hash(),{owner:owner.toString(),reviewedFee:String(approvedFee-1n)}),/differs from the fee approved/)
 assert.equal(sends,1)
 const excessive=transaction.clone();excessive.outputs[0].capacity-=100_000_000n
 await assert.rejects(submitSavedTreasury(client,excessive,excessive.hash(),{owner:owner.toString()}),/exceeds its original JoyID estimation budget/)
 assert.equal(sends,1)
 // Already-signed recovery records from before fee metadata was introduced use
 // the same conservative placeholder ceiling; their transaction stays unchanged.
 assert.equal(await submitSavedTreasury(client,transaction,transaction.hash(),{owner:owner.toString()}),transaction.hash())
})
