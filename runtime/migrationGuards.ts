import type {DatabaseSync} from 'node:sqlite'
import {channelSpendable} from './fiber.ts'
import type {FiberChannel} from './fiber.ts'
import {nodePublicKey} from '../src/treasuryRecipient.ts'

export function migrationDonors(job:{donor_ids?:unknown;new_id?:unknown}):string[]{
  const ids=typeof job.donor_ids==='string'?JSON.parse(job.donor_ids) as string[]:[]
  return ids.length?ids:typeof job.new_id==='string'?[job.new_id]:[]
}

// Reserve only the circular payment's remaining principal and fees. Salary can
// use every other ready channel and the unreserved buffer in donor channels.
export function salaryChannels(db:DatabaseSync,channels:FiberChannel[],publicKey:string){
  const available=new Map(channels.map(c=>[c.channel_id,channelSpendable(c)]))
  const exists=db.prepare("SELECT 1 FROM sqlite_master WHERE name='channel_migrations'").get()
  if(exists)for(const job of db.prepare("SELECT * FROM channel_migrations WHERE public_key=? AND phase NOT IN ('done','failed','confirming')").all(publicKey)){
    const old=channels.find(c=>c.channel_id===job.old_id)
    available.set(job.old_id as string,0n)
    const fees=db.prepare("SELECT fee FROM channel_migration_payments WHERE migration_id=? AND status='succeeded'").all(job.id).reduce((n,r)=>n+BigInt(r.fee as string),0n)
    let protectedAmount=BigInt(old?.remote_balance??'0')+(BigInt(job.fee_limit as string)>fees?BigInt(job.fee_limit as string)-fees:0n)
    for(const id of migrationDonors(job)){
      const capacity=available.get(id)??0n,hold=capacity<protectedAmount?capacity:protectedAmount
      available.set(id,capacity-hold);protectedAmount-=hold
    }
  }
  return channels.filter(c=>nodePublicKey(c.pubkey)===publicKey&&(available.get(c.channel_id)??0n)>0n).map(channel=>({channel,available:available.get(channel.channel_id)!}))
}

export function migrationSpendingBlocked(db:DatabaseSync,source:string){
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='channel_migrations'").get())return false
  return Boolean(db.prepare("SELECT 1 FROM channel_migrations WHERE phase IN ('migrating','closing','settling') AND (?='tap' OR public_key=?)").get(source,source))
}
