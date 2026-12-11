import { test, expect } from '@playwright/test'

for (const width of [1440, 390]) {
  test(`commence grows the header into the lifted footer and keeps setup usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.route('https://fonts.googleapis.com/**', route => route.abort())
    await page.goto('/e2e/fixtures/treasury.html', { waitUntil: 'domcontentloaded' })
    const header = page.locator('.app-header')
    const footer = page.locator('footer')
    await expect(page.getByRole('button', { name: 'commence', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'About Tap' }).focus()
    await page.keyboard.press('Escape')
    await page.mouse.move(0, 0)
    const initialFooter = (await footer.boundingBox())!
    const initialHeader = (await header.boundingBox())!
    await page.getByRole('button', { name: 'commence', exact: true }).click()
    await expect(header).toHaveClass(/app-header-setup/)
    await expect(header.getByRole('form', { name: 'New treasury' })).toBeVisible()
    await expect(page.locator('main').getByRole('form', { name: 'New treasury' })).toHaveCount(0)
    await header.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    await footer.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    await expect.poll(async () => {
      const h = (await header.boundingBox())!
      const f = (await footer.boundingBox())!
      return Math.abs(h.y + h.height - f.y)
    }).toBeLessThan(1)
    const stretchedHeader = (await header.boundingBox())!
    const liftedFooter = (await footer.boundingBox())!
    const frost = (await page.locator('.wallet-frost').boundingBox())!
    expect(stretchedHeader.y).toBeCloseTo(initialHeader.y, 0)
    expect(stretchedHeader.height).toBeGreaterThan(initialHeader.height + 300)
    expect(liftedFooter.y).toBeLessThan(initialFooter.y - 8)
    expect(frost.y + frost.height).toBeCloseTo(stretchedHeader.y + stretchedHeader.height, 0)
    await expect(header).toHaveCSS('border-bottom-left-radius', '0px')
    expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('hidden')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `test-results/header-setup-${width}.png` })
    const surface = page.getByRole('region', { name: 'Treasury setup', exact: true })
    await surface.evaluate(el => el.scrollTo(0, el.scrollHeight))
    const cancel = header.getByRole('button', { name: 'Cancel', exact: true })
    await expect(cancel).toBeInViewport()
    await cancel.click()
    await expect(header).not.toHaveClass(/app-header-setup/)
    await expect(page.getByRole('button', { name: 'commence', exact: true })).toBeVisible()
    await expect.poll(async () => (await header.boundingBox())!.height).toBeLessThan(150)
    expect(await page.evaluate(() => document.documentElement.style.overflow)).not.toBe('hidden')
  })
}

test('setup supports reduced motion and Escape closes it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.goto('/e2e/fixtures/treasury.html', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'commence', exact: true }).click()
  await expect(page.locator('.app-header').getByRole('form', { name: 'New treasury' })).toBeVisible()
  await expect(page.locator('footer')).toHaveCSS('animation-name', 'none')
  await expect(page.locator('.header-setup-surface')).toHaveCSS('animation-name', 'none')
  expect(await page.locator('.app-header').evaluate(el => el.getAnimations().length)).toBe(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('.app-header')).not.toHaveClass(/app-header-setup/)
})
