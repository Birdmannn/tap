import {test,expect} from '@playwright/test'
import {ccc} from '@ckb-ccc/core'
import type {Page} from '@playwright/test'
import type {} from './fixtures/treasury'

const key='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',token='88'.repeat(32)
async function setup(page:Page){
  await page.route('https://fonts.googleapis.com/**',route=>route.abort())
  await page.context().route('https://testnet.joyid.dev/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>JoyID read consent fixture</title>'}))
  await page.goto('/e2e/fixtures/treasury.html',{waitUntil:'domcontentloaded'})
  await expect(page.getByRole('button',{name:'commence',exact:true})).toBeEnabled()
  await page.evaluate(key=>window.tapTreasuryTest.seed('Read session',{mode:'node',publicKey:key}),key)
  const serialized=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('tap-test-ledger')!).cells.find((raw:string)=>JSON.parse(raw).outputData.startsWith('0x5441505245533032')))
  const treasuryHash=ccc.Cell.from(JSON.parse(serialized)).cellOutput.type!.hash()
  const appOrigin=new URL(page.url()).origin
  const state={amount:'90000000000',approvals:0,reads:0,offline:false,revoked:false,expiresAt:Date.now()+7*86400_000,funding:'confirming',fundingReads:0,fundingAttempt:'11111111-1111-4111-8111-111111111111',fundingEta:300}
  await page.route('http://127.0.0.1:8229/v1/**',async route=>{
    const request=route.request(),url=new URL(request.url()),headers={'Access-Control-Allow-Origin':appOrigin,'Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
    if(request.method()==='OPTIONS'){await route.fulfill({status:204,headers});return}
    let body:unknown,status=200
    if(url.pathname.endsWith('/setups')){
      const client=new ccc.ClientPublicTestnet(),owner=(await ccc.Address.fromString(url.searchParams.get('owner')!,client)).script.hash()
      body={setups:[{treasury:treasuryHash,owner,recipient:{mode:'node',publicKey:key},ready:true,status:'ready',message:'treasury ready'}]}
    }else if(url.pathname.endsWith('/treasuries'))body={activities:[]}
    else if(url.pathname==='/v1/wallet/receive'){
      state.fundingReads++
      body={source:key,publicKey:key,onchainAddress:'ckt1fundingfixture',canSend:true,canInvoice:true,keysend:true,help:'Confirmed funds above your working reserve automatically fund channels.',autoFunding:{enabled:true,status:state.funding,message:state.funding==='ready'?'channel funding completed. its available CKB is included in your node balance.':'waiting for six confirmations on your on-chain funds.',...(state.funding==='funding'?{attemptId:state.fundingAttempt,etaSeconds:state.fundingEta}:{})}}
    }
    else if(url.pathname.endsWith('/quote')){
      const input=request.postDataJSON(),nonce='77'.repeat(32),expiresAt=Date.now()+300000
      body={nonce,expiresAt,message:JSON.stringify({protocol:'tap.node.balance.v1',network:'testnet',origin:appOrigin,owner:input.owner,treasury:input.treasury,publicKey:key,nonce,expiresAt})}
    }else if(url.pathname.endsWith('/connect')){state.approvals++;state.revoked=false;body={publicKey:key,token,expiresAt:state.expiresAt}}
    else if(url.pathname.endsWith('/balance')){
      expect(request.headers().authorization).toBe(`Bearer ${token}`);state.reads++
      if(state.revoked){status=401;body={error:'Connect your node to authorize balance reading.'}}
      else if(state.offline){status=400;body={error:'Node RPC is temporarily unavailable.'}}
      else body={source:key,amount:state.amount,asset:'ckb',updatedAt:Date.now(),sessionExpiresAt:state.expiresAt}
    }else throw new Error('Unexpected session fixture request '+url.pathname)
    await route.fulfill({status,contentType:'application/json',headers,body:JSON.stringify(body)})
  })
  await page.goto('/e2e/fixtures/treasury.html?service=external',{waitUntil:'domcontentloaded'})
  const section=page.getByRole('region',{name:'Total spendable balance',exact:true})
  const popupOpened=page.waitForEvent('popup');await section.getByRole('button',{name:'connect node balance',exact:true}).click()
  const popup=await popupOpened;await popup.waitForURL(url=>url.origin==='https://testnet.joyid.dev')
  await popup.evaluate(()=>window.opener.postMessage({type:'SignMessage',data:{alg:-7,message:'fixture',signature:'fixture'}},'*'))
  await expect(section.locator('.wallet-spendable-value > span').first()).toHaveText('900')
  return {state,section}
}

