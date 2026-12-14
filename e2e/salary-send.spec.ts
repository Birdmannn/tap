import {test,expect} from '@playwright/test'
import {decodeSearch} from '@joyid/common'

for(const width of [1440,390])test(`partial earned salary payment opens in the header, requires JoyID consent, and recovers its original intent at ${width}px`,async({page,context})=>{
 await page.setViewportSize({width,height:900})
 await page.route('https://fonts.googleapis.com/**',route=>route.abort())
 await context.route('https://testnet.joyid.dev/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>JoyID message fixture</title>'}))
 let message='',posts=0
 const nonce='11'.repeat(32),hash=`0x${'22'.repeat(32)}`
 await page.route('http://127.0.0.1:8229/v1/**',async route=>{
  const request=route.request(),url=new URL(request.url()),headers={'Access-Control-Allow-Origin':'http://127.0.0.1:5173','Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
  if(request.method()==='OPTIONS'){await route.fulfill({status:204,headers});return}
  let body:unknown
  if(url.pathname.endsWith('/balance'))body={earned:'500000000',spendable:posts?'100000000':'500000000',reimbursed:'0',operatorExposure:'0'}
  else if(url.pathname.endsWith('/quote')){
   const input=request.postDataJSON();expect(input.invoice).toBe('fibt1fixture');expect(input.maxFee).toBe('0')
   const expiresAt=Date.now()+300000
   message=JSON.stringify({protocol:'tap.payment.intent.v1',network:'testnet',origin:'http://127.0.0.1:5173',owner:input.owner,treasury:input.treasury,paymentHash:hash,amount:'400000000',maxFee:'0',nonce,expiresAt})
   body={nonce,expiresAt,message}
  }else{
   expect(url.pathname).toBe('/v1/payments/pay');posts++
   const input=request.postDataJSON();expect(input.nonce).toBe(nonce);expect(input.signature.signType).toBeDefined()
   if(posts===1){await route.abort();return}
   body={hash,status:'succeeded',amount:'400000000',fee:'0'}
  }
  await route.fulfill({contentType:'application/json',headers,body:JSON.stringify(body)})
 })
 await page.goto('/e2e/fixtures/send.html',{waitUntil:'domcontentloaded'})
 await page.getByRole('button',{name:'send',exact:true}).click()
 const panel=page.locator('.treasury-send-panel')
 await expect(panel).toContainText('available: 5 CKB')
 await page.getByLabel('Fiber invoice',{exact:true}).fill('fibt1fixture')
 await page.getByRole('button',{name:'review Fiber payment',exact:true}).click()
 await expect(panel).toContainText('4 CKB · maximum fee 0 CKB')
 expect(posts).toBe(0)
 const popupPromise=page.waitForEvent('popup')
 await page.getByRole('button',{name:'approve Fiber payment',exact:true}).click()
 const popup=await popupPromise
 await popup.waitForURL(url=>url.origin==='https://testnet.joyid.dev')
 const payload=decodeSearch(new URL(popup.url()).searchParams.get('_data_')!) as {challenge:string}
 expect(payload.challenge).toBe(message)
 await popup.evaluate(()=>window.opener.postMessage({type:'SignMessage',data:{alg:-7,message:'fixture',signature:'fixture'}},'*'))
 await expect(panel.getByRole('alert')).toBeVisible()
 expect(posts).toBe(1)
 const stored=await page.evaluate(()=>Object.keys(sessionStorage).find(key=>key.startsWith('tap.payment.intent.v1:')))
 expect(stored).toBeTruthy()
 await page.getByRole('button',{name:'check saved payment',exact:true}).click()
 await expect(panel).toContainText(`succeeded · ${hash}`)
 expect(posts).toBe(2)
 expect(await page.evaluate(key=>sessionStorage.getItem(key!),stored)).toBeNull()
 await page.getByRole('button',{name:'Close send',exact:true}).click()
 await expect(page.locator('.treasury-send-panel')).toHaveCount(0)
})
