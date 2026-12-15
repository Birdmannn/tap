import {createHmac} from 'node:crypto'
import {ccc} from '@ckb-ccc/core'
import type {TreasurySetup} from './treasurySetup.ts'

// A distinct owner-derived intake address makes on-chain receipts attributable.
// The master stays server-side. No treasury script or customer node key is used.
export class WalletIntake {
  private checkedAt=0
  constructor(readonly setup:TreasurySetup,private readonly master:string){
    if(!/^(?:0x)?[0-9a-f]{64}$/i.test(master))throw new Error('Use a protected 32-byte wallet intake master.')
    setup.ledger.db.exec('CREATE TABLE IF NOT EXISTS wallet_intake_accounts(owner TEXT PRIMARY KEY,address TEXT NOT NULL,script TEXT NOT NULL);')
  }
  async address(owner:string){
    if(!/^0x[0-9a-f]{64}$/.test(owner)||!this.setup.ledger.db.prepare('SELECT 1 FROM treasury_setups WHERE owner=?').get(owner))throw new Error('Create a treasury with this wallet before receiving on-chain into Tap.')
    const digest=createHmac('sha256',Buffer.from(this.master.replace(/^0x/,''),'hex')).update(`tap.wallet.intake.testnet.v1:${owner}`).digest()
    const order=0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
    const key=`0x${(BigInt(`0x${digest.toString('hex')}`)%(order-1n)+1n).toString(16).padStart(64,'0')}` as ccc.Hex
    const signer=new ccc.SignerCkbPrivateKey(this.setup.client,key),address=await signer.getRecommendedAddressObj(),prior=this.setup.ledger.db.prepare('SELECT address FROM wallet_intake_accounts WHERE owner=?').get(owner)
    if(prior&&prior.address!==address.toString())throw new Error('Wallet intake master changed; restore it before accepting deposits.')
    this.setup.ledger.db.prepare('INSERT OR IGNORE INTO wallet_intake_accounts VALUES(?,?,?)').run(owner,address.toString(),JSON.stringify(address.script))
    return address.toString()
  }
  async once(force=false){
    if(!force&&Date.now()-this.checkedAt<10000)return
    this.checkedAt=Date.now()
    const {client,ledger}=this.setup,tip=await client.getTipHeader()
    // Recheck historical credit anchors too. A deep reorg removes their credit
    // and blocks spending against a negative balance instead of fabricating funds.
    for(const row of ledger.db.prepare('SELECT outpoint,block_hash,block_number FROM wallet_onchain_receipts').all()){
      const canonical=await client.getHeaderByNumberNoCache(BigInt(row.block_number as string))
      ledger.db.prepare('UPDATE wallet_onchain_receipts SET valid=? WHERE outpoint=?').run(canonical?.hash===row.block_hash&&tip.number-BigInt(row.block_number as string)>=5n?1:0,row.outpoint)
    }
    for(const account of ledger.db.prepare('SELECT owner,script FROM wallet_intake_accounts LIMIT 100').all()){
      let count=0
      for await(const cell of client.findCellsOnChain({script:ccc.Script.from(JSON.parse(account.script as string)),scriptType:'lock',scriptSearchMode:'exact',withData:true})){
        if(++count>500)throw new Error('On-chain wallet intake scan limit reached.')
        if(cell.cellOutput.type||cell.outputData!=='0x')continue
        const outpoint=`${cell.outPoint.txHash}:${cell.outPoint.index}`
        if(ledger.db.prepare('SELECT 1 FROM wallet_onchain_receipts WHERE outpoint=?').get(outpoint))continue
        const tx=await client.getTransactionNoCache(cell.outPoint.txHash),header=tx?.status==='committed'&&tx.blockHash?await client.getHeaderByHash(tx.blockHash):undefined
        if(!header||tip.number-header.number<5n||(await client.getHeaderByNumberNoCache(header.number))?.hash!==tx!.blockHash)continue
        const output=tx!.transaction.outputs[Number(cell.outPoint.index)]
        if(!output?.eq(cell.cellOutput)||tx!.transaction.outputsData[Number(cell.outPoint.index)]!=='0x')throw new Error('On-chain wallet receipt differs from its committed output.')
        ledger.db.prepare('INSERT OR IGNORE INTO wallet_onchain_receipts VALUES(?,?,?,?,?,1)').run(outpoint,account.owner,String(cell.cellOutput.capacity),tx!.blockHash!,String(header.number))
      }
    }
  }
}
