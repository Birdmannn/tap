import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {confirmedMaintenanceConflict,maintenanceInputsLive} from './maintenance.ts'

const hash=`0x${'11'.repeat(32)}` as ccc.Hex,blockHash=`0x${'22'.repeat(32)}` as ccc.Hex,otherHash=`0x${'33'.repeat(32)}` as ccc.Hex
const cell=ccc.Cell.from({outPoint:{txHash:hash,index:0},cellOutput:{lock:{codeHash:hash,hashType:'type',args:'0x'},capacity:100n*100_000_000n},outputData:'0x'})
function fixture(){
 const client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]})
 const pending=ccc.Transaction.from({inputs:[{previousOutput:cell.outPoint}],outputs:[cell.cellOutput],outputsData:['0x']})
 const candidate=pending.clone();candidate.outputs[0].capacity--
 client.getTransactionNoCache=async()=>({transaction:candidate,status:'committed',blockHash}) as ccc.ClientTransactionResponse
 client.getHeaderByHash=async()=>({hash:blockHash,number:100n}) as ccc.ClientBlockHeader
 client.getHeaderByNumberNoCache=async()=>({hash:blockHash,number:100n}) as ccc.ClientBlockHeader
 client.getTipHeader=async()=>({number:105n}) as ccc.ClientBlockHeader
 return{client,pending,candidate}
}
test('a six-confirmation canonical shared input proves a saved maintenance transaction conflicts',async()=>{
 const {client,pending,candidate}=fixture()
 const proof=await confirmedMaintenanceConflict(client,pending,[candidate.stringify()])
 assert.equal(proof?.hash,candidate.hash());assert.equal(proof.blockHash,blockHash)
 assert.equal(await client.cache.isUnusable(cell.outPoint),true)
})
test('missing, pending, shallow, unrelated and noncanonical history cannot clear an unknown maintenance outcome',async()=>{
 for(const mode of ['missing','pending','shallow','reorg','unrelated','identity']){
  const {client,pending,candidate}=fixture()
  if(mode==='missing')client.getTransactionNoCache=async()=>undefined
  if(mode==='pending')client.getTransactionNoCache=async()=>({transaction:candidate,status:'pending'}) as ccc.ClientTransactionResponse
  if(mode==='shallow')client.getTipHeader=async()=>({number:104n}) as ccc.ClientBlockHeader
  if(mode==='reorg')client.getHeaderByNumberNoCache=async()=>({hash:otherHash,number:100n}) as ccc.ClientBlockHeader
  if(mode==='unrelated')candidate.inputs[0].previousOutput.txHash=otherHash
  if(mode==='identity')client.getTransactionNoCache=async()=>({transaction:pending,status:'committed',blockHash}) as ccc.ClientTransactionResponse
  assert.equal(await confirmedMaintenanceConflict(client,pending,[candidate.stringify()]),undefined,mode)
 }
})
test('preflight excludes a dead cached fee cell and fails closed on RPC errors',async()=>{
 const {client,pending}=fixture()
 await client.cache.markUsable(cell)
 client.getCellLiveNoCache=async()=>undefined
 assert.equal(await maintenanceInputsLive(client,pending),false)
 assert.equal(await client.cache.isUnusable(cell.outPoint),true)
 client.getCellLiveNoCache=async()=>cell
 assert.equal(await maintenanceInputsLive(client,pending),true)
 client.getCellLiveNoCache=async()=>{throw new Error('RPC deadline')}
 await assert.rejects(maintenanceInputsLive(client,pending),/RPC deadline/)
})
