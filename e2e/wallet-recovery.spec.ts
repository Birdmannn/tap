import {test,expect} from '@playwright/test'
import {ccc} from '@ckb-ccc/core'
import {openTreasury} from './helpers/treasury'

for(const width of [1440,390])test(`reopening a saved withdrawal recovers its failure without showing a prepared payout as broadcast at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:900})
 await openTreasury(page,'Withdrawal recovery')
 const owner=(await ccc.Address.fromKnownScript(new ccc.ClientPublicTestnet(),ccc.KnownScript.JoyId,`0x0000${'22'.repeat(20)}`)).toString(),nonce='77'.repeat(32),payoutHash=`0x${'99'.repeat(32)}`,fiberHash=`0x${'88'.repeat(32)}`,origin=new URL(page.url()).origin
 const savedKey=`tap.wallet.payment.v1:${owner}:tap`,message=JSON.stringify({protocol:'tap.wallet.payment.v1',network:'testnet',origin,owner,source:'tap',kind:'invoice',destination:'fibt1previouswithdrawal',amount:'500000000000',maxFee:'0',nonce,expiresAt:Date.now()-60000,withdrawal:{id:'old-withdrawal',address:owner,amount:'500000000000',transactionHash:payoutHash,networkFeePaidBy:'tap'}})
 await page.evaluate(({savedKey,nonce,message})=>sessionStorage.setItem(savedKey,JSON.stringify({quote:{nonce,message,expiresAt:Date.now()-60000},signature:{signType:'JoyId',identity:'fixture',signature:'fixture'}})),{savedKey,nonce,message})
 await page.reload({waitUntil:'domcontentloaded'})
 let checks=0,popups=0
 page.on('popup',()=>popups++)
 await page.route('http://127.0.0.1:8229/v1/wallet/transfers/pay',async route=>{
  const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Allow-Methods':'POST,OPTIONS'}
  if(route.request().method()==='OPTIONS'){await route.fulfill({status:204,headers});return}
  checks++;expect(route.request().postDataJSON().nonce).toBe(nonce)
  await route.fulfill({headers,contentType:'application/json',body:JSON.stringify({id:nonce,source:'tap',amount:'500000000000',hash:fiberHash,fee:checks===1?null:'0',status:checks===1?'unknown':'failed',withdrawal:true,...(checks>1?{failureReason:'fiber could not find enough channel liquidity for this payment. your funds remain in your node.'}:{})})})
 })
 await page.getByRole('button',{name:'send',exact:true}).click()
 const panel=page.getByRole('region',{name:'Send wallet funds'})
 await expect(panel.getByRole('status')).toHaveText('checking your saved payment. tap will keep trying.')
 await expect(panel).not.toContainText(payoutHash)
 await expect(panel).not.toContainText(fiberHash)
 await expect(page.locator('.app-toast')).toHaveText('fiber could not find enough channel liquidity for this payment. your funds remain in your node.',{timeout:10000})
 await expect(panel.getByRole('status')).toHaveCount(0)
 expect(await page.evaluate(savedKey=>sessionStorage.getItem(savedKey),savedKey)).toBeNull()
 expect(checks).toBe(2);expect(popups).toBe(0)
 await expect(panel.getByLabel('Invoice',{exact:true})).toBeVisible()
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
