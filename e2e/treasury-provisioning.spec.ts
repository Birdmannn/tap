import {test,expect} from '@playwright/test'
import {approveTreasury,fillTreasury} from './helpers/treasury'
import {decodeSearch} from '@joyid/common'
import {ccc} from '@ckb-ccc/core'
const key='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'

test('a personal-node treasury remains in setup until channel success and cannot expose a deposit address early',async({page})=>{
 await page.route('https://fonts.googleapis.com/**',route=>route.abort())
 await page.context().route('https://testnet.joyid.dev/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>JoyID fixture</title>'}))
 await page.goto('/e2e/fixtures/treasury.html?setup=read-pending',{waitUntil:'domcontentloaded'})
 await page.getByRole('button',{name:'commence',exact:true}).click()
 await fillTreasury(page,'Channel setup')
 await page.getByRole('radio',{name:'I have a node',exact:true}).check()
 await page.getByLabel('Fiber node public key',{exact:true}).fill(key)
 await page.getByRole('button',{name:'Review setup',exact:true}).click()
 await approveTreasury(page)
 await expect(page.getByRole('heading',{name:'Creating your treasury'})).toBeVisible()
 await expect(page.locator('.treasury-pending')).toContainText('0/6 confirmations')
 await page.evaluate(()=>window.tapTreasuryTest.confirmations(1))
 await page.evaluate(()=>window.tapTreasuryTest.confirm())
 for(const count of [1,3,5]){
  await page.evaluate(count=>window.tapTreasuryTest.confirmations(count),count)
  await page.getByRole('button',{name:'Check status',exact:true}).click()
  await expect(page.locator('.treasury-pending')).toContainText(`${count}/6 confirmations`)
  await expect(page.locator('.treasury-pending')).not.toContainText('waiting for channel acceptance')
 }
 await page.evaluate(()=>window.tapTreasuryTest.confirmations(6))
 await page.getByRole('button',{name:'Check status',exact:true}).click()
 await expect(page.locator('.treasury-pending')).toContainText('6/6 confirmations')
 await expect(page.locator('.treasury-pending')).toContainText('waiting for channel acceptance')
 await expect(page.locator('.wallet-treasury-address')).toHaveCount(0)
 expect(await page.evaluate(()=>window.tapTreasuryTest.submissions().length)).toBe(1)
 await page.evaluate(()=>window.tapTreasuryTest.serviceReady(true))
 await page.getByRole('button',{name:'Check status',exact:true}).click()
 await expect(page.locator('.treasury-pending')).toContainText('connect your node balance')
 await expect(page.locator('.wallet-treasury-address')).toHaveCount(0)
 const readButton=page.locator('.treasury-pending').getByRole('button',{name:'connect node balance',exact:true})
 await expect(readButton).toHaveText('')
 await expect(readButton.locator('svg')).toHaveAttribute('stroke-width','2.5')
 await readButton.hover()
 expect(await readButton.evaluate(button=>getComputedStyle(button,'::after').opacity)).toBe('1')
 expect(await readButton.locator('svg').evaluate(icon=>getComputedStyle(icon).width)).toBe(await page.getByRole('link',{name:'Wallet',exact:true}).locator('svg').evaluate(icon=>getComputedStyle(icon).width))
 await page.evaluate(()=>window.tapTreasuryTest.holdSetupChecks(true))
 await page.getByRole('button',{name:'Check status',exact:true}).click()
 await expect.poll(()=>page.evaluate(()=>window.tapTreasuryTest.waitingSetupChecks())).toBeGreaterThan(0)
 await expect(page.locator('.treasury-pending')).toContainText('6/6 confirmations · channel ready; connect your node balance')
 await expect(page.locator('.treasury-pending')).not.toContainText('preparing treasury setup')
 await page.evaluate(()=>window.tapTreasuryTest.holdSetupChecks(false))
 await page.evaluate(()=>window.tapTreasuryTest.rejectNodeRead('Signing key does not belong to this JoyID wallet.'))
 const failedPopupOpened=page.waitForEvent('popup')
 await readButton.click()
 const failedPopup=await failedPopupOpened
 await failedPopup.waitForURL(url=>url.origin==='https://testnet.joyid.dev')
 await failedPopup.evaluate(()=>window.opener.postMessage({type:'SignMessage',data:{alg:-7,message:'fixture',signature:'fixture'}},'*'))
 await expect(page.locator('.app-header .app-toast[role="alert"]')).toHaveText('signing key does not belong to this joyid wallet.')
 await expect(page.locator('.header-content')).toContainText('tap: treasury allowance protocol')
 await expect(page.locator('.treasury-pending')).toBeVisible()
 await expect(page.locator('.app-header')).toHaveClass(/app-header-setup/)
 await page.evaluate(()=>{window.tapTreasuryTest.rejectNodeRead(undefined);window.tapTreasuryTest.confirmations(20)})
 const popupOpened=page.waitForEvent('popup')
 await readButton.click()
 const popup=await popupOpened
 await popup.waitForURL(url=>url.origin==='https://testnet.joyid.dev')
 const readIntent=decodeSearch(new URL(popup.url()).searchParams.get('_data_')!) as {challenge:string}
 expect(JSON.parse(readIntent.challenge).protocol).toBe('tap.node.balance.v1')
 await popup.evaluate(()=>window.opener.postMessage({type:'SignMessage',data:{alg:-7,message:'fixture',signature:'fixture'}},'*'))
 await expect(page.locator('.app-toast')).toContainText('node balance connected')
 await expect(page.locator('.app-header')).not.toHaveClass(/app-header-setup/,{timeout:2000})
 expect(new URL(page.url()).searchParams.get('page')).toBe('/wallet')
 await expect(page.locator('.wallet-treasury-address')).toHaveCount(1)
 expect(await page.evaluate(()=>window.tapTreasuryTest.submissions().length)).toBe(1)
})

