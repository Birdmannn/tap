import {randomBytes} from 'node:crypto'
import {ccc} from '@ckb-ccc/core'
import type {WalletTransfers} from './walletTransfers.ts'
import type {WalletPaymentIntent} from '../src/walletTransfer.ts'
import {invoiceAllowsMPP} from './fiber.ts'
import {capitalActive} from './capitalTables.ts'

export class WalletWithdrawals {
  private running=false
  constructor(readonly transfers:WalletTransfers,readonly signer?:ccc.Signer){
    transfers.setup.ledger.db.exec(`CREATE TABLE IF NOT EXISTS wallet_withdrawals(id TEXT PRIMARY KEY,owner TEXT NOT NULL,source TEXT NOT NULL,destination TEXT NOT NULL,amount TEXT NOT NULL,max_fee TEXT NOT NULL,expires INTEGER NOT NULL,status TEXT NOT NULL,preimage TEXT NOT NULL,hash TEXT NOT NULL,invoice TEXT,raw TEXT,tx_hash TEXT,payment_id TEXT UNIQUE,error TEXT NOT NULL DEFAULT '');
      CREATE UNIQUE INDEX IF NOT EXISTS one_wallet_payout ON wallet_withdrawals((1)) WHERE status NOT IN ('done','cancelled');`)
    if(!transfers.setup.ledger.db.prepare('PRAGMA table_info(wallet_withdrawals)').all().some(column=>column.name==='broadcast_at'))transfers.setup.ledger.db.exec('ALTER TABLE wallet_withdrawals ADD COLUMN broadcast_at INTEGER NOT NULL DEFAULT 0')
  }
  private async verifyWallet(){
    if(!this.signer)throw new Error('On-chain withdrawals need Tap’s dedicated funded payout wallet. No Fiber payment has been requested.')
    const client=this.signer.client
    if(client.addressPrefix!=='ckt')throw new Error('Wallet withdrawals are testnet-only.')
    const lock=(await this.signer.getRecommendedAddressObj()).script
    if(lock.eq(await this.transfers.setup.fiber.fundingLock()))throw new Error('Use a separate dedicated payout wallet, not the node channel-funding wallet.')
    return {client,lock,signer:this.signer}
  }
  async quote(ownerAddress:string,source:string,destination:string,amountText:string,maxFeeText:string){
    if(!/^\d{1,20}$/.test(amountText)||!/^\d{1,20}$/.test(maxFeeText))throw new Error('Enter valid CKB amounts.')
    const amount=BigInt(amountText),maxFee=BigInt(maxFeeText)
    if(amount<=0n||amount+maxFee>(1n<<64n)-1n||(source==='tap'&&maxFee!==0n))throw new Error('Shared-wallet withdrawals have no Fiber routing fee. Use a valid CKB amount.')
    const {client,signer}=await this.verifyWallet(),address=await ccc.Address.fromString(destination,client)
    const output=ccc.CellOutput.from({lock:address.script,capacity:amount})
    const minimum=BigInt(output.occupiedSize)*100_000_000n
    if(amount<minimum)throw new Error(`This CKB address requires an output of at least ${ccc.fixedPointToString(minimum)} CKB.`)
    const owner=(await ccc.Address.fromString(ownerAddress,client)).script.hash(),id=randomBytes(32).toString('hex'),preimage=ccc.hexFrom(randomBytes(32)),hash=ccc.hashCkb(preimage)
    const {db}=this.transfers.setup.ledger,expiresAt=Date.now()+300_000
    // The global partial index reserves this dedicated wallet before signing.
    // A second withdrawal cannot reuse its inputs, even in another process.
    db.exec('BEGIN IMMEDIATE')
    try{
      if(capitalActive(db))throw new Error('tap is balancing its payout funds. please retry after confirmation. your node has not been charged.')
      db.prepare("INSERT INTO wallet_withdrawals(id,owner,source,destination,amount,max_fee,expires,status,preimage,hash) VALUES(?,?,?,?,?,?,?,'preparing',?,?)").run(id,owner,source,address.toString(),amountText,maxFeeText,expiresAt,preimage,hash)
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
    let prepared=false
    try{
      const tx=ccc.Transaction.from({outputs:[output],outputsData:['0x']})
      await tx.completeInputsByCapacity(signer);await tx.completeFeeBy(signer,undefined,undefined,{maxFeeRate:10000})
      if(!tx.outputs[0].eq(output)||tx.outputsData[0]!=='0x')throw new Error('Payout preparation changed the recipient or amount.')
      const tip=await client.getTipHeader()
      for(const input of tx.inputs){
        const cell=await client.getCellLiveNoCache(input.previousOutput,true),parent=await client.getTransactionNoCache(input.previousOutput.txHash)
        const header=parent?.status==='committed'&&parent.blockHash?await client.getHeaderByHash(parent.blockHash):undefined
        if(!cell||cell.cellOutput.type||cell.outputData!=='0x'||!header||tip.number-header.number<5n||(await client.getHeaderByNumberNoCache(header.number))?.hash!==parent!.blockHash)throw new Error('The payout wallet needs six-confirmation plain CKB funding before accepting a withdrawal.')
      }
      const signed=await signer.signTransaction(tx)
      if(signed.hash()!==tx.hash())throw new Error('Payout signer changed the prepared transaction.')
      db.prepare("UPDATE wallet_withdrawals SET raw=?,tx_hash=?,status='ready' WHERE id=?").run(signed.stringify(),signed.hash(),id);prepared=true
      // The on-chain obligation is durable before an invoice is exposed.
      const invoice=await this.transfers.setup.fiber.receive(amount,'Tap on-chain withdrawal',preimage,source!=='tap')
      if(invoice.invoice.data.payment_hash!==hash||BigInt(invoice.invoice.amount??'0')!==amount||invoice.invoice.currency!=='Fibt'||invoice.invoice.data.attrs.some(attr=>'udt_script'in attr))throw new Error('Withdrawal invoice did not match the payout.')
      db.prepare('UPDATE wallet_withdrawals SET invoice=? WHERE id=?').run(invoice.invoice_address,id)
      if(source!=='tap'&&!invoiceAllowsMPP(invoice.invoice))throw new Error('Tap did not create a multipart withdrawal invoice.')
      const quote=await this.transfers.quote({owner:ownerAddress,source,kind:'invoice',destination:invoice.invoice_address,maxFee:maxFeeText},source==='tap',source!=='tap')
      const base=JSON.parse(quote.message) as WalletPaymentIntent
      if(base.amount!==amountText||base.destination!==invoice.invoice_address||base.source!==source||base.maxFee!==maxFeeText)throw new Error('Withdrawal payment quote does not match its on-chain obligation.')
      const message=JSON.stringify({...base,withdrawal:{id,address:address.toString(),amount:amountText,transactionHash:signed.hash(),networkFeePaidBy:'tap'}})
      db.prepare('UPDATE wallet_payment_intents SET message=? WHERE nonce=?').run(message,quote.nonce)
      db.prepare('UPDATE wallet_withdrawals SET payment_id=? WHERE id=?').run(quote.nonce,id)
      return {...quote,message}
    }catch(cause){
      const error=!prepared&&cause instanceof ccc.ErrorTransactionInsufficientCapacity
        ?new Error(`tap needs at least ${ccc.fixedPointToString(cause.amount)} more ckb in its on-chain payout wallet. your node has not been charged.`,{cause})
        :cause
      // Before invoice creation there is no possible incoming payment. After
      // ambiguous creation, retain the hash and reserved payout for recovery.
      db.prepare('UPDATE wallet_withdrawals SET status=?,error=? WHERE id=?').run(prepared?'ready':'cancelled',error instanceof Error?error.message:'withdrawal preparation failed',id)
      // A route-preflight failure never exposes an approved payment. Free the
      // reserved payout only after the node proves its invoice was cancelled.
      if(prepared&&!db.prepare('SELECT payment_id FROM wallet_withdrawals WHERE id=?').get(id)?.payment_id)try{
        const cancelled=await this.transfers.setup.fiber.call<{status:string}>('cancel_invoice',{payment_hash:hash})
        if(cancelled.status==='Cancelled')db.prepare("UPDATE wallet_withdrawals SET status='cancelled' WHERE id=? AND payment_id IS NULL").run(id)
      }catch{/* An uncertain/paid invoice retains the payout obligation. */}
      throw error
    }
  }
  async once(){
    if(this.running||!this.signer)return
    this.running=true
    try{
      const {db}=this.transfers.setup.ledger,client=this.signer.client
      for(const row of db.prepare("SELECT * FROM wallet_withdrawals WHERE status NOT IN ('done','cancelled')").all()){
        try{
          if(!row.raw||!row.tx_hash)continue
          const tx=ccc.Transaction.from(JSON.parse(row.raw as string))
          if(tx.hash()!==row.tx_hash)throw new Error('Saved payout transaction hash mismatch.')
          if(row.status==='pending'||row.status==='unknown'){
            const receipt=await client.getTransactionNoCache(row.tx_hash as ccc.Hex)
            if(receipt?.status==='committed'&&receipt.blockHash){
              const header=await client.getHeaderByHash(receipt.blockHash),tip=await client.getTipHeader()
              if(!header||tip.number-header.number<5n||(await client.getHeaderByNumberNoCache(header.number))?.hash!==receipt.blockHash)continue
              if(receipt.transaction.hash()!==tx.hash())throw new Error('Confirmed payout receipt mismatch.')
              db.exec('BEGIN IMMEDIATE')
              try{
                if(row.source==='tap')db.prepare("UPDATE wallet_transfers SET hash=?,fee='0',status='succeeded',succeeded_at=? WHERE id=? AND status='pending'").run(row.tx_hash,Date.now(),row.payment_id)
                db.prepare("UPDATE wallet_withdrawals SET status='done',error='' WHERE id=?").run(row.id);db.exec('COMMIT')
              }catch(error){db.exec('ROLLBACK');throw error}
            }
            if(!receipt&&Date.now()-Number(row.broadcast_at)>=30000){
              db.prepare('UPDATE wallet_withdrawals SET broadcast_at=? WHERE id=?').run(Date.now(),row.id)
              try{if(await client.sendTransaction(tx,'passthrough',{maxFeeRate:10000})!==row.tx_hash)throw new Error('Unexpected saved payout hash.')}catch{/* Identical bytes retain the same output and transaction hash. */}
            }
            continue
          }
          const payment=row.payment_id?db.prepare('SELECT status FROM wallet_transfers WHERE id=?').get(row.payment_id):undefined
          let paid=row.source==='tap'&&payment?.status==='pending'
          if(paid&&this.transfers.setup.ledger.walletCredit(row.owner as string)<0n)throw new Error('Wallet deposit history needs reconciliation before payout.')
          if(row.source!=='tap'){
            const invoice=await this.transfers.setup.fiber.invoice(row.hash as string)
            if(invoice.invoice.data.payment_hash!==row.hash||BigInt(invoice.invoice.amount??'0')!==BigInt(row.amount as string)||invoice.invoice.currency!=='Fibt'||invoice.invoice.data.attrs.some(attr=>'udt_script'in attr))throw new Error('Withdrawal receipt mismatch.')
            paid=invoice.status==='Paid'&&payment?.status==='succeeded'
            if(!paid&&Date.now()>Number(row.expires)&&(!payment||payment.status==='failed')){
              const cancelled=await this.transfers.setup.fiber.call<{status:string}>('cancel_invoice',{payment_hash:row.hash})
              if(cancelled.status==='Cancelled')db.prepare("UPDATE wallet_withdrawals SET status='cancelled' WHERE id=?").run(row.id)
              continue
            }
          }else if(!paid&&Date.now()>Number(row.expires)&&!payment){
            const cancelled=await this.transfers.setup.fiber.call<{status:string}>('cancel_invoice',{payment_hash:row.hash})
            if(cancelled.status==='Cancelled')db.prepare("UPDATE wallet_withdrawals SET status='cancelled' WHERE id=?").run(row.id)
            continue
          }
          if(!paid)continue
          // Persist the exact bytes/hash and broadcast intent before RPC. An
          // outage leaves a payable obligation, never an untracked customer debit.
          if(!db.prepare("UPDATE wallet_withdrawals SET status='unknown',broadcast_at=? WHERE id=? AND status='ready'").run(Date.now(),row.id).changes)continue
          try{const sent=await client.sendTransaction(tx,'passthrough',{maxFeeRate:10000});if(sent!==row.tx_hash)throw new Error('Unexpected payout hash.');db.prepare("UPDATE wallet_withdrawals SET status='pending' WHERE id=?").run(row.id)}catch{/* Preserve signed bytes and obligation; no duplicate payout. */}
        }catch(error){db.prepare('UPDATE wallet_withdrawals SET error=? WHERE id=?').run(error instanceof Error?error.message:'payout processing deferred',row.id)}
      }
    }finally{this.running=false}
  }
  async cancelQuote(paymentId:string){
    const {db}=this.transfers.setup.ledger
    const row=db.prepare('SELECT * FROM wallet_withdrawals WHERE payment_id=?').get(paymentId)
    if(!row)return {cancelled:true}
    if(row.status==='cancelled')return {cancelled:true}
    db.exec('BEGIN IMMEDIATE')
    try{
      if(db.prepare('SELECT 1 FROM wallet_transfers WHERE id=?').get(paymentId))throw new Error('This withdrawal has already been approved; check its saved payment.')
      if(!db.prepare("UPDATE wallet_withdrawals SET status='cancelling' WHERE id=? AND status='ready'").run(row.id).changes)throw new Error('This withdrawal is already being processed.')
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
    try{
      const native=await this.transfers.setup.fiber.call<{status:string}>('cancel_invoice',{payment_hash:row.hash})
      if(native.status!=='Cancelled')throw new Error('The withdrawal invoice is being paid; keep its saved request.')
      db.prepare("UPDATE wallet_withdrawals SET status='cancelled' WHERE id=? AND status='cancelling'").run(row.id)
      return {cancelled:true}
    }catch(error){db.prepare("UPDATE wallet_withdrawals SET status='ready' WHERE id=? AND status='cancelling'").run(row.id);throw error}
  }
  async rebroadcast(id:string){
    const row=this.transfers.setup.ledger.db.prepare("SELECT raw,tx_hash FROM wallet_withdrawals WHERE id=? AND status IN ('unknown','pending')").get(id)
    if(!row?.raw||!this.signer)throw new Error('No saved payout is available for rebroadcast.')
    const tx=ccc.Transaction.from(JSON.parse(row.raw as string));if(tx.hash()!==row.tx_hash)throw new Error('Saved payout hash mismatch.')
    return this.signer.client.sendTransaction(tx,'passthrough',{maxFeeRate:10000})
  }
}
