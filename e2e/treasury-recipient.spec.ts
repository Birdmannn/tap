import { test, expect } from '@playwright/test'
import {approveTreasury,confirmTreasury} from './helpers/treasury'

const publicKey = '0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
for (const width of [1440,390]) {
  test(`recipient options survive review, back, save, reload and configuration at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:900})
      await page.route('https://fonts.googleapis.com/**',route=>route.abort())
    await page.context().route('https://testnet.joyid.dev/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>JoyID fixture</title>'}))
    await page.goto('/e2e/fixtures/treasury.html?page=%2Fwallet%2Fsetup',{waitUntil:'domcontentloaded'})
    await page.getByLabel('Treasury name',{exact:true}).fill('My node salary')
    await page.getByLabel('Initial deposit minimum (CKB)',{exact:true}).fill('1000')
    await page.getByLabel('Starting payment (CKB)',{exact:true}).fill('100')
    await expect(page.getByRole('radio',{name:"I don't have a node",exact:true})).toBeChecked()
    const key=page.getByLabel('Fiber node public key',{exact:true})
    await expect(key).toHaveCount(0)
    await page.getByRole('radio',{name:'I have a node',exact:true}).check()
    await key.fill('ckt1notanode')
    await page.getByRole('button',{name:'Review setup',exact:true}).click()
    await expect(page.locator('.app-toast[role="alert"]')).toContainText('compressed fiber node public key')
    await key.fill(publicKey)
    await page.getByRole('radio',{name:"I don't have a node",exact:true}).check()
    await expect(key).toHaveCount(0)
    await page.getByRole('radio',{name:'I have a node',exact:true}).check()
    await expect(key).toHaveValue(publicKey)
    await page.getByRole('button',{name:'Review setup',exact:true}).click()
    await expect(page.getByRole('definition').filter({hasText:publicKey})).toHaveCount(1)
    await expect(page.locator('.review-detail')).toHaveCount(12)
    await page.getByRole('button',{name:'Back',exact:true}).click()
    await expect(key).toHaveValue(publicKey)
    await page.getByRole('button',{name:'Review setup',exact:true}).click()
    await approveTreasury(page)
    await confirmTreasury(page,'My node salary')
    await page.reload({waitUntil:'domcontentloaded'})
    await page.getByRole('button',{name:'view the saved settings for this treasury.',exact:true}).click()
    await expect(page.locator('.treasury-config-panel')).toContainText(publicKey)
    expect(await page.locator('.treasury-config-panel').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
    const previewKeys=await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('tap.treasury.browser.')))
    expect(previewKeys).toHaveLength(0)

  })
}
