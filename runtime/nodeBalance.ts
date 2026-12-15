import {createHash,randomBytes} from 'node:crypto'
import {ccc} from '@ckb-ccc/core'
import {verifyOwnerIntent} from './auth.ts'
import {FiberClient} from './fiber.ts'
import {TreasurySetup} from './treasurySetup.ts'
import {nodePublicKey} from '../src/treasuryRecipient.ts'

export const NODE_READ_IDLE_MS=7*86400_000
const RENEW_INTERVAL_MS=5*60_000
export class NodeReadAuthorizationError extends Error {}

export class NodeBalances {
  constructor(readonly setup:TreasurySetup,readonly origin:string){
    setup.ledger.db.exec(`CREATE TABLE IF NOT EXISTS node_read_intents(nonce TEXT PRIMARY KEY,message TEXT NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS node_read_owners(public_key TEXT PRIMARY KEY,owner TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS node_read_sessions(hash TEXT PRIMARY KEY,owner TEXT NOT NULL,public_key TEXT NOT NULL,expires INTEGER NOT NULL,chain_hash TEXT NOT NULL);`)
    if(!setup.ledger.db.prepare('PRAGMA table_info(node_read_sessions)').all().some(c=>c.name==='chain_hash'))setup.ledger.db.exec("ALTER TABLE node_read_sessions ADD COLUMN chain_hash TEXT NOT NULL DEFAULT ''")
  }
  private profile(publicKey:string){
    const profile=this.setup.connections.find(c=>c.publicKey===publicKey)
    if(!profile)throw new Error('An authorized read connection to this node has not been configured. Its public key alone cannot reveal its balance.')
    return profile
  }
  async quote(ownerAddress:string,treasury:string){
    const owner=(await ccc.Address.fromString(ownerAddress,this.setup.client)).script.hash()
    const account=this.setup.ledger.db.prepare('SELECT * FROM treasury_setups WHERE treasury=? AND owner=?').get(treasury,owner)
    if(!account?.public_key)throw new Error('Choose a confirmed treasury that pays your personal node.')
    const profile=this.profile(account.public_key as string)
    const granted=this.setup.ledger.db.prepare('SELECT owner FROM node_read_owners WHERE public_key=?').get(profile.publicKey)
    if((profile.ownerLockHash&&profile.ownerLockHash!==owner)||(granted&&granted.owner!==owner)||(!profile.ownerLockHash&&!profile.allowLocalOwnerEnrollment))throw new Error('This node has not authorized this JoyID owner to read its balance.')
    const nonce=randomBytes(32).toString('hex'),expiresAt=Date.now()+300_000
    const message=JSON.stringify({protocol:'tap.node.balance.v1',network:'testnet',origin:this.origin,owner:ownerAddress,treasury,publicKey:profile.publicKey,nonce,expiresAt,purpose:'read spendable CKB across ready channels; no permission to send funds'})
    const db=this.setup.ledger.db
    db.prepare('DELETE FROM node_read_intents WHERE expires<?').run(Date.now())
    db.prepare('INSERT INTO node_read_intents VALUES(?,?,?,0)').run(nonce,message,expiresAt)
    return {nonce,message,expiresAt}
  }
  async connect(nonce:string,signature:ccc.Signature,fetcher:typeof fetch=fetch){
    const db=this.setup.ledger.db,intent=db.prepare('SELECT * FROM node_read_intents WHERE nonce=?').get(nonce)
    if(!intent||intent.used||Number(intent.expires)<=Date.now())throw new Error('Node read approval expired. Request a new approval.')
    const data=JSON.parse(intent.message as string) as {owner:string;publicKey:string}
    const owner=await verifyOwnerIntent(intent.message as string,signature,data.owner,fetcher),profile=this.profile(data.publicKey)
    const fiber=new FiberClient(profile.rpcUrl,profile.token),info=await fiber.call<{pubkey:string;chain_hash:string}>('node_info')
    if(nodePublicKey(info.pubkey)!==profile.publicKey||info.chain_hash!==(await this.setup.client.getHeaderByNumberNoCache(0))?.hash)throw new Error('The node read connection has the wrong identity or network.')
    // Completion requires an actual successful balance read, not just node_info.
    await fiber.outboundCKB()
    const token=randomBytes(32).toString('hex'),expiresAt=Date.now()+NODE_READ_IDLE_MS,hash=createHash('sha256').update(token).digest('hex')
    db.exec('BEGIN IMMEDIATE')
    try{
      const granted=db.prepare('SELECT owner FROM node_read_owners WHERE public_key=?').get(profile.publicKey)
      if((profile.ownerLockHash&&profile.ownerLockHash!==owner)||(granted&&granted.owner!==owner)||(!profile.ownerLockHash&&!profile.allowLocalOwnerEnrollment))throw new Error('The node read connection belongs to another owner.')
      if(!db.prepare('UPDATE node_read_intents SET used=1 WHERE nonce=? AND used=0 AND expires>?').run(nonce,Date.now()).changes)throw new Error('Node read approval was already used.')
      db.prepare('INSERT OR IGNORE INTO node_read_owners VALUES(?,?)').run(profile.publicKey,owner)
      db.prepare('DELETE FROM node_read_sessions WHERE expires<?').run(Date.now())
      db.prepare('INSERT INTO node_read_sessions(hash,owner,public_key,expires,chain_hash) VALUES(?,?,?,?,?)').run(hash,owner,profile.publicKey,expiresAt,info.chain_hash)
      db.prepare('INSERT INTO node_balance_checks VALUES(?,?,?) ON CONFLICT(public_key,owner) DO UPDATE SET checked_at=excluded.checked_at').run(profile.publicKey,owner,Date.now())
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
    return {token,expiresAt,publicKey:profile.publicKey}
  }
  revoke(token:string){
    if(!/^[0-9a-f]{64}$/.test(token))throw new NodeReadAuthorizationError('A valid node read session is required.')
    // The bearer can revoke only itself. Do not remove the standing salary
    // destination/owner grant or another browser's balance-read sessions.
    this.setup.ledger.db.prepare('DELETE FROM node_read_sessions WHERE hash=?').run(createHash('sha256').update(token).digest('hex'))
  }
  async balance(owner:string,publicKey:string,token:string){
    if(!/^[0-9a-f]{64}$/.test(token))throw new NodeReadAuthorizationError('Connect your node to authorize balance reading.')
    const hash=createHash('sha256').update(token).digest('hex')
    const session=this.setup.ledger.db.prepare('SELECT chain_hash,expires FROM node_read_sessions WHERE hash=? AND owner=? AND public_key=? AND expires>?').get(hash,owner,publicKey,Date.now())
    if(!session)throw new NodeReadAuthorizationError('Connect your node to authorize balance reading.')
    const profile=this.setup.connections.find(c=>c.publicKey===publicKey)
    if(!profile||(profile.ownerLockHash&&profile.ownerLockHash!==owner)||(!profile.ownerLockHash&&!profile.allowLocalOwnerEnrollment)||this.setup.ledger.db.prepare('SELECT owner FROM node_read_owners WHERE public_key=?').get(publicKey)?.owner!==owner){this.revoke(token);throw new NodeReadAuthorizationError('Node read authorization changed; reconnect with the approved owner.')}
    const fiber=new FiberClient(profile.rpcUrl,profile.token)
    const info=await fiber.call<{pubkey:string;chain_hash:string}>('node_info')
    if(nodePublicKey(info.pubkey)!==publicKey||info.chain_hash!==session.chain_hash){this.revoke(token);throw new NodeReadAuthorizationError('Node identity or network changed; reconnect with the approved node.')}
    const amount=await fiber.outboundCKB()
    const db=this.setup.ledger.db,now=Date.now()
    db.exec('BEGIN IMMEDIATE')
    let expiresAt:number
    try{
      // Recheck after RPC: logout/revocation during a slow node read must not
      // recreate the session, extend it, or return that private balance.
      const current=db.prepare('SELECT expires FROM node_read_sessions WHERE hash=? AND owner=? AND public_key=? AND expires>?').get(hash,owner,publicKey,now)
      if(!current||db.prepare('SELECT owner FROM node_read_owners WHERE public_key=?').get(publicKey)?.owner!==owner)throw new NodeReadAuthorizationError('Connect your node to authorize balance reading.')
      expiresAt=Number(current.expires)
      if(expiresAt<now+NODE_READ_IDLE_MS-RENEW_INTERVAL_MS){expiresAt=now+NODE_READ_IDLE_MS;db.prepare('UPDATE node_read_sessions SET expires=? WHERE hash=?').run(expiresAt,hash)}
      db.prepare('INSERT INTO node_balance_checks VALUES(?,?,?) ON CONFLICT(public_key,owner) DO UPDATE SET checked_at=excluded.checked_at').run(publicKey,owner,now)
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
    return {source:publicKey,amount:String(amount),asset:'ckb',updatedAt:now,sessionExpiresAt:expiresAt}
  }
}
