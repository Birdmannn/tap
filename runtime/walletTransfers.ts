import {randomBytes} from 'node:crypto'
import {ccc} from '@ckb-ccc/core'
import {verifyOwnerIntent} from './auth.ts'
import {FiberClient,invoiceAllowsMPP} from './fiber.ts'
import type {FiberPayment,FiberInvoice} from './fiber.ts'
import type {TreasurySetup} from './treasurySetup.ts'
import type {NodeBalances} from './nodeBalance.ts'
import type {SalaryAdvances} from './advanceService.ts'
import {nodePublicKey} from '../src/treasuryRecipient.ts'
import type {WalletPaymentInput,WalletPaymentIntent,WalletReceiveInvoice,WalletReceiveInfo,WalletTransfer} from '../src/walletTransfer.ts'
import type {WalletIntake} from './walletIntake.ts'
import type {PersonalNodeFunding} from './nodeFunding.ts'
import {migrationSpendingBlocked} from './migrationGuards.ts'

const maximum=(1n<<64n)-1n
const money=(raw:string)=>{if(typeof raw!=='string'||!/^\d{1,20}$/.test(raw)||BigInt(raw)>maximum)throw new Error('Invalid CKB amount.');return BigInt(raw)}
const reference=(id:string)=>`tap-wallet:${id}`
type Row={id:string;owner:string;owner_address:string;source:string;kind:'invoice'|'keysend';destination:string;amount:string;max_fee:string;hash:string|null;fee:string|null;status:string;failure_reason?:string}

function paymentFailure(reason?:string|null){
  if(/insufficient|liquidity|build route|route.*not found|no route/i.test(reason??''))return 'fiber could not find enough channel liquidity for this payment. your funds remain in your node.'
  if(/expired|expiry/i.test(reason??''))return 'the fiber invoice expired before payment completed. your funds remain available.'
  return 'the fiber payment failed. no funds were sent.'
}

