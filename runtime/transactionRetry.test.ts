import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {ccc} from '@ckb-ccc/core'
import {PaymentLedger} from './ledger.ts'
import {recordTransactionAttempt,retrySavedTransaction,transactionRetryMs} from './transactionRetry.ts'

const key=`0x${'11'.repeat(32)}` as ccc.Hex
const tx=()=>ccc.Transaction.from({inputs:[{previousOutput:{txHash:key,index:0}}],outputs:[{capacity:100n*100_000_000n,lock:{codeHash:key,hashType:'type',args:'0x'}}],outputsData:['0x'],witnesses:['0x001122']})
test('repeated submission timeouts keep retrying identical signed bytes after each cooldown',async()=>{
 const ledger=new PaymentLedger(':memory:'),client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]}),transaction=tx(),raw=transaction.stringify(),hash=transaction.hash();let calls=0
 client.sendTransaction=async value=>{calls++;assert.equal(ccc.Transaction.from(value).stringify(),raw);if(calls<3)throw new Error('RPC timeout');return hash}
 try{
  recordTransactionAttempt(ledger,hash,1000)
  assert.equal(await retrySavedTransaction(client,ledger,hash,raw,1001),false)
  for(const now of [1000+transactionRetryMs,1000+2*transactionRetryMs])await assert.rejects(retrySavedTransaction(client,ledger,hash,raw,now),/RPC timeout/)
  assert.equal(await retrySavedTransaction(client,ledger,hash,raw,1000+3*transactionRetryMs),true)
  assert.equal(calls,3)
 }finally{ledger.close()}
})
test('restart and competing workers share a durable retry cooldown',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'tap-transaction-retry-')),file=join(directory,'ledger.sqlite'),a=new PaymentLedger(file),b=new PaymentLedger(file),client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]}),transaction=tx();let sends=0
 client.sendTransaction=async()=>{sends++;throw new Error('reply lost')}
 try{
  await Promise.allSettled([retrySavedTransaction(client,a,transaction.hash(),transaction.stringify(),100000),retrySavedTransaction(client,b,transaction.hash(),transaction.stringify(),100000)])
  assert.equal(sends,1)
  a.close()
  assert.equal(await retrySavedTransaction(client,b,transaction.hash(),transaction.stringify(),100001),false)
  await assert.rejects(retrySavedTransaction(client,b,transaction.hash(),transaction.stringify(),160000),/reply lost/)
  assert.equal(sends,2)
 }finally{b.close();rmSync(directory,{recursive:true,force:true})}
})
test('corrupt saved bytes cannot claim a retry slot or contact the node',async()=>{
 const ledger=new PaymentLedger(':memory:'),client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]})
 client.sendTransaction=async()=>{throw new Error('must not send')}
 try{
  await assert.rejects(retrySavedTransaction(client,ledger,key,tx().stringify()),/hash does not match/)
  assert.equal(ledger.db.prepare('SELECT COUNT(*) AS n FROM transaction_attempts').get()!.n,0)
 }finally{ledger.close()}
})
