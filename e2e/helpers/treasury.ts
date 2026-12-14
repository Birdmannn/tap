import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { ccc } from '@ckb-ccc/core'
import { decodeSearch } from '@joyid/common'
import type {} from '../fixtures/treasury'

export async function openTreasury(page: Page, name: string) {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.goto('/e2e/fixtures/treasury.html', {waitUntil:'domcontentloaded'})
  await expect(page.getByRole('button',{name:'commence',exact:true})).toBeEnabled()
  await page.evaluate(name=>window.tapTreasuryTest.seed(name),name)
  await page.reload({waitUntil:'domcontentloaded'})
  await expect(page.getByRole('listitem',{name:`Treasury ${name}`})).toBeVisible()
}

export async function fillTreasury(page: Page, name: string) {
  await page.getByLabel('Treasury name',{exact:true}).fill(name)
  await page.getByLabel('Initial deposit minimum (CKB)',{exact:true}).fill('1000')
  await page.getByLabel('Starting payment (CKB)',{exact:true}).fill('10')
}

export async function approveTreasury(page: Page, tamper=false) {
  const opened=page.waitForEvent('popup')
  await page.getByRole('button',{name:'Approve in JoyID',exact:true}).click()
  const popup=await opened
  await popup.waitForURL(url=>url.origin==='https://testnet.joyid.dev',{waitUntil:'domcontentloaded'})
  const payload=decodeSearch(new URL(popup.url()).searchParams.get('_data_')!) as {tx:ccc.TransactionLike}
  const tx=ccc.Transaction.from(payload.tx)
  tx.setWitnessArgs(0,{lock:`0x${'11'.repeat(100)}`})
  if(tamper)tx.outputs[1].capacity-=1n
  await popup.evaluate(value=>window.opener.postMessage({type:'SignCkbRawTx',data:{tx:value}},'*'),JSON.parse(tx.stringify()))
}

export async function confirmTreasury(page: Page, name: string) {
  await expect(page.getByRole('heading',{name:'Creating your treasury',exact:true})).toBeVisible()
  await page.evaluate(()=>window.tapTreasuryTest.confirm())
  await page.getByRole('button',{name:'Check status',exact:true}).click()
  await expect(page.getByRole('listitem',{name:`Treasury ${name}`})).toBeVisible()
}
