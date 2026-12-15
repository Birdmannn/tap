import {test} from 'node:test'
import assert from 'node:assert/strict'
import {NodeReadSessionStore,NODE_READ_STORAGE_PREFIX} from './nodeReadSession'

const node=`0x02${'11'.repeat(32)}`,otherNode=`0x03${'22'.repeat(32)}`
const session=()=>({publicKey:node,token:'33'.repeat(32),expiresAt:Date.now()+86400_000})
function storage(){
  const values=new Map<string,string>()
  return {values,get length(){return values.size},key:(index:number)=>[...values.keys()][index]??null,getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value)},removeItem:(key:string)=>{values.delete(key)}}
}
test('read sessions survive a reload, remain owner/node scoped, and expire',()=>{
  const disk=storage(),first=new NodeReadSessionStore(()=>disk),grant=session()
  first.remember('owner',grant)
  const reloaded=new NodeReadSessionStore(()=>disk)
  assert.deepEqual(reloaded.get('owner',node),grant)
  assert.equal(reloaded.get('different-owner',node),undefined)
  assert.equal(reloaded.get('owner',otherNode),undefined)
  const key=`${NODE_READ_STORAGE_PREFIX}owner:${node}`
  disk.setItem(key,JSON.stringify({owner:'owner',...grant,expiresAt:Date.now()-1}))
  reloaded.invalidate(key)
  assert.equal(reloaded.get('owner',node),undefined)
  assert.equal(disk.getItem(key),null)
})
test('logout clears only the selected owner and late responses cannot restore a grant',()=>{
  const disk=storage(),store=new NodeReadSessionStore(()=>disk),grant=session()
  disk.setItem('wallet-preference','keep')
  store.remember('owner',grant);store.remember('other-owner',grant)
  assert.equal(store.forget('owner').length,1)
  assert.equal(store.get('owner',node),undefined)
  assert.equal(store.renew('owner',node,grant.token,Date.now()+7*86400_000),false)
  assert.equal(disk.values.size,2)
  assert.equal(disk.getItem('wallet-preference'),'keep')
  assert.deepEqual(new NodeReadSessionStore(()=>disk).get('other-owner',node),grant)
})
test('automatic renewal persists expiry and cannot overwrite a newer approval',()=>{
  const disk=storage(),store=new NodeReadSessionStore(()=>disk),grant=session(),expiresAt=Date.now()+7*86400_000
  store.remember('owner',grant)
  assert.equal(store.renew('owner',node,grant.token,expiresAt),true)
  assert.equal(new NodeReadSessionStore(()=>disk).get('owner',node)?.expiresAt,expiresAt)
  const newer={...grant,token:'44'.repeat(32)};store.remember('owner',newer)
  assert.equal(store.renew('owner',node,grant.token,expiresAt),false)
  assert.equal(store.get('owner',node)?.token,newer.token)
})
test('blocked storage does not break this page’s read grant or logout',()=>{
  const store=new NodeReadSessionStore(()=>{throw new Error('Storage denied')}),grant=session()
  assert.equal(store.remember('owner',grant),true)
  assert.deepEqual(store.get('owner',node),grant)
  assert.deepEqual(store.forget('owner'),[grant])
  assert.equal(store.get('owner',node),undefined)
})
test('corrupt or transplanted owner/node grants are not restored',()=>{
  const disk=storage(),store=new NodeReadSessionStore(()=>disk),key=`${NODE_READ_STORAGE_PREFIX}owner:${node}`
  for(const raw of ['null','{broken',JSON.stringify({owner:'other',...session()}),JSON.stringify({owner:'owner',...session(),publicKey:otherNode})]){
    disk.setItem(key,raw);assert.equal(store.get('owner',node),undefined)
  }
})
