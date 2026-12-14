import {test,expect} from '@playwright/test'
import {approveTreasury,confirmTreasury,fillTreasury} from './helpers/treasury'

for(const width of [1440,390]){
  test(`retired browser mode cannot save a preview and old records are preserved at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:900})
      await page.route('https://fonts.googleapis.com/**',route=>route.abort())
    await page.context().route('https://testnet.joyid.dev/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>JoyID fixture</title>'}))
    await page.goto('/e2e/fixtures/treasury.html?storage=browser',{waitUntil:'domcontentloaded'})
    const previous=JSON.stringify({id:'old-preview',plan:{name:'Old browser preview'}})
    await page.evaluate(raw=>localStorage.setItem('tap.treasury.browser.v1:preserved-preview',raw),previous)
    await page.reload({waitUntil:'domcontentloaded'})
    await expect(page.getByRole('listitem',{name:'Treasury Old browser preview'})).toHaveCount(0)
    await expect(page.getByRole('button',{name:'commence',exact:true})).toBeEnabled()
    await page.getByRole('button',{name:'commence',exact:true}).click()
    await expect(page.getByRole('form',{name:'New treasury',exact:true})).not.toContainText('saved in this browser')
    await fillTreasury(page,'Actual commitment')
    await page.getByRole('button',{name:'Review setup',exact:true}).click()
    await expect(page.getByRole('button',{name:'Save treasury',exact:true})).toHaveCount(0)
    await approveTreasury(page)
    await confirmTreasury(page,'Actual commitment')
    expect(await page.evaluate(()=>localStorage.getItem('tap.treasury.browser.v1:preserved-preview'))).toBe(previous)
    expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('tap.treasury.browser.')))).toEqual(['tap.treasury.browser.v1:preserved-preview'])
  })
}