export class WalletTransfers {
  private running=false
  intake?:WalletIntake
  funding?:PersonalNodeFunding
  constructor(readonly setup:TreasurySetup,readonly balances:NodeBalances,readonly advances:SalaryAdvances,readonly origin:string){
    setup.ledger.db.exec('CREATE TABLE IF NOT EXISTS wallet_payment_intents(nonce TEXT PRIMARY KEY,message TEXT NOT NULL,expires INTEGER NOT NULL);')
  }
  private async identity(address:string){return (await ccc.Address.fromString(address,this.setup.client)).script.hash()}
  private async node(source:string,owner:string,write=false){
    if(source==='tap')return this.setup.fiber
    const publicKey=nodePublicKey(source),profile=this.setup.connections.find(c=>c.publicKey===publicKey)
    const grant=this.setup.ledger.db.prepare('SELECT owner FROM node_read_owners WHERE public_key=?').get(publicKey)
    if(!profile||grant?.owner!==owner||(profile.ownerLockHash&&profile.ownerLockHash!==owner)||(!profile.ownerLockHash&&!profile.allowLocalOwnerEnrollment))throw new Error('This node has not authorized this wallet owner.')
    if(write&&!profile.allowWalletOperations)throw new Error('This node currently permits balance reading only. Its operator must enable wallet operations before sending or creating invoices.')
    const fiber=new FiberClient(write?(profile.walletRpcUrl??profile.rpcUrl):profile.rpcUrl,write?(profile.walletToken??profile.token):profile.token)
    const info=await fiber.call<{pubkey:string;chain_hash:string}>('node_info')
    if(nodePublicKey(info.pubkey)!==publicKey||info.chain_hash!==(await this.setup.client.getHeaderByNumberNoCache(0))?.hash)throw new Error('Node identity or network does not match the approved wallet.')
    return fiber
  }
  async info(address:string,source:string,token:string):Promise<WalletReceiveInfo>{
    const owner=await this.identity(address)
    if(source!=='tap')await this.balances.balance(owner,source,token)
    const node=await this.node(source,owner),info=await node.call<{pubkey:string}>('node_info')
    const profile=this.setup.connections.find(c=>c.publicKey===source),enabled=source==='tap'||profile?.allowWalletOperations===true
    const autoFunding=source!=='tap'?this.funding?.status(owner,source):undefined
    return {source,publicKey:nodePublicKey(info.pubkey),onchainAddress:source==='tap'?(this.intake?await this.intake.address(owner):null):ccc.Address.fromScript(await node.fundingLock(),this.setup.client).toString(),canSend:enabled,canInvoice:enabled,keysend:source!=='tap',...(autoFunding?{autoFunding}:{}),help:source==='tap'?'A unique invoice or your Tap deposit address identifies your account. On-chain deposits become spendable after six confirmations. Tap’s shared public key alone cannot identify your account.':autoFunding?.enabled?`Confirmed on-chain funds above your ${profile?.autoFundingReserveCkb??'200'} CKB working reserve and 1 CKB fee buffer automatically fund channels with Tap. They become spendable when the channel is ready; channel reserves and network fees remain excluded. Receiving over Fiber requires inbound channel capacity.`:'On-chain deposits fund your node’s on-chain wallet. They become Fiber spendable only after channel funding; receiving over Fiber requires inbound channel capacity.'}
  }
  private async sharedAvailable(owner:string){
    await this.intake?.once(true)
    let available=this.setup.ledger.walletCredit(owner)
    if(available<0n)throw new Error('Wallet funding history needs reconciliation before further spending.')
    const treasuries=this.setup.ledger.db.prepare("SELECT treasury FROM treasury_setups WHERE owner=? AND public_key=''").all(owner)
    for(const row of treasuries){await this.advances.balance(row.treasury as string,owner);available+=this.setup.ledger.balance(row.treasury as string,owner)}
    return {available,treasuries:treasuries.map(row=>row.treasury as string)}
  }
  async quote(input:WalletPaymentInput,sharedWithdrawal=false,multipartWithdrawal=false){
    if(migrationSpendingBlocked(this.setup.ledger.db,input.source))throw new Error('your node is moving its balance into a replacement channel. please wait for migration to finish.')
    const owner=await this.identity(input.owner),node=await this.node(input.source,owner,true),maxFee=money(input.maxFee)
    let destination=input.destination.trim(),amount:bigint,parsed: FiberInvoice|undefined
    if(input.kind==='invoice'){
      parsed=await node.parse(destination)
      const expiry=parsed.data.attrs.find(attr=>'expiry_time'in attr)?.expiry_time
      if(typeof expiry!=='string'||BigInt(parsed.data.timestamp)+BigInt(expiry)*1000n<=BigInt(Date.now()))throw new Error('This invoice has expired or has no explicit expiry.')
      amount=BigInt(parsed.amount!)
      if(this.setup.ledger.payment(parsed.data.payment_hash))throw new Error('This invoice is already reserved by another payment.')
    }else if(input.kind==='keysend'){destination=nodePublicKey(destination);amount=money(input.amount??'0')}
    else throw new Error('Choose an invoice or keysend payment.')
    if(amount<=0n||amount+maxFee>maximum)throw new Error('Enter a valid positive payment amount.')
    if(!(sharedWithdrawal&&input.source==='tap')&&await node.outboundCKB()<amount+maxFee)throw new Error('This node does not have enough ready outbound liquidity.')
    if(input.source==='tap'&&(await this.sharedAvailable(owner)).available<amount+maxFee)throw new Error('Insufficient spendable Tap wallet balance.')
    if(multipartWithdrawal){
      if(input.source==='tap'||!parsed||!invoiceAllowsMPP(parsed))throw new Error('This withdrawal requires a multipart Fiber invoice from Tap.')
      try{
        const preview=await node.send(destination,parsed.data.payment_hash,amount,maxFee,12,true)
        if(preview.payment_hash!==parsed.data.payment_hash||preview.status==='Failed'||!/^0x[0-9a-f]+$/i.test(preview.fee)||BigInt(preview.fee)>maxFee)throw new Error('Multipart route does not match.')
      }catch{throw new Error('No Fiber route can currently carry this withdrawal across your channels. No funds were sent. Try again when channel liquidity is available.')}
    }
    const nonce=randomBytes(32).toString('hex'),expiresAt=Date.now()+300_000
    const intent:WalletPaymentIntent={protocol:'tap.wallet.payment.v1',network:'testnet',origin:this.origin,owner:input.owner,source:input.source,kind:input.kind,destination,amount:String(amount),maxFee:String(maxFee),nonce,expiresAt}
    const message=JSON.stringify(intent)
    this.setup.ledger.db.prepare('INSERT INTO wallet_payment_intents VALUES(?,?,?)').run(nonce,message,expiresAt)
    return {nonce,message,expiresAt}
  }
  async pay(nonce:string,signature:ccc.Signature,registry:typeof fetch=fetch):Promise<WalletTransfer>{
    const {ledger}=this.setup,db=ledger.db,quoted=db.prepare('SELECT * FROM wallet_payment_intents WHERE nonce=?').get(nonce)
    if(!quoted)throw new Error('Payment quote is unavailable.')
    const intent=JSON.parse(quoted.message as string) as WalletPaymentIntent
    const owner=await verifyOwnerIntent(quoted.message as string,signature,intent.owner,registry)
    const prior=db.prepare('SELECT * FROM wallet_transfers WHERE id=?').get(nonce) as unknown as Row|undefined
    if(prior){if(prior.owner!==owner)throw new Error('Payment owner mismatch.');return this.dispatch(prior)}
    if(Number(quoted.expires)<=Date.now())throw new Error('Payment quote expired. Review the payment again.')
    const node=await this.node(intent.source,owner,true),amount=money(intent.amount),fee=money(intent.maxFee)
    let hash:string|null=null
    if(intent.kind==='invoice'){
      const parsed=await node.parse(intent.destination)
      if(BigInt(parsed.amount!)!==amount)throw new Error('Invoice amount changed.')
      hash=parsed.data.payment_hash
    }
    const shared=intent.source==='tap'?await this.sharedAvailable(owner):null
    const capacity=await node.outboundCKB()
    db.exec('BEGIN IMMEDIATE')
    try{
      if(db.prepare('SELECT 1 FROM wallet_transfers WHERE id=?').get(nonce)){db.exec('COMMIT');return this.dispatch(db.prepare('SELECT * FROM wallet_transfers WHERE id=?').get(nonce) as unknown as Row)}
      if(migrationSpendingBlocked(db,intent.source))throw new Error('your node is moving its balance into a replacement channel. your saved approval has not been sent.')
      // Serialize uncertain personal-node sends. Never let concurrent signed
      // requests reserve more than the observed node balance.
      const withdrawal=db.prepare("SELECT 1 FROM sqlite_master WHERE name='wallet_withdrawals'").get()?db.prepare('SELECT status,expires FROM wallet_withdrawals WHERE payment_id=?').get(nonce):undefined
      if(withdrawal&&(withdrawal.status!=='ready'||Number(withdrawal.expires)<=Date.now()))throw new Error('Withdrawal quote expired. No new payment was sent.')
      const reserved=db.prepare("SELECT amount,max_fee FROM wallet_transfers WHERE source=? AND status NOT IN ('succeeded','failed')").all(intent.source).reduce((sum,row)=>sum+BigInt(row.amount as string)+BigInt(row.max_fee as string),0n)
      if(!(withdrawal&&intent.source==='tap')&&capacity<reserved+amount+fee)throw new Error('Ready Fiber liquidity is reserved by another pending payment.')
      if(hash&&(ledger.payment(hash)||db.prepare('SELECT 1 FROM wallet_transfers WHERE source=? AND hash=?').get(intent.source,hash)))throw new Error('This invoice already has a payment reservation.')
      db.prepare("INSERT INTO wallet_transfers(id,owner,owner_address,source,kind,destination,amount,max_fee,hash,status) VALUES(?,?,?,?,?,?,?,?,?,'reserved')").run(nonce,owner,intent.owner,intent.source,intent.kind,intent.destination,intent.amount,intent.maxFee,hash)
      if(shared)ledger.allocateWallet(nonce,owner,amount,fee,shared.treasuries)
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
    return this.dispatch(db.prepare('SELECT * FROM wallet_transfers WHERE id=?').get(nonce) as unknown as Row)
  }
  private view(row:Row):WalletTransfer{
    const db=this.setup.ledger.db,withdrawal=db.prepare("SELECT 1 FROM sqlite_master WHERE name='wallet_withdrawals'").get()?db.prepare('SELECT status,tx_hash,broadcast_at FROM wallet_withdrawals WHERE payment_id=?').get(row.id):undefined
    const status=withdrawal&&row.status==='succeeded'&&withdrawal.status!=='done'?'onchain-pending':row.status
    const broadcast=withdrawal&&Number(withdrawal.broadcast_at)>0&&['pending','unknown','done'].includes(withdrawal.status as string)
    return {id:row.id,source:row.source,amount:row.amount,hash:row.hash,fee:row.fee,status,...(withdrawal?{withdrawal:true}:{}),...(broadcast?{transactionHash:withdrawal.tx_hash as string}:{}),...(row.status==='failed'?{failureReason:row.failure_reason||'the fiber payment failed. no funds were sent.'}:{})}
  }
  private async dispatch(row:Row):Promise<WalletTransfer>{
    if(['succeeded','failed'].includes(row.status)){
      // Older failed records retain their native hash. Recover the explanation
      // without retrying the payment or reviving a cancelled withdrawal.
      if(row.status==='failed'&&!row.failure_reason&&row.hash)try{
        const node=await this.node(row.source,row.owner,true),result=await node.get(row.hash)
        if(result.payment_hash===row.hash&&result.status==='Failed'&&BigInt(result.fee)===0n){row.failure_reason=paymentFailure(result.failed_error);this.setup.ledger.db.prepare('UPDATE wallet_transfers SET failure_reason=? WHERE id=?').run(row.failure_reason,row.id)}
      }catch{/* A missing explanation never changes the settled failure. */}
      return this.view(row)
    }
    const {db}=this.setup.ledger
    if(row.source==='tap'&&row.status==='reserved')await this.sharedAvailable(row.owner)
    if(row.source==='tap'&&db.prepare("SELECT 1 FROM sqlite_master WHERE name='wallet_withdrawals'").get()&&db.prepare('SELECT 1 FROM wallet_withdrawals WHERE payment_id=?').get(row.id)){
      // A shared-wallet withdrawal reserves ledger credit; it does not send a
      // Fiber payment from Tap to itself. Only the confirmed payout settles it.
      db.prepare("UPDATE wallet_transfers SET status='pending' WHERE id=? AND status='reserved'").run(row.id)
      return this.view(db.prepare('SELECT * FROM wallet_transfers WHERE id=?').get(row.id) as unknown as Row)
    }
    // Recheck node operator permission/identity before every side effect.
    const node=await this.node(row.source,row.owner,true)
    const withdrawal=row.kind==='invoice'&&row.source!=='tap'&&db.prepare("SELECT 1 FROM sqlite_master WHERE name='wallet_withdrawals'").get()?db.prepare('SELECT 1 FROM wallet_withdrawals WHERE payment_id=?').get(row.id):undefined
    const parts=row.status==='reserved'&&withdrawal&&invoiceAllowsMPP(await node.parse(row.destination))?12:1
    const acquired=db.prepare("UPDATE wallet_transfers SET status='submitting' WHERE id=? AND status='reserved'").run(row.id).changes
    try{
      const result:FiberPayment|undefined=acquired?(row.kind==='invoice'?await node.send(row.destination,row.hash!,BigInt(row.amount),BigInt(row.max_fee),parts):await node.keysend(row.destination,reference(row.id),BigInt(row.amount),BigInt(row.max_fee))):row.hash?await node.get(row.hash):await node.findKeysend(reference(row.id))
      if(!result||!/^0x[0-9a-f]{64}$/i.test(result.payment_hash)||(row.hash&&row.hash!==result.payment_hash)||!/^0x[0-9a-f]+$/i.test(result.fee)||BigInt(result.fee)>BigInt(row.max_fee))throw new Error('Uncertain payment result.')
      const status=['Success','Succeeded'].includes(result.status)?'succeeded':result.status==='Failed'?'failed':['Created','Inflight','InFlight'].includes(result.status)?'pending':'unknown'
      if(status==='unknown'||(status==='failed'&&BigInt(result.fee)!==0n))throw new Error('Uncertain payment fee/status.')
      db.exec('BEGIN IMMEDIATE')
      try{
        if(status==='succeeded'){
          let remaining=BigInt(result.fee)
          for(const allocation of db.prepare('SELECT treasury,max_fee FROM wallet_allocations WHERE id=? ORDER BY treasury').all(row.id)){
            const fee=remaining<BigInt(allocation.max_fee as string)?remaining:BigInt(allocation.max_fee as string)
            db.prepare('UPDATE wallet_allocations SET fee=? WHERE id=? AND treasury=?').run(String(fee),row.id,allocation.treasury);remaining-=fee
          }
          if(row.source==='tap'&&remaining>0n)throw new Error('Wallet fee allocation needs reconciliation.')
        }
        db.prepare("UPDATE wallet_transfers SET hash=?,fee=?,status=?,succeeded_at=CASE WHEN ?='succeeded' THEN ? ELSE 0 END WHERE id=? AND status NOT IN ('succeeded','failed')").run(result.payment_hash,String(BigInt(result.fee)),status,status,Date.now(),row.id)
        if(status==='failed')db.prepare('UPDATE wallet_transfers SET failure_reason=? WHERE id=?').run(paymentFailure(result.failed_error),row.id)
        db.exec('COMMIT')
      }catch(error){db.exec('ROLLBACK');throw error}
    }catch{db.prepare("UPDATE wallet_transfers SET status='unknown' WHERE id=? AND status NOT IN ('succeeded','failed')").run(row.id)}
    return this.view(db.prepare('SELECT * FROM wallet_transfers WHERE id=?').get(row.id) as unknown as Row)
  }
  async createInvoice(address:string,source:string,id:string,amountText:string,token:string):Promise<WalletReceiveInvoice>{
    if(!/^[a-zA-Z0-9_-]{16,80}$/.test(id))throw new Error('Use a unique receive request ID.')
    const owner=await this.identity(address),amount=money(amountText),{db}=this.setup.ledger
    if(amount<=0n)throw new Error('Enter a positive CKB amount.')
    if(source!=='tap')await this.balances.balance(owner,source,token)
    const node=await this.node(source,owner,true)
    const prior=db.prepare('SELECT * FROM wallet_receipts WHERE id=?').get(id)
    if(prior){if(prior.owner!==owner||prior.source!==source||prior.amount!==amountText)throw new Error('Receive request already belongs to different details.');return this.invoiceStatus(id)}
    if(Number(db.prepare("SELECT COUNT(*) AS n FROM wallet_receipts WHERE owner=? AND status IN ('creating','open')").get(owner)!.n)>=20)throw new Error('Reset or finish an existing receive invoice first.')
    const preimage=ccc.hexFrom(randomBytes(32)),hash=ccc.hashCkb(preimage)
    db.prepare("INSERT INTO wallet_receipts VALUES(?,?,?,?,?,?,NULL,'creating')").run(id,owner,source,amountText,hash,preimage)
    const result=await node.receive(amount,'Tap wallet receive',preimage)
    this.checkInvoice(result,hash,amount)
    db.prepare("UPDATE wallet_receipts SET invoice=?,status='open' WHERE id=? AND status='creating'").run(result.invoice_address,id)
    return {id,source,amount:amountText,invoice:result.invoice_address,status:'open'}
  }
  private checkInvoice(result:{invoice_address:string;invoice:FiberInvoice},hash:string,amount:bigint){
    const parsed=result.invoice
    if(!result.invoice_address.startsWith('fibt1')||parsed.currency!=='Fibt'||parsed.data.payment_hash!==hash||BigInt(parsed.amount??'0')!==amount||parsed.data.attrs.some(attr=>'udt_script'in attr))throw new Error('Received invoice does not match the saved wallet request.')
  }
  async invoiceStatus(id:string,cancel=false):Promise<WalletReceiveInvoice>{
    const {db}=this.setup.ledger,row=db.prepare('SELECT * FROM wallet_receipts WHERE id=?').get(id)
    if(!row)throw new Error('Wallet receive request not found.')
    if(['paid','cancelled'].includes(row.status as string))return {id,source:row.source as string,amount:row.amount as string,invoice:row.invoice as string,status:row.status as string}
    const node=await this.node(row.source as string,row.owner as string,true)
    let native=await node.invoice(row.hash as string)
    this.checkInvoice(native,row.hash as string,BigInt(row.amount as string))
    if(row.invoice&&row.invoice!==native.invoice_address)throw new Error('Saved wallet invoice changed.')
    if((cancel&&native.status==='Open')||native.status==='Expired')native=await node.call<Awaited<ReturnType<FiberClient['invoice']>>>('cancel_invoice',{payment_hash:row.hash})
    this.checkInvoice(native,row.hash as string,BigInt(row.amount as string))
    const status=native.status==='Paid'?'paid':native.status==='Cancelled'?'cancelled':'open'
    db.prepare('UPDATE wallet_receipts SET invoice=?,status=? WHERE id=? AND status NOT IN (\'paid\',\'cancelled\')').run(native.invoice_address,status,id)
    return {id,source:row.source as string,amount:row.amount as string,invoice:native.invoice_address,status}
  }
  async once(){
    if(this.running)return
    this.running=true
    try{
      for(const row of this.setup.ledger.db.prepare("SELECT * FROM wallet_transfers WHERE status NOT IN ('succeeded','failed')").all())try{await this.dispatch(row as unknown as Row)}catch{/* Durable status remains for reconciliation. */}
      for(const row of this.setup.ledger.db.prepare("SELECT id FROM wallet_receipts WHERE status IN ('creating','open') LIMIT 100").all())try{await this.invoiceStatus(row.id as string)}catch{/* Retain invoice/hash; never recreate after a lost response. */}
    }finally{this.running=false}
  }
}
