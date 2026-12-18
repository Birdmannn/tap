import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {PaymentLedger} from './ledger.ts'
import type {TreasurySetup} from './treasurySetup.ts'
import {treasuryDepositHistory} from './treasuryHistory.ts'

const hex=(byte:string)=>`0x${byte.repeat(32)}` as ccc.Hex,owner=hex('11'),treasury=hex('22'),codeHash=hex('33'),blockHash=hex('44'),ckb=ccc.fixedPointFrom
function fixture(){
  const ledger=new PaymentLedger(':memory:'),client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]})
  ledger.db.exec('CREATE TABLE treasury_setups(treasury TEXT,owner TEXT);CREATE TABLE treasury_deposits(hash TEXT,amount TEXT,tx_hash TEXT,status TEXT,raw TEXT,treasury TEXT,owner TEXT);CREATE TABLE chain_jobs(hash TEXT,treasury TEXT,raw TEXT)')
  ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?)').run(treasury,owner)
  const lock=ccc.Script.from({codeHash,hashType:'data1',args:treasury})
  const make=(amount:string,index=0)=>ccc.Transaction.from({version:index,outputs:[{lock,capacity:ckb(amount)}],outputsData:['0x']})
  const onchain=make('2000'),fiber=make('100',1),state=make('700',2)
  state.outputs[0].type=ccc.Script.from({codeHash,hashType:'data1',args:owner});state.outputsData[0]='0x1234'
  const outgoing=make('300',3);outgoing.outputs[0].lock=ccc.Script.from({codeHash,hashType:'data1',args:owner})
  const txs=[onchain,fiber,state,outgoing]
  let canonical=true,hasMore=false,reads=0
  const header={hash:blockHash,number:100n,timestamp:100000n} as ccc.ClientBlockHeader
  client.getTipHeader=async()=>({...header,number:105n}) as ccc.ClientBlockHeader
  client.getHeaderByHash=async()=>header;client.getHeaderByNumberNoCache=async()=>canonical?header:undefined
  client.findTransactionsPaged=(async(key:ccc.ClientIndexerSearchKeyTransactionLike,_order:unknown,_limit:unknown,after?:string)=>{
    assert(ccc.Script.from(key.script).eq(lock));assert.equal(key.groupByTransaction,true)
    if(after)return{lastCursor:'0x02',transactions:[]}
    const rows=txs.map(tx=>({txHash:tx.hash(),blockNumber:100n,txIndex:0n,cells:[{isInput:false,cellIndex:0n}]}))
    return{lastCursor:'0x01',transactions:hasMore?Array.from({length:50},(_,i)=>rows[i%rows.length]):rows}
  }) as typeof client.findTransactionsPaged
  client.getTransactionNoCache=async hash=>{reads++;const transaction=txs.find(tx=>tx.hash()===hash);return transaction?{transaction,status:'committed',blockHash} as ccc.ClientTransactionResponse:undefined}
  ledger.db.prepare('INSERT INTO treasury_deposits VALUES(?,?,?,?,?,?,?)').run(hex('55'),String(ckb('100')),fiber.hash(),'funded',fiber.stringify(),treasury,owner)
  ledger.db.prepare('INSERT INTO chain_jobs VALUES(?,?,?)').run(state.hash(),treasury,state.stringify())
  const setup={ledger,client,deployment:{network:'testnet',codeHash,outPoint:{txHash:codeHash,index:0}}} as TreasurySetup
  return{setup,ledger,onchain,fiber,txs,get reads(){return reads},canonical:(value:boolean)=>{canonical=value},more:()=>{hasMore=true}}
}
test('history includes consumed plain deposits, attributes Fiber backing once and excludes maintenance and unrelated outputs',async()=>{
  const f=fixture()
  try{
    const result=await treasuryDepositHistory(f.setup,treasury,owner)
    assert.equal(result.entries.length,2)
    assert.equal(result.entries[0].type,'onchain');assert.equal(result.entries[0].amount,String(ckb('2000')))
    assert.equal(result.entries[1].type,'fiber');assert.equal(result.entries[1].amount,String(ckb('100')))
    assert.equal(result.entries[1].paymentHash,hex('55'))
    assert(result.entries.every(entry=>entry.status==='confirmed'&&entry.confirmations===6))
    assert.equal(f.reads,3,'saved typed maintenance outputs require no extra history RPC')
    assert(!JSON.stringify(result).includes('raw'));assert(!JSON.stringify(result).includes('preimage'))
  }finally{f.ledger.close()}
})
test('only paid pending Fiber deposits are listed and canonical reorged outputs are excluded',async()=>{
  const f=fixture()
  try{
    for(const [status,key] of [['paid','66'],['open','77'],['cancelled','88']])f.ledger.db.prepare('INSERT INTO treasury_deposits VALUES(?,?,?,?,?,?,?)').run(hex(key),String(ckb('500')),null,status,null,treasury,owner)
    let result=await treasuryDepositHistory(f.setup,treasury,owner)
    assert.equal(result.entries.length,3);assert.equal(result.entries[0].status,'awaiting-backing')
    f.canonical(false);result=await treasuryDepositHistory(f.setup,treasury,owner)
    assert.equal(result.entries.length,1);assert.equal(result.entries[0].paymentHash,hex('66'))
  }finally{f.ledger.close()}
})
test('history respects owner boundaries and bounded pagination',async()=>{
  const f=fixture()
  try{
    await assert.rejects(treasuryDepositHistory(f.setup,treasury,hex('99')),/does not belong/)
    await assert.rejects(treasuryDepositHistory(f.setup,treasury,owner,'not-a-cursor'),/Invalid/)
    f.more();const result=await treasuryDepositHistory(f.setup,treasury,owner)
    assert.equal(result.nextCursor,'0x01');assert.equal(result.entries.length,2,'duplicate indexer rows do not duplicate deposits')
    assert.equal((await treasuryDepositHistory(f.setup,treasury,owner,'0x01')).nextCursor,undefined)
  }finally{f.ledger.close()}
})
