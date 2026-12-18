import {ccc} from '@ckb-ccc/core'
import type {TreasurySetup} from './treasurySetup.ts'
import type {TreasuryDepositEntry,TreasuryDepositHistory} from '../src/treasuryHistory.ts'

export async function treasuryDepositHistory(setup:TreasurySetup,treasury:string,owner:string,cursor?:string):Promise<TreasuryDepositHistory>{
  if(!/^0x[0-9a-f]{64}$/.test(treasury)||cursor&&(!/^0x[0-9a-f]+$/i.test(cursor)||cursor.length>2048))throw new Error('Invalid treasury history request.')
  if(!setup.ledger.db.prepare('SELECT 1 FROM treasury_setups WHERE treasury=? AND owner=?').get(treasury,owner))throw new Error('This treasury does not belong to the selected wallet.')
  const {client,ledger}=setup
  const lock=ccc.Script.from({codeHash:setup.deployment.codeHash,hashType:'data1',args:treasury})
  const hasTable=(name:string)=>Boolean(ledger.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
  const fiber=hasTable('treasury_deposits')?ledger.db.prepare("SELECT hash,amount,tx_hash,status,raw FROM treasury_deposits WHERE treasury=? AND owner=? AND status IN ('paid','submitting','unknown','funding','funded')").all(treasury,owner):[]
  const [tip,page]=await Promise.all([client.getTipHeader(),client.findTransactionsPaged({script:lock,scriptType:'lock',scriptSearchMode:'exact',groupByTransaction:true},'desc',50,cursor)])
  const entries:TreasuryDepositEntry[]=[],included=new Set<string>()
  const seen=new Set<string>()
  const candidates=page.transactions.filter(row=>{
    if(seen.has(row.txHash))return false
    seen.add(row.txHash)
    if(!row.cells.some(cell=>!cell.isInput))return false
    // Saved maintenance outputs can be inspected locally. Accrual/claim/state
    // outputs are not deposits, and must not require a full RPC per minute.
    const job=hasTable('chain_jobs')?ledger.db.prepare('SELECT raw FROM chain_jobs WHERE hash=? AND treasury=?').get(row.txHash,treasury):undefined
    if(!job)return true
    const tx=ccc.Transaction.from(JSON.parse(job.raw as string))
    return tx.hash()!==row.txHash||tx.outputs.some((output,index)=>output.lock.eq(lock)&&!output.type&&tx.outputsData[index]==='0x')
  })
  for(let start=0;start<candidates.length;start+=4){
    const results=await Promise.all(candidates.slice(start,start+4).map(async row=>{
      const receipt=await client.getTransactionNoCache(row.txHash)
      if(receipt?.status!=='committed'||!receipt.blockHash)return []
      if(receipt.transaction.hash()!==row.txHash)throw new Error('Treasury transaction identity mismatch.')
      const header=await client.getHeaderByHash(receipt.blockHash)
      if(!header||header.number!==row.blockNumber||(await client.getHeaderByNumberNoCache(header.number))?.hash!==receipt.blockHash)return []
      const confirmations=Number(tip.number>=header.number?tip.number-header.number+1n:0n)
      const result:TreasuryDepositEntry[]=[]
      for(const [index,output] of receipt.transaction.outputs.entries()){
        if(!output.lock.eq(lock)||output.type||receipt.transaction.outputsData[index]!=='0x'||output.capacity<=0n)continue
        const linked=fiber.find(record=>{
          if(record.tx_hash!==row.txHash||record.amount!==String(output.capacity)||!record.raw)return false
          const saved=ccc.Transaction.from(JSON.parse(record.raw as string))
          return saved.hash()===row.txHash&&saved.outputs[index]?.eq(output)&&saved.outputsData[index]==='0x'
        })
        if(linked)included.add(linked.hash as string)
        result.push({id:`${row.txHash}:${index}`,type:linked?'fiber':'onchain',amount:String(output.capacity),status:confirmations>=6?'confirmed':'confirming',transactionHash:row.txHash,outputIndex:index,timestamp:Number(header.timestamp),confirmations,...(linked?{paymentHash:linked.hash as string}:{})})
      }
      return result
    }))
    entries.push(...results.flat())
  }
  // Paid Fiber receipts awaiting backing are visible as pending, never as
  // spendable salary. Unpaid/cancelled invoices and private preimages stay out.
  if(!cursor)for(const record of fiber){
    if(record.status==='funded'||included.has(record.hash as string))continue
    entries.unshift({id:`fiber:${record.hash}`,type:'fiber',amount:record.amount as string,status:'awaiting-backing',paymentHash:record.hash as string,timestamp:null,confirmations:0,...(record.tx_hash?{transactionHash:record.tx_hash as string}:{})})
  }
  return {treasury,entries,...(page.transactions.length===50&&page.lastCursor!==cursor?{nextCursor:page.lastCursor}:{})}
}
