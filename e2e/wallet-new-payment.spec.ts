import {test,expect} from '@playwright/test'
import {openTreasury} from './helpers/treasury'
import {ccc} from '@ckb-ccc/core'

for(const width of [1440,390])test(`saved payment recovery still allows a new send at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900})
  await openTreasury(page,'New payment recovery')
  const owner=await ccc.Address.fromKnownScript(new ccc.ClientPublicTestnet(),ccc.KnownScript.JoyId,`0x0000${'22'.repeat(20)}`).then(address=>address.toString())
  const savedKey=`tap.wallet.payment.v1:${owner}:tap`
  const nonce='77'.repeat(32),message=JSON.stringify({protocol:'tap.wallet.payment.v1',network:'testnet',origin:new URL(page.url()).origin,owner,source:'tap',kind:'keysend',destination:`0x02${'11'.repeat(32)}`,amount:'500000000',maxFee:'0',nonce,expiresAt:Date.now()+300000})
  await page.evaluate(({savedKey,nonce,message})=>sessionStorage.setItem(savedKey,JSON.stringify({quote:{nonce,message,expiresAt:Date.now()+300000},signature:{signType:'JoyId',identity:'fixture',signature:'fixture'}})),{savedKey,nonce,message})
  await page.reload({waitUntil:'domcontentloaded'})
  await page.getByRole('button',{name:'send',exact:true}).click()
  const panel=page.getByRole('region',{name:'Send wallet funds'})
  await expect(panel.getByRole('button',{name:'check saved payment',exact:true})).toBeVisible()
  await panel.getByRole('button',{name:'new payment',exact:true}).click()
  await expect(panel.getByRole('combobox',{name:'Send with',exact:true})).toBeVisible()
  await expect(panel.getByLabel('Invoice',{exact:true})).toBeVisible()
  expect(await page.evaluate(savedKey=>sessionStorage.getItem(savedKey),savedKey)).not.toBeNull()
  await expect(panel.getByRole('button',{name:'Close wallet send',exact:true})).toBeVisible()
})
