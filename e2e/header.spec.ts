import { test, expect } from '@playwright/test'
import {openTreasury} from './helpers/treasury'

test('header expands on hover, stays open over its content, and overlays the page', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  const header = page.locator('.app-header')
  const trigger = page.getByRole('button', { name: 'About Tap' })
  const content = page.getByText('tap: treasury allowance protocol', { exact: true })
  const before = await page.locator('main').evaluate(el => el.getBoundingClientRect().top + window.scrollY)
  const collapsed = await header.boundingBox()
  await trigger.hover()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.header-backdrop')).toHaveCSS('opacity', '1')
  await expect(page.locator('.header-backdrop')).toHaveCSS('backdrop-filter', 'blur(4px)')
  await content.hover()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(async () => (await header.boundingBox())!.height).toBeGreaterThan(collapsed!.height + 20)
  expect(await page.locator('main').evaluate(el => el.getBoundingClientRect().top + window.scrollY)).toBe(before)
  await page.mouse.move(0, 0)
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.header-backdrop')).toHaveCSS('opacity', '0')
  await expect.poll(async () => (await header.boundingBox())!.height).toBeCloseTo(collapsed!.height, 0)
})

for(const width of [1440,390])test(`wallet about hover overlays the page without moving content at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900})
  await openTreasury(page,'Stationary wallet')
  await page.mouse.click(2,300)
  await page.addStyleTag({content:'.wallet-body { min-height:1600px; }'})
  const header=page.locator('.app-header'),about=page.getByRole('button',{name:'About Tap',exact:true})
  for(const scroll of [0,150]){
    await page.evaluate(y=>scrollTo(0,y),scroll)
    await expect(header).toHaveClass(scroll?/app-header-compact/:/app-header-connected/)
    await header.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)))
    const collapsed=(await header.boundingBox())!.height
    await page.evaluate(()=>{
      const state=window as typeof window&{walletHoverTrace?:{frame:number;positions:number[][]}}
      const trace={frame:0,positions:[] as number[][]};state.walletHoverTrace=trace
      const sample=()=>{
        trace.positions.push([document.querySelector('.wallet-body')!.getBoundingClientRect().top,document.querySelector('.wallet-spendable')!.getBoundingClientRect().top,scrollY])
        trace.frame=requestAnimationFrame(sample)
      };sample()
    })
    await about.hover()
    await expect(about).toHaveAttribute('aria-expanded','true')
    await expect(page.locator('.header-backdrop')).toHaveCSS('opacity','1')
    await expect.poll(async()=>(await header.boundingBox())!.height).toBeGreaterThan(collapsed+15)
    await page.getByText('tap: treasury allowance protocol',{exact:true}).hover()
    await page.mouse.move(0,0)
    await expect(about).toHaveAttribute('aria-expanded','false')
    await expect.poll(async()=>(await header.boundingBox())!.height).toBeCloseTo(collapsed,1)
    const positions=await page.evaluate(()=>{
      const trace=(window as typeof window&{walletHoverTrace:{frame:number;positions:number[][]}}).walletHoverTrace
      cancelAnimationFrame(trace.frame);return trace.positions
    })
    for(const position of positions)for(let index=0;index<position.length;index++)expect(position[index]).toBeCloseTo(positions[0][index],1)
  }
})

test('keyboard focus reveals content and Escape closes it', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  const trigger = page.getByRole('button', { name: 'About Tap' })
  await page.keyboard.press('Tab')
  await expect(trigger).toBeFocused()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Enter')
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Tab')
  const wallet = page.getByRole('button', { name: 'Connect wallet', exact: true })
  await expect(wallet).toBeFocused()
  await expect(wallet).not.toHaveAttribute('aria-expanded')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Shift+Tab')
  await expect(trigger).toBeFocused()
  await page.getByRole('link', { name: 'github', exact: true }).focus()
  await expect(page.getByRole('link', { name: 'github', exact: true })).toBeFocused()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Tab')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
})

test('touch toggles the disclosure and reduced motion removes transitions', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  const trigger = page.getByRole('button', { name: 'About Tap' })
  await trigger.tap()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByText('tap: treasury allowance protocol', { exact: true })).toBeVisible()
  expect(await page.locator('.header-content').evaluate(el => getComputedStyle(el).transitionDuration)).toBe('0s')
  await trigger.tap()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await trigger.tap()
  const heading = (await page.locator('h1').boundingBox())!
  await page.touchscreen.tap(heading.x + heading.width / 2, heading.y + heading.height / 2)
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await context.close()
})

for (const width of [1440, 390]) {
  test(`header stays fixed and compacts around usable icons at ${width}px`, async ({ page }) => {
    // Keep external font loading from pausing the browser's animation timeline.
    await page.route('https://fonts.googleapis.com/**', route => route.abort())
    await page.setViewportSize({ width, height: 500 })
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    const header = page.locator('.app-header')
    const login = page.getByRole('button', { name: 'Connect wallet', exact: true })
    const about = page.getByRole('button', { name: 'About Tap' })
    await expect(login).toHaveAttribute('title', 'connect wallet')
    const full = (await header.boundingBox())!
    const originalMain = await page.locator('main').evaluate(el => el.getBoundingClientRect().top + scrollY)
    await page.evaluate(() => window.scrollTo(0, 200))
    await expect.poll(async () => (await header.boundingBox())!.height).toBeCloseTo(full.height * .75, 0)
    const small = (await header.boundingBox())!
    expect(small.y).toBeCloseTo(full.y, 0)
    expect(small.width).toBeLessThan(full.width / 2)
    expect(small.x + small.width / 2).toBeCloseTo(width / 2, 0)
    const a = (await about.boundingBox())!
    const b = (await login.boundingBox())!
    expect(a.x + a.width).toBeLessThanOrEqual(b.x + 1)
    expect(b.x + b.width).toBeLessThanOrEqual(small.x + small.width)
    expect(await page.locator('main').evaluate(el => el.getBoundingClientRect().top + scrollY)).toBe(originalMain)
    await about.focus()
    await page.keyboard.press('Enter')
    // Focus can itself reveal the panel; ensure it is open without relying on hover position during resizing.
    if (await about.getAttribute('aria-expanded') !== 'true') await page.keyboard.press('Enter')
    await expect(about).toHaveAttribute('aria-expanded', 'true')
    await expect.poll(async () => (await header.boundingBox())!.width).toBeCloseTo(full.width, 0)
    await page.keyboard.press('Escape')
    await page.mouse.move(0, 450)
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect.poll(async () => (await header.boundingBox())!.width).toBeCloseTo(full.width, 0)
    await expect.poll(async () => (await header.boundingBox())!.height).toBeCloseTo(full.height, 0)
  })
}

for (const width of [1440, 390]) {
  test(`compact header stays expanded over every icon until the pointer leaves at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await openTreasury(page, 'Hover persistence')
    await page.mouse.click(2, 300)
    await page.addStyleTag({ content: '.wallet-body { min-height:1600px; }' })
    await page.mouse.move(0, 0)
    await page.evaluate(() => window.scrollTo(0, 150))
    const header = page.locator('.app-header')
    const about = page.getByRole('button', { name: 'About Tap', exact: true })
    await expect(header).toHaveClass(/app-header-compact/)
    await header.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    await about.hover()
    await expect(about).toHaveAttribute('aria-expanded', 'true')
    await header.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    for (const name of ['Wallet', 'Home']) {
      await page.getByRole('link', { name, exact: true }).hover()
      await expect(about).toHaveAttribute('aria-expanded', 'true')
    }
    await page.getByRole('button', { name: 'Disconnect wallet', exact: true }).hover()
    await expect(about).toHaveAttribute('aria-expanded', 'true')
    await page.getByText('tap: treasury allowance protocol', { exact: true }).hover()
    await expect(about).toHaveAttribute('aria-expanded', 'true')
    await page.mouse.move(0, 0)
    await expect(about).toHaveAttribute('aria-expanded', 'false')
    await expect(header).toHaveClass(/app-header-compact/)
  })
}
