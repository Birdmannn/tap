import {test,expect} from '@playwright/test'

test('toast insertion and dismissal move the open header content smoothly',async({page})=>{
  await page.clock.install()
  await page.route('https://fonts.googleapis.com/**',route=>route.abort())
  await page.goto('/e2e/fixtures/treasury.html?wallet&load=empty',{waitUntil:'domcontentloaded'})
  await page.clock.runFor(1000)
  const header=page.locator('.app-header'),panel=page.locator('#header-panel'),toast=page.locator('.app-toast')
  await expect(toast).toHaveText('no treasuries found')
  const openHeight=(await header.boundingBox())!.height
  const slot=page.locator('.wallet-feedback-slot'),constant=panel.locator('.header-content-row')
  await expect(slot).toHaveClass(/wallet-feedback-slot-visible/)
  await expect.poll(async()=>((await slot.boundingBox())?.height??0)).toBeGreaterThan(0)
  await page.clock.runFor(10_000)
  await expect(toast).toHaveCount(0)
  await expect(slot).not.toHaveClass(/wallet-feedback-slot-visible/)
  await page.clock.runFor(400)
  const closedHeight=(await header.boundingBox())!.height
  expect(closedHeight).toBeLessThan(openHeight)
  await expect(constant).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
