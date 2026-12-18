import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {chainMedianTime} from './enforcedTreasury'

function fixture(){
  const client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]})
  const hash=(number:number,branch=0)=>`0x${(number+branch*1000).toString(16).padStart(64,'0')}` as ccc.Hex
  const header=(number:number,branch=0)=>({hash:hash(number,branch),parentHash:hash(Math.max(number-1,0),branch&&number>30?branch:0),number:BigInt(number),timestamp:BigInt(number*1000-(branch?20000:0))}) as ccc.ClientBlockHeader
  let tip=header(40),reads=0,tipReads=0,offline=false
  client.getTipHeader=async()=>{tipReads++;if(offline)throw new Error('offline');return tip}
  client.getHeaderByHash=async value=>{reads++;const word=Number(BigInt(ccc.hexFrom(value))),branch=word>=1000?1:0;return header(word-branch*1000,branch)}
  return {client,header,setTip:(number:number,branch=0)=>{tip=header(number,branch)},offline:()=>{offline=true},reads:()=>reads,tipReads:()=>tipReads}
}
test('median time reuses hash-linked immutable headers while reading a fresh tip every time',async()=>{
  const f=fixture()
  assert.equal(await chainMedianTime(f.client),22n);assert.equal(f.reads(),36)
  f.setTip(41)
  assert.equal(await chainMedianTime(f.client),23n)
  assert.equal(f.reads(),36,'the old tip is now an ancestor already read in the previous walk')
  assert.equal(await chainMedianTime(f.client),23n);assert.equal(f.tipReads(),3)
  f.offline();await assert.rejects(chainMedianTime(f.client),/offline/)
})
test('a changed chain uses the new parent hashes, including a fork at a previously cached height',async()=>{
  const f=fixture()
  await chainMedianTime(f.client)
  f.setTip(41,1)
  const times=Array.from({length:37},(_,i)=>f.header(41-i,41-i>=30?1:0).timestamp).sort((a,b)=>a<b?-1:a>b?1:0)
  assert.equal(await chainMedianTime(f.client),times[18]/1000n)
  assert.equal(f.reads(),47,'the eleven new fork ancestors must be read instead of using the old headers at those heights')
})
test('missing ancestors fail closed and a failed header lookup is retried',async()=>{
  const f=fixture(),read=f.client.getHeaderByHash.bind(f.client)
  let missing=true
  f.client.getHeaderByHash=async hash=>missing?undefined:read(hash)
  await assert.rejects(chainMedianTime(f.client),/Cannot verify the chain time window/)
  missing=false
  assert.equal(await chainMedianTime(f.client),22n)
})
