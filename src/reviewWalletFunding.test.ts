import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {readReviewWalletFunding} from './reviewWalletFunding'
import type {TreasuryReview} from './treasury'

async function fixture(){
  const client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]})
  const signer=new ccc.SignerCkbPrivateKey(client,`0x${'11'.repeat(32)}`)
  const address=await signer.getRecommendedAddressObj(),hash=`0x${'22'.repeat(32)}` as ccc.Hex
  signer.getAddressObjs=async()=>[address,address]
  const funding=ccc.Cell.from({outPoint:{txHash:hash,index:0},cellOutput:{lock:address.script,capacity:ccc.fixedPointFrom('1000')},outputData:'0x'})
  const reserve={lock:{codeHash:hash,hashType:'data1' as const,args:hash},capacity:ccc.fixedPointFrom('500')}
  const tx=ccc.Transaction.from({inputs:[{previousOutput:funding.outPoint}],outputs:[reserve,{lock:address.script,capacity:ccc.fixedPointFrom('499.99')}],outputsData:['0x','0x']})
  const review:TreasuryReview={action:'create',owner:address.toString(),signerAddress:address.toString(),id:hash,hash:tx.hash(),transaction:tx,storage:ccc.fixedPointFrom('500'),fee:ccc.fixedPointFrom('0.01'),returning:0n,witnessIndexes:[0],plan:{name:'Review',initialDeposit:'100000000000',payment:'1000000000',interval:60,startMode:'cap',startAt:0,savings:null,destroyAt:null}}
  let cells=[funding],live=true
  client.findCellsOnChain=async function*(){yield* cells}
  client.getCellLiveNoCache=async()=>live?funding:undefined
  return {signer,funding,review,client,hash,address,setCells:(next:ccc.Cell[])=>{cells=next},spend:()=>{live=false}}
}

test('review funding counts plain wallet CKB once and includes setup plus fee, excluding change',async()=>{
  const f=await fixture()
  const token=f.funding.clone();token.outPoint.index=1n;token.cellOutput.type=ccc.Script.from({codeHash:f.hash,hashType:'data1',args:'0x'})
  const data=f.funding.clone();data.outPoint.index=2n;data.outputData='0x1234'
  const foreign=f.funding.clone();foreign.outPoint.index=3n;foreign.cellOutput.lock=ccc.Script.from({codeHash:f.hash,hashType:'data1',args:'0x'})
  f.setCells([f.funding,f.funding,token,data,foreign])
  const result=await readReviewWalletFunding(f.signer,f.review)
  assert.equal(result.balance,ccc.fixedPointFrom('1000'));assert.equal(result.required,ccc.fixedPointFrom('500.01'))
  assert.equal(result.sufficient,true);assert.equal(result.inputsLive,true)
})
test('insufficient and exactly sufficient wallet balances are compared without rounding',async()=>{
  const f=await fixture(),cell=f.funding.clone()
  cell.cellOutput.capacity=ccc.fixedPointFrom('500.01')-1n;f.setCells([cell])
  assert.equal((await readReviewWalletFunding(f.signer,f.review)).sufficient,false)
  cell.cellOutput.capacity+=1n
  assert.equal((await readReviewWalletFunding(f.signer,f.review)).sufficient,true)
  f.setCells([])
  assert.equal((await readReviewWalletFunding(f.signer,f.review)).balance,0n)
})
test('spent review inputs block approval even if a replacement wallet balance is sufficient',async()=>{
  const f=await fixture();f.spend()
  const result=await readReviewWalletFunding(f.signer,f.review)
  assert.equal(result.sufficient,true);assert.equal(result.inputsLive,false)
  f.review.owner='different-wallet'
  await assert.rejects(readReviewWalletFunding(f.signer,f.review),/different wallet/)
})
test('a return transaction can pay its network fee from its reserve rather than wallet cash',async()=>{
  const f=await fixture(),cell=f.funding.clone()
  cell.cellOutput.type=ccc.Script.from({codeHash:f.hash,hashType:'data1',args:'0x'})
  f.client.getCellLiveNoCache=async()=>cell;f.setCells([cell])
  f.review.action='return'
  f.review.transaction.outputs=[ccc.CellOutput.from({lock:f.address.script,capacity:ccc.fixedPointFrom('999.99')})]
  f.review.transaction.outputsData=['0x']
  const result=await readReviewWalletFunding(f.signer,f.review)
  assert.equal(result.balance,0n);assert.equal(result.required,0n);assert.equal(result.sufficient,true)
})
