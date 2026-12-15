import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {WalletIntake} from './walletIntake.ts'
import {PaymentLedger} from './ledger.ts'
import type {TreasurySetup} from './treasurySetup.ts'

const hash=`0x${'11'.repeat(32)}` as ccc.Hex,owner=`0x${'22'.repeat(32)}` as ccc.Hex,other=`0x${'33'.repeat(32)}` as ccc.Hex
test('on-chain intake addresses persist per owner and six canonical confirmations credit each output once',async()=>{
  const ledger=new PaymentLedger(':memory:'),client=new ccc.ClientPublicTestnet()
  ledger.db.exec('CREATE TABLE treasury_setups(treasury TEXT,owner TEXT)')
  ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?),(?,?)').run('a',owner,'b',other)
  const setup={ledger,client} as TreasurySetup,intake=new WalletIntake(setup,'44'.repeat(32))
  try{
    const address=await intake.address(owner),address2=await new WalletIntake(setup,'44'.repeat(32)).address(owner)
    assert.equal(address2,address);assert.notEqual(await intake.address(other),address)
    await assert.rejects(new WalletIntake(setup,'55'.repeat(32)).address(owner),/master changed/)
    const script=(await ccc.Address.fromString(address,client)).script
    const output=ccc.CellOutput.from({lock:script,capacity:ccc.fixedPointFrom('100')})
    const tx=ccc.Transaction.from({outputs:[output,output],outputsData:['0x','0x']})
    let tip=104n,canonical=true
    client.getTipHeader=async()=>({number:tip}) as ccc.ClientBlockHeader
    client.getHeaderByHash=async()=>({hash,number:100n}) as ccc.ClientBlockHeader
    client.getHeaderByNumberNoCache=async()=>({hash:canonical?hash:other,number:100n}) as ccc.ClientBlockHeader
    client.getTransactionNoCache=async()=>({status:'committed',blockHash:hash,transaction:tx}) as ccc.ClientTransactionResponse
    client.findCellsOnChain=async function*(query){if(ccc.Script.from(query.script).eq(script))for(let index=0;index<2;index++)yield ccc.Cell.from({outPoint:{txHash:tx.hash(),index},cellOutput:output,outputData:'0x'})}
    await intake.once(true);assert.equal(ledger.walletCredit(owner),0n)
    tip=105n;await intake.once(true);await intake.once(true)
    assert.equal(ledger.walletCredit(owner),ccc.fixedPointFrom('200'))
    assert.equal(ledger.walletCredit(other),0n)
    canonical=false;await intake.once(true);assert.equal(ledger.walletCredit(owner),0n,'reorged deposits cannot back new payments')
    canonical=true;await intake.once(true);assert.equal(ledger.walletCredit(owner),ccc.fixedPointFrom('200'))
  }finally{ledger.close()}
})
