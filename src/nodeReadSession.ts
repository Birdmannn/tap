// Balance-read capabilities only; server expiry/revocation is authoritative.
export interface NodeReadSession {token:string;expiresAt:number;publicKey:string}
type SessionStorage=Pick<Storage,'getItem'|'setItem'|'removeItem'|'key'|'length'>
export const NODE_READ_STORAGE_PREFIX='tap.node.balance.v2:'

export class NodeReadSessionStore {
  private sessions=new Map<string,NodeReadSession>()
  private listeners=new Set<()=>void>()
  private storage:()=>SessionStorage|undefined
  constructor(storage:()=>SessionStorage|undefined){this.storage=storage}
  private key(owner:string,node:string){return `${NODE_READ_STORAGE_PREFIX}${owner}:${node}`}
  private valid(session:NodeReadSession,node:string){return session&&session.publicKey===node&&/^0x0[23][0-9a-f]{64}$/i.test(node)&&/^[0-9a-f]{64}$/.test(session.token)&&Number.isSafeInteger(session.expiresAt)&&session.expiresAt>Date.now()}
  private emit(){for(const listener of this.listeners)listener()}
  subscribe(listener:()=>void){this.listeners.add(listener);return()=>{this.listeners.delete(listener)}}
  invalidate(key:string|null){if(key===null)this.sessions.clear();else this.sessions.delete(key);this.emit()}
  get(owner:string,node:string):NodeReadSession|undefined {
    const key=this.key(owner,node),cached=this.sessions.get(key)
    if(cached&&this.valid(cached,node))return cached
    this.sessions.delete(key)
    try{
      const raw=this.storage()?.getItem(key)
      if(raw){const {owner:storedOwner,...session}=JSON.parse(raw);if(storedOwner===owner&&this.valid(session,node)){this.sessions.set(key,session);return session}this.storage()?.removeItem(key)}
    }catch{/* An active in-memory session still works when storage is blocked. */}
  }
  remember(owner:string,session:NodeReadSession){
    if(!owner||!this.valid(session,session.publicKey))return false
    const key=this.key(owner,session.publicKey),prior=this.sessions.get(key)
    if(prior?.token===session.token&&prior.expiresAt===session.expiresAt)return true
    this.sessions.set(key,session)
    try{this.storage()?.setItem(key,JSON.stringify({owner,...session}))}catch{/* Keep the grant usable for this page if storage is blocked. */}
    this.emit();return true
  }
  renew(owner:string,node:string,token:string,expiresAt:number){
    const current=this.get(owner,node)
    // A response after logout or a newer approval cannot restore the old grant.
    if(!current||current.token!==token)return false
    if(Number.isSafeInteger(expiresAt)&&expiresAt>current.expiresAt)return this.remember(owner,{...current,expiresAt})
    return true
  }
  forget(owner?:string|null,node?:string){
    const keys=new Set(this.sessions.keys()),removed:NodeReadSession[]=[]
    try{const storage=this.storage();if(storage)for(let i=0;i<storage.length;i++){const key=storage.key(i);if(key?.startsWith(NODE_READ_STORAGE_PREFIX))keys.add(key)}}catch{/* Clear memory even if storage access fails. */}
    const prefix=owner?`${NODE_READ_STORAGE_PREFIX}${owner}:`:NODE_READ_STORAGE_PREFIX
    for(const key of keys){
      if(!key.startsWith(prefix)||(node&&key!==this.key(owner??'',node)))continue
      let session=this.sessions.get(key)
      try{if(!session){const raw=this.storage()?.getItem(key);if(raw)session=JSON.parse(raw)}this.storage()?.removeItem(key)}catch{/* Logout must not depend on writable browser storage. */}
      if(session&&/^[0-9a-f]{64}$/.test(session.token))removed.push(session)
      this.sessions.delete(key)
    }
    this.emit();return removed
  }
}

const store=new NodeReadSessionStore(()=>typeof localStorage==='undefined'?undefined:localStorage)
if(typeof window!=='undefined')window.addEventListener('storage',event=>{if(event.key===null||event.key.startsWith(NODE_READ_STORAGE_PREFIX))store.invalidate(event.key)})
export const nodeReadSession=(owner:string,node:string)=>store.get(owner,node)
export const rememberNodeRead=(owner:string,session:NodeReadSession)=>store.remember(owner,session)
export const renewNodeRead=(owner:string,node:string,token:string,expiresAt:number)=>store.renew(owner,node,token,expiresAt)
export const forgetNodeReads=(owner?:string|null,node?:string)=>store.forget(owner,node)
export const subscribeNodeReads=(listener:()=>void)=>store.subscribe(listener)
