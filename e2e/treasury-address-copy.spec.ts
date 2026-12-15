import { test, expect } from '@playwright/test'
import type { Locator } from '@playwright/test'
import {openTreasury} from './helpers/treasury'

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
  await openTreasury(page, 'Copy test')
  await page.mouse.click(2, 300)
  await expect(page.locator('main')).not.toHaveAttribute('inert')
})

for (const width of [1440, 390, 320]) {
  test(`address keeps its last six characters and copies the full value at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const cell = page.locator('.wallet-treasury-address-row')
    const address = cell.locator('.wallet-treasury-address')
    const full = (await address.getAttribute('aria-label'))!
    // Match loaded font styles whose non-default variants prevent the browser
    // from serializing a font shorthand. Measurement must use longhands.
    await page.addStyleTag({ content: '.wallet-treasury-address { font-family: Arial, sans-serif !important; font-variant-numeric: tabular-nums; font-variant-ligatures: none; }' })
    await expect.poll(() => address.evaluate(el => getComputedStyle(el).font)).toBe('')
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
  await expect(page.locator('.app-toast')).toHaveText('copy failed. please try again.')
  await expect(cell.getByRole('alert')).toHaveCount(0)
  await expect(cell.locator('.treasury-address-copy')).not.toHaveClass(/treasury-address-copied/)
})

test('configuration has no tooltip before or after opening', async ({ page }) => {
  await page.locator('.app-header').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  const config = page.getByRole('button', { name: 'view the saved settings for this treasury.', exact: true })
  await config.hover()
  await expect(config.locator('.treasury-metric-tooltip')).toHaveCount(0)
  await config.click()
  await page.getByRole('button', { name: 'Close configuration', exact: true }).click()
  await page.locator('.app-header').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  await expect(config).toBeFocused()
  await expect(config.locator('.treasury-metric-tooltip')).toHaveCount(0)
})

for (const width of [1440, 390]) {
  test(`last-row tooltips require a click and stay open through tooltip hover at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.locator('.app-header').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    const metric = page.locator('.wallet-treasury-metrics > .treasury-metric-click').first()
    const tooltip = metric.locator('.treasury-metric-tooltip')
    await metric.hover()
    await expect(tooltip).toHaveCSS('opacity', '0')
    await metric.click()
    await expect(tooltip).toBeVisible()
    await tooltip.hover()
    await expect(tooltip).toBeVisible()
    await page.mouse.move(2, 300)
    await expect(tooltip).toHaveCSS('opacity', '0')
    await metric.focus()
    await expect(tooltip).toHaveCSS('opacity', '0')
    await metric.press('Enter')
    await expect(tooltip).toBeVisible()
    await metric.press('Escape')
    await expect(tooltip).toHaveCSS('opacity', '0')
    const status = page.locator('.wallet-treasury-status')
    const hitArea = status.locator('.treasury-metric-icon')
    await hitArea.hover()
    const cellBox = (await status.boundingBox())!
    const hoverBox = (await hitArea.boundingBox())!
    expect(hoverBox.height).toBeCloseTo(cellBox.height, 0)
    expect(hoverBox.width).toBeCloseTo(cellBox.width - 1, 0)
    await expect(hitArea).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.016)')
    const rateTooltip = hitArea.locator('.treasury-metric-tooltip')
    await expect(rateTooltip).toHaveCSS('opacity', '0')
    await hitArea.click()
    await expect(rateTooltip).toBeVisible()
    await rateTooltip.hover()
    await expect(rateTooltip).toBeVisible()
    await page.mouse.move(2, 300)
    await expect(rateTooltip).toHaveCSS('opacity', '0')
    expect(await rateTooltip.evaluate(el => parseFloat(getComputedStyle(el).transitionDuration) > 0)).toBe(true)
    await metric.hover()
    const underline = await metric.locator('.treasury-metric-content').evaluate(el => {
      const style = getComputedStyle(el, '::after')
      return { left: style.left, right: style.right, bottom: style.bottom, opacity: style.opacity }
    })
    expect(underline).toMatchObject({ left: '0px', right: '0px', bottom: '-2px' })

  })
}