for(const width of [1440,390])test(`node balance requires read approval and updates live in CKB at ${width}px`,async({page,context})=>{
 await page.setViewportSize({width,height:900})
 await page.route('https://fonts.googleapis.com/**',route=>route.abort())
 await context.route('https://testnet.joyid.dev/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>JoyID read fixture</title>'}))
 await page.goto('/e2e/fixtures/treasury.html',{waitUntil:'domcontentloaded'})
 await expect(page.getByRole('button',{name:'commence',exact:true})).toBeEnabled()
 await page.evaluate(key=>window.tapTreasuryTest.seed('Node balance',{mode:'node',publicKey:key}),key)
 let amount='90100000000',challenge='',reads=0
 const appOrigin=new URL(page.url()).origin
 const token='88'.repeat(32),nonce='77'.repeat(32)
 await page.route('http://127.0.0.1:8229/v1/**',async route=>{
  const request=route.request(),url=new URL(request.url()),headers={'Access-Control-Allow-Origin':appOrigin,'Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
  if(request.method()==='OPTIONS'){await route.fulfill({status:204,headers});return}
  let result:unknown
  if(url.pathname.endsWith('/setups')){
   const ownerAddress=url.searchParams.get('owner')!,client=new ccc.ClientPublicTestnet(),owner=(await ccc.Address.fromString(ownerAddress,client)).script.hash()
   const treasury=await page.evaluate(()=>{
    const saved=JSON.parse(sessionStorage.getItem('tap-test-ledger')!);const state=saved.cells.map((c:string)=>JSON.parse(c)).find((c:{outputData:string})=>c.outputData.startsWith('0x5441505245533032'));return state
   })
   const type=ccc.Cell.from(treasury).cellOutput.type!
   result={setups:[{treasury:type.hash(),owner,recipient:{mode:'node',publicKey:key},status:'ready',ready:true,message:'treasury ready'}]}
  }else if(url.pathname.endsWith('/treasuries')){result={activities:[]}
  }else if(url.pathname.endsWith('/quote')){
   const input=request.postDataJSON(),expiresAt=Date.now()+300000
   challenge=JSON.stringify({protocol:'tap.node.balance.v1',network:'testnet',origin:appOrigin,owner:input.owner,treasury:input.treasury,publicKey:key,nonce,expiresAt})
   result={nonce,message:challenge,expiresAt}
  }else if(url.pathname.endsWith('/connect')){
   expect(request.postDataJSON().nonce).toBe(nonce)
   result={token,expiresAt:Date.now()+900000,publicKey:key}
  }else if(url.pathname.endsWith('/balance')){
   expect(request.headers().authorization).toBe(`Bearer ${token}`);reads++
   result={source:key,amount,asset:'ckb',updatedAt:Date.now()}
  }else throw new Error('Unexpected API request '+url.pathname)
  await route.fulfill({contentType:'application/json',headers,body:JSON.stringify(result)})
 })
 await page.goto('/e2e/fixtures/treasury.html?service=external',{waitUntil:'domcontentloaded'})
 const section=page.getByRole('region',{name:'Total spendable balance',exact:true})
 await expect(section.getByText('connect your node to read its spendable balance',{exact:true})).toHaveCount(1)
 await expect(section).not.toContainText('your connected node')
 await expect(section.locator('.wallet-spendable-value > span').nth(1)).toHaveText('CKB')
 expect(reads).toBe(0)
 const opened=page.waitForEvent('popup')
 await section.getByRole('button',{name:'connect node balance',exact:true}).click()
 const popup=await opened;await popup.waitForURL(url=>url.origin==='https://testnet.joyid.dev')
 const payload=decodeSearch(new URL(popup.url()).searchParams.get('_data_')!) as {challenge:string}
 expect(payload.challenge).toBe(challenge)
 await popup.evaluate(()=>window.opener.postMessage({type:'SignMessage',data:{alg:-7,message:'fixture',signature:'fixture'}},'*'))
 await expect(section.locator('.wallet-spendable-value > span').first()).toHaveText('901')
 await expect(section).not.toContainText('your connected node')
 await expect(section.getByText('connect your node to read its spendable balance',{exact:true})).toHaveCount(0)
 amount='90600000000'
 await expect(section.locator('.wallet-spendable-value > span').first()).toHaveText('906')
 amount='0'
 await expect(section.locator('.wallet-spendable-value > span').first()).toHaveText('0')
 await page.getByRole('link',{name:'Home',exact:true}).click()
 await expect(page.locator('.wallet-body')).toHaveCount(0)
 await page.getByRole('link',{name:'Wallet',exact:true}).click()
 await expect(section.locator('.wallet-spendable-value > span').first()).toHaveText('0')
 await expect(section.getByRole('button',{name:'connect node balance',exact:true})).toHaveCount(0)
 expect(reads).toBeGreaterThanOrEqual(3)
 expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('tap.node.balance.v2:')))).toHaveLength(1)
})
