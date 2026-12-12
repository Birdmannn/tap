import { test, expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

async function expectTailFits(address: Locator, full: string) {
  await expect(address.locator('.treasury-address-tail')).toHaveText(full.slice(-6))
  await expect.poll(() => address.evaluate(el => {
    const tail = el.querySelector('.treasury-address-tail')!.getBoundingClientRect()
    const line = el.getBoundingClientRect()
    return tail.right <= line.right - 1 && tail.left >= line.left && tail.bottom <= line.bottom
  })).toBe(true)
}

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.goto('/e2e/fixtures/treasury.html?storage=browser&page=%2Fwallet%2Fsetup', { waitUntil: 'domcontentloaded' })
  await page.getByLabel('Treasury name', { exact: true }).fill('Copy test')
  await page.getByLabel('Initial deposit minimum (CKB)', { exact: true }).fill('1000')
  await page.getByLabel('Starting payment (CKB)', { exact: true }).fill('10')
  await page.getByRole('button', { name: 'Review setup', exact: true }).click()
  await page.getByRole('button', { name: 'Save treasury', exact: true }).click()
  await expect(page.locator('.wallet-treasury-grid')).toHaveCount(1)
  await page.mouse.click(2, 300)
  await expect(page.locator('main')).not.toHaveAttribute('inert')
})

for (const width of [1440, 390, 320]) {
  test(`address keeps its last six characters and copies the full value at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const cell = page.locator('.wallet-treasury-address-row')
    const address = cell.locator('.wallet-treasury-address')
    const full = (await address.getAttribute('aria-label'))!
    await expect.poll(async () => {
      const display = (await address.textContent())!
      const [prefix, suffix] = display.split('...')
      return full.startsWith(prefix) && suffix === full.slice(-6)
    }).toBe(true)
    expect(await address.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expectTailFits(address, full)
    const button = cell.locator('.treasury-address-copy')
    await cell.hover()
    await expect(button).toHaveCSS('opacity', '1')
    await expect(button).toHaveCSS('backdrop-filter', 'blur(4px)')
    await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(button).toHaveCSS('color', 'rgb(0, 0, 0)')
    await expect(button.locator('.treasury-address-copy-icon')).toHaveCSS('color', 'rgb(0, 0, 0)')
    await expect(button.locator('.treasury-address-check-icon')).toHaveCSS('color', 'rgb(0, 0, 0)')
    await button.click()
    await expect(cell.getByRole('button', { name: 'treasury address copied', exact: true })).toBeVisible()
    await expect(cell.locator('.treasury-address-check-icon')).toHaveCSS('opacity', '1')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(full)
    await expect(button).toBeVisible({ timeout: 3000 })
    await page.mouse.move(1, 1)
    await expect(button).toBeFocused()
    await expect(button).toHaveCSS('backdrop-filter', 'none')
    await expect(button).toHaveCSS('opacity', '0')
    await expect(button).toHaveClass(/treasury-address-copied/)
    // Keyboard focus still reveals the copy action without a pointer hover.
    await page.keyboard.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(button).toBeFocused()
    await expect(button).toHaveCSS('backdrop-filter', 'blur(4px)')
    await expect(button).toHaveCSS('opacity', '1')
    await page.getByRole('button', { name: 'view the saved settings for this treasury.', exact: true }).click()
    const configAddress = page.locator('.treasury-config-panel .wallet-treasury-address')
    await expect(configAddress).toHaveAttribute('aria-label', full)
    await expect(configAddress).toContainText(full.slice(-6))
    await expectTailFits(configAddress, full)
    // Fractional widths and a resized header must still reserve the entire tail.
    await page.locator('.treasury-config-panel .treasury-address-cell').evaluate(el => { (el as HTMLElement).style.width = 'calc(100% - 0.7px)' })
    await expectTailFits(configAddress, full)
    const headerBlur = await page.locator('.header-backdrop').evaluate(el => getComputedStyle(el).backdropFilter)
    await page.locator('.treasury-config-panel .treasury-address-cell').hover()
    await expect(page.locator('.treasury-config-panel .treasury-address-copy')).toHaveCSS('backdrop-filter', headerBlur)
    await page.locator('.app-header').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    await page.mouse.move(1, 1)
    await page.screenshot({ path: `test-results/treasury-address-config-${width}.png` })
    await page.locator('.treasury-config-panel').getByRole('button', { name: 'copy treasury address', exact: true }).click()
    await expect(page.locator('.treasury-config-panel .treasury-address-copy')).toHaveClass(/treasury-address-copied/)
    await expect(page.locator('.treasury-config-panel .treasury-address-copy-icon')).toHaveCSS('color', 'rgb(255, 255, 255)')
    await expect(page.locator('.treasury-config-panel .treasury-address-check-icon')).toHaveCSS('color', 'rgb(255, 255, 255)')
    await page.mouse.move(1, 1)
    await expect(page.locator('.treasury-config-panel .treasury-address-copy')).toBeFocused()
    await expect(page.locator('.treasury-config-panel .treasury-address-copy')).toHaveCSS('backdrop-filter', 'none')
    await expect(page.locator('.treasury-config-panel .treasury-address-copy')).toHaveCSS('opacity', '0')
    await page.getByRole('button', { name: 'Close configuration', exact: true }).click()
    await expectTailFits(address, full)
    await expect(address).toHaveCSS('text-overflow', 'clip')
    await page.locator('.app-header').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    await page.locator('footer').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    await page.mouse.move(1, 1)
    await page.screenshot({ path: `test-results/treasury-address-wallet-${width}.png` })
  })
}

test('clipboard failure shows an error without a success tick', async ({ page }) => {
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Clipboard denied') } })
  const cell = page.locator('.wallet-treasury-address-row')
  await cell.getByRole('button', { name: 'copy treasury address', exact: true }).click()
  await expect(cell.getByRole('alert')).toHaveText('copy failed. please try again.')
  await expect(cell.locator('.treasury-address-copy')).not.toHaveClass(/treasury-address-copied/)
})
