import { test, expect } from '@playwright/test'

for (const width of [1440, 390]) {
  test(`empty wallet keeps its frosted body and footer at the viewport bottom at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.route('https://fonts.googleapis.com/**', route => route.abort())
    await page.clock.install()
    await page.goto('/e2e/fixtures/treasury.html?wallet&load=empty', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('status', { name: 'Loading treasuries' })).toBeVisible()
    await page.clock.runFor(1000)
    await expect(page.getByRole('button', { name: 'commence', exact: true })).toBeVisible()
    await expect(page.locator('.app-toast')).toHaveText('no treasuries found')
    await expect(page.locator('.header-content .wallet-feedback')).toHaveText('no treasuries found')
    await expect(page.locator('.header-content-row')).toBeVisible()
    await expect(page.locator('.header-content-row')).toContainText('tap: treasury allowance protocol')
    await expect(page.locator('.header-socials')).toContainText('discord')
    await expect(page.locator('.header-socials a')).toHaveText('github')
    await expect(page.locator('.app-toast > span')).toHaveCSS('color', 'rgb(255, 255, 255)')
    await expect(page.locator('.app-header')).toHaveClass(/app-header-expanded/)
    const footer = (await page.locator('footer').boundingBox())!
    expect(footer.y + footer.height).toBeCloseTo(844, 0)
    await expect(page.locator('.wallet-frost')).toBeVisible()
    await expect.poll(async () => {
      const header = (await page.locator('.app-header').boundingBox())!
      const blur = (await page.locator('.wallet-frost').boundingBox())!
      return Math.abs(blur.y - (header.y + header.height) - header.y)
    }).toBeLessThan(1)
    await page.clock.runFor(3100)
    await expect(page.locator('.app-toast')).toHaveCount(0)
    await expect.poll(async () => {
      const header = (await page.locator('.app-header').boundingBox())!
      const blur = (await page.locator('.wallet-frost').boundingBox())!
      return Math.abs(blur.y - (header.y + header.height) - header.y)
    }).toBeLessThan(1)
    // Automatic refresh must not replace the confirmed empty state with a spinner.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.clock.runFor(100)
    await expect(page.getByRole('status', { name: 'Loading treasuries' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'commence', exact: true })).toBeVisible()
    await page.clock.runFor(600)
    await page.clock.runFor(25_300)
    await expect(page.getByRole('status', { name: 'Loading treasuries' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'commence', exact: true })).toBeVisible()
    await expect(page.locator('.app-toast')).toHaveCount(0)
    await page.getByRole('button', { name: 'commence', exact: true }).click()
    await expect(page).toHaveURL(/page=%2Fwallet%2Fsetup/)
    await page.clock.runFor(1200)
    await expect(page.locator('.app-header').getByRole('form', { name: 'New treasury' })).toBeVisible()
    await expect(page.locator('.wallet-frost')).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'commence', exact: true })).toHaveCount(0)
  })
}

test('a stalled treasury lookup times out with a red toast and offers retry', async ({ page }) => {
  await page.clock.install()
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.goto('/e2e/fixtures/treasury.html?wallet&load=timeout', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('status', { name: 'Loading treasuries' })).toBeVisible()
  await page.clock.runFor(20_100)
  await expect(page.locator('.app-toast')).toContainText('errors: treasury request timed out')
  await expect(page.locator('.app-toast > span')).toHaveCSS('color', 'rgb(248, 113, 113)')
  await expect(page.getByRole('button', { name: 'retry', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'commence', exact: true })).toHaveCount(0)
  await expect(page.locator('.wallet-frost')).toBeVisible()
})
