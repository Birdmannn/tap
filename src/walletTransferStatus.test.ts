import {test} from 'node:test'
import assert from 'node:assert/strict'
import {walletTransferStatus} from './walletTransferStatus'
import type {WalletTransfer} from './walletTransfer'

const payment:WalletTransfer={id:'id',source:'node',amount:'500000000000',hash:null,fee:null,status:'unknown',withdrawal:true}
test('unresolved payments describe recovery without claiming an on-chain broadcast',()=>{
 assert.equal(walletTransferStatus(payment),'checking your saved payment. tap will keep trying.')
 assert.equal(walletTransferStatus({...payment,status:'onchain-pending'}),'fiber payment received. preparing your on-chain withdrawal.')
 assert.equal(walletTransferStatus({...payment,status:'onchain-pending',transactionHash:'0xhash'}),'on-chain withdrawal sent. waiting for confirmation.')
})
test('failed payments use their failure explanation and confirmed payouts use clear status text',()=>{
 assert.equal(walletTransferStatus({...payment,status:'failed',failureReason:'not enough channel liquidity'}),'not enough channel liquidity')
 assert.equal(walletTransferStatus({...payment,status:'succeeded',transactionHash:'0xhash'}),'on-chain withdrawal confirmed.')
})
