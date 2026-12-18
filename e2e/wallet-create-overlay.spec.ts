import {test,expect} from '@playwright/test'
import {openTreasury} from './helpers/treasury'

for(const width of [1440,390])test(`new treasury keeps the wallet body and scroll in place at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900})
  await openTreasury(page,'Stable creation')
  await expect(page.locator('.wallet-frost')).toHaveCount(0)
  await page.mouse.click(2,300)
  await page.addStyleTag({content:'.wallet-address-list { min-height: 1600px; }'})
  await page.evaluate(()=>scrollTo(0,80))
  const header=page.locator('.app-header')
  await expect(header).toHaveClass(/app-header-compact/)
  await header.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)))
  const before=await page.locator('.wallet-content').evaluate(el=>({y:el.getBoundingClientRect().y,scroll:scrollY}))
  const frames=await page.evaluate(()=>new Promise<{y:number;scroll:number}[]>(resolve=>{
    const samples:{y:number;scroll:number}[]=[]
    const started=performance.now()
    const sample=()=>{
      samples.push({y:document.querySelector('.wallet-content')!.getBoundingClientRect().y,scroll:scrollY})
      if(performance.now()-started>=800)resolve(samples)
      else requestAnimationFrame(sample)
    }
    sample()
    document.querySelector<HTMLButtonElement>('button[aria-label="new treasury"]')!.click()
  }))
  await expect(page.getByRole('form',{name:'New treasury',exact:true})).toBeVisible()
  expect(Math.max(...frames.map(frame=>Math.abs(frame.y-before.y)))).toBeLessThan(1)
  expect(Math.max(...frames.map(frame=>Math.abs(frame.scroll-before.scroll)))).toBeLessThan(1)
  await page.keyboard.press('Escape')
  await expect(header).not.toHaveClass(/app-header-setup/)
  await expect.poll(()=>page.evaluate(()=>scrollY)).toBe(before.scroll)
})