for(const width of [1440,390])test(`automatic funding status refreshes and ready channel balance appears at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900})
  const {state,section}=await setup(page)
  const balance=page.locator('.wallet-spendable-value > span').first()
  await section.getByRole('button',{name:'receive',exact:true}).click()
  const panel=page.getByRole('region',{name:'Receive wallet funds',exact:true})
  await panel.getByRole('combobox',{name:'Receive with',exact:true}).click()
  await panel.getByRole('option',{name:'On-chain CKB',exact:true}).click()
  await expect(panel).toContainText('Deposits wait for six confirmations')
  await expect(panel.getByRole('status',{name:'Automatic channel funding',exact:true})).toHaveText('waiting for six confirmations on your on-chain funds.')
  await expect(balance).toHaveText('900')
  state.funding='ready';state.amount='569900000000'
  await expect(panel.getByRole('status',{name:'Automatic channel funding',exact:true})).toContainText('channel funding completed')
  await expect(balance).toHaveText('5699')
  expect(state.fundingReads).toBeGreaterThanOrEqual(2)
  await panel.getByRole('button',{name:'Close wallet receive',exact:true}).click()
  await expect(panel).toHaveCount(0)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

for(const width of [1440,390])test(`receive funding toast gives an ETA once per attempt across polls and reopening at ${width}px`,async({page})=>{
  test.setTimeout(45000)
  await page.setViewportSize({width,height:900})
  const {state,section}=await setup(page)
  await section.getByRole('button',{name:'receive',exact:true}).click()
  const panel=page.getByRole('region',{name:'Receive wallet funds',exact:true}),toast=page.locator('.app-toast')
  await expect(panel).toBeVisible()
  state.funding='funding'
  await expect(toast).toHaveText('channel funding started. your balance should update soon. estimated wait: about 5 minutes; confirmations may take longer.')
  await expect(toast).toHaveCount(0,{timeout:10000})
  const reads=state.fundingReads
  state.fundingEta=120
  await expect.poll(()=>state.fundingReads).toBeGreaterThan(reads)
  await expect(toast).toHaveCount(0)
  await panel.getByRole('button',{name:'Close wallet receive',exact:true}).click()
  await page.locator('.app-header').evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)))
  await section.getByRole('button',{name:'receive',exact:true}).click()
  await expect(panel).toBeVisible()
  const reopened=state.fundingReads
  await expect.poll(()=>state.fundingReads).toBeGreaterThan(reopened)
  await expect(toast).toHaveCount(0)
  state.fundingAttempt='22222222-2222-4222-8222-222222222222';state.fundingEta=150
  await expect(toast).toContainText('estimated wait: about 3 minutes')
  expect(await toast.textContent()).toBe((await toast.textContent())!.toLowerCase())
})

for(const width of [1440,390])test(`read access survives reload and renewal, keeps working after RPC recovery, and clears on revocation at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async(value:string)=>sessionStorage.setItem('tap-test-copied-node',value)}}))
  const {state,section}=await setup(page)
  await section.getByRole('button',{name:'copy node public key',exact:true}).click()
  expect(await page.evaluate(()=>sessionStorage.getItem('tap-test-copied-node'))).toBe(key)
  await expect(page.locator('.app-toast')).toContainText('node public key copied')
  await expect(section.getByRole('button',{name:'copy node public key',exact:true}).locator('svg')).toHaveClass(/lucide-check/)
  await page.reload({waitUntil:'domcontentloaded'})
  await expect(section.locator('.wallet-spendable-value > span').first()).toHaveText('900')
  await expect(section.getByRole('button',{name:'connect node balance',exact:true})).toHaveCount(0)
  expect(state.approvals).toBe(1)
  state.expiresAt+=300000;state.amount='90500000000'
  await expect(section.locator('.wallet-spendable-value > span').first()).toHaveText('905')
  await expect.poll(()=>page.evaluate(()=>{
    const key=Object.keys(localStorage).find(key=>key.startsWith('tap.node.balance.v2:'))!
    return JSON.parse(localStorage.getItem(key)!).expiresAt
  })).toBe(state.expiresAt)
  state.offline=true
  await expect(page.locator('.app-toast')).toContainText('temporarily unavailable')
  await expect(section).not.toContainText('temporarily unavailable')
  const firstErrorId=await page.evaluate(()=>document.querySelector('.app-toast')?.textContent)
  await page.clock.install()
  await page.clock.runFor(6000)
  await expect(page.locator('.app-toast')).toHaveCount(0)
  await page.clock.runFor(3000)
  await expect(page.locator('.app-toast')).toHaveCount(0)
  expect(firstErrorId).toContain('temporarily unavailable')
  await expect(section.getByRole('button',{name:'connect node balance',exact:true})).toHaveCount(0)
  state.offline=false;state.amount='90600000000'
  await page.clock.runFor(2000)
  await expect(section.locator('.wallet-spendable-value > span').first()).toHaveText('906')
  expect(state.approvals).toBe(1)
  state.revoked=true
  await page.clock.runFor(2000)
  await expect(section.getByRole('button',{name:'connect node balance',exact:true})).toBeVisible()
  await expect(section.locator('.wallet-spendable-value > span').first()).toHaveText('0')
  expect(await page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('tap.node.balance.v2:')))).toHaveLength(0)
})

