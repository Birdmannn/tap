import {test} from 'node:test'
import assert from 'node:assert/strict'
import {networkCheck} from './networkCheck.ts'

test('startup checks retry transient timeouts and connection failures until verified',async()=>{
  let attempts=0,pauses=0,reports=0
  const result=await networkCheck(async()=>{
    attempts++
    if(attempts===1)throw new Error('fetch failed')
    if(attempts===2)throw new Error('CKB testnet RPC unavailable within the native node deadline.')
    return 'verified'
  },async()=>{pauses++},()=>{reports++})
  assert.equal(result,'verified');assert.equal(attempts,3);assert.equal(pauses,2);assert.equal(reports,2)
})
test('startup retries never conceal invalid deployment or node identity',async()=>{
  let pauses=0
  await assert.rejects(networkCheck(async()=>{throw new Error('Fiber and the CKB client must use the same testnet genesis.')},async()=>{pauses++},()=>{}),/same testnet genesis/)
  assert.equal(pauses,0)
})