test('extended inactivity requires fresh consent without trying the expired capability',async({page})=>{
  const {state,section}=await setup(page)
  await page.evaluate(()=>{
    const key=Object.keys(localStorage).find(key=>key.startsWith('tap.node.balance.v2:'))!,session=JSON.parse(localStorage.getItem(key)!)
    localStorage.setItem(key,JSON.stringify({...session,expiresAt:Date.now()-1}))
  })
  const reads=state.reads
  await page.reload({waitUntil:'domcontentloaded'})
  await expect(section.getByRole('button',{name:'connect node balance',exact:true})).toBeVisible()
  expect(state.reads).toBe(reads);expect(state.approvals).toBe(1)
})

test('wallet logout removes and revokes persisted read access',async({page,context})=>{
  await page.route('https://fonts.googleapis.com/**',route=>route.abort())
  await context.route('https://testnet.joyid.dev/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>JoyID login fixture</title>'}))
  await page.goto('/',{waitUntil:'domcontentloaded'})
  const client=new ccc.ClientPublicTestnet(),address=(await ccc.Address.fromKnownScript(client,ccc.KnownScript.JoyId,`0x0000${'22'.repeat(20)}`)).toString(),origin=new URL(page.url()).origin
  let revoked=false
  await page.route('http://127.0.0.1:8229/v1/node-balance/revoke',async route=>{
    const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Allow-Methods':'POST,OPTIONS'}
    if(route.request().method()==='OPTIONS'){await route.fulfill({status:204,headers});return}
    expect(route.request().headers().authorization).toBe(`Bearer ${token}`);revoked=true
    await route.fulfill({headers,contentType:'application/json',body:JSON.stringify({revoked:true})})
  })
  const opened=page.waitForEvent('popup');await page.getByRole('button',{name:'Connect wallet',exact:true}).click()
  const popup=await opened;await popup.waitForURL(url=>url.origin==='https://testnet.joyid.dev')
  await popup.evaluate(address=>window.opener.postMessage({type:'Auth',data:{address,pubkey:`04${'11'.repeat(64)}`,keyType:'main_key',alg:-7}},'*'),address)
  await expect(page.getByRole('button',{name:'Disconnect wallet',exact:true})).toBeVisible()
  await page.evaluate(({address,key,token})=>localStorage.setItem(`tap.node.balance.v2:${address}:${key}`,JSON.stringify({owner:address,publicKey:key,token,expiresAt:Date.now()+86400_000})),{address,key,token})
  await page.getByRole('button',{name:'Disconnect wallet',exact:true}).click()
  await expect.poll(()=>revoked).toBe(true)
  expect(await page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('tap.node.balance.v2:')))).toHaveLength(0)
  await expect(page.getByRole('button',{name:'Connect wallet',exact:true})).toBeVisible()
})
