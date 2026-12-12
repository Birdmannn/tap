import { test, expect } from '@playwright/test'

for (const width of [1440, 390]) {
  test(`review vanishes/zooms from the form, starts at the top, and preserves editing at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.route('https://fonts.googleapis.com/**', route => route.abort())
    await page.goto('/e2e/fixtures/treasury.html?storage=browser&page=%2Fwallet%2Fsetup', { waitUntil: 'domcontentloaded' })
    await page.getByLabel('Treasury name', { exact: true }).fill('Keep my rhythm')
    await page.getByLabel('Initial deposit minimum (CKB)', { exact: true }).fill('1000')
    await page.getByLabel('Starting payment (CKB)', { exact: true }).fill('10')
    await page.locator('.app-header').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    const surface = page.getByRole('region', { name: 'Treasury setup', exact: true })
    await surface.evaluate(el => el.scrollTo(0, el.scrollHeight))
    const formScroll = await surface.evaluate(el => el.scrollTop)
    expect(formScroll).toBeGreaterThan(500)
    // Capture the first frame without waiting through the incoming animation.
    const firstFrame = await page.getByRole('button', { name: 'Review setup', exact: true }).evaluate(button => {
      ;(button as HTMLButtonElement).click()
      return new Promise<{ top: number; overlays: number; opacity: number; animationCount: number }>(resolve => requestAnimationFrame(() => {
        const slot = document.querySelector<HTMLElement>('#header-setup-slot')!
        const panel = slot.querySelector<HTMLElement>('.treasury-setup-page > .treasury-panel')!
        resolve({ top: slot.scrollTop, overlays: slot.querySelectorAll('.setup-transition-snapshot').length, opacity: Number(getComputedStyle(panel).opacity), animationCount: panel.getAnimations().length })
      }))
    })
    expect(firstFrame.top).toBe(0)
    expect(firstFrame.overlays).toBe(1)
    expect(firstFrame.opacity).toBeLessThan(1)
    expect(firstFrame.animationCount).toBeGreaterThan(0)
    await expect(surface.locator('.setup-transition-snapshot')).toHaveCount(0)
    await expect(surface.locator('.treasury-stage-note')).toHaveCount(0)
    expect(await surface.evaluate(el => el.scrollTop)).toBe(0)
    await expect(page.getByRole('heading', { name: 'Review', exact: true })).toBeInViewport()
    await surface.evaluate(el => el.scrollTo(0, el.scrollHeight))
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(surface.locator('.setup-transition-snapshot')).toHaveCount(0)
    await expect(page.getByLabel('Treasury name', { exact: true })).toHaveValue('Keep my rhythm')
    expect(await surface.evaluate(el => el.scrollTop)).toBeCloseTo(formScroll, 0)
    await page.getByRole('button', { name: 'Review setup', exact: true }).click()
    await expect(surface.locator('.setup-transition-snapshot')).toHaveCount(0)
    expect(await surface.evaluate(el => el.scrollTop)).toBe(0)
    await expect(page.getByRole('heading', { name: 'Review', exact: true })).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('reduced motion opens review at the top without a transition snapshot', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.goto('/e2e/fixtures/treasury.html?storage=browser&page=%2Fwallet%2Fsetup', { waitUntil: 'domcontentloaded' })
  await page.getByLabel('Treasury name', { exact: true }).fill('Still and clear')
  await page.getByLabel('Initial deposit minimum (CKB)', { exact: true }).fill('1000')
  await page.getByLabel('Starting payment (CKB)', { exact: true }).fill('10')
  await page.getByRole('button', { name: 'Review setup', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Review', exact: true })).toBeInViewport()
  await expect(page.locator('.setup-transition-snapshot')).toHaveCount(0)
  expect(await page.locator('#header-setup-slot').evaluate(el => el.scrollTop)).toBe(0)
  expect(await page.locator('.treasury-setup-page > .treasury-panel').evaluate(el => el.getAnimations().length)).toBe(0)
})

test('Escape during the page transition clears its snapshot and can reopen the draft', async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.goto('/e2e/fixtures/treasury.html?storage=browser&page=%2Fwallet%2Fsetup', { waitUntil: 'domcontentloaded' })
  await page.getByLabel('Treasury name', { exact: true }).fill('Keep this draft')
  await page.getByLabel('Initial deposit minimum (CKB)', { exact: true }).fill('1000')
  await page.getByLabel('Starting payment (CKB)', { exact: true }).fill('10')
  await page.getByRole('button', { name: 'Review setup', exact: true }).evaluate(button => {
    ;(button as HTMLButtonElement).click()
    return new Promise<void>(resolve => requestAnimationFrame(() => {
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      resolve()
    }))
  })
  await expect(page.locator('.setup-transition-snapshot')).toHaveCount(0)
  await expect(page.locator('.wallet-feedback-confirmation')).toBeVisible()
  await expect(page.locator('.app-header')).not.toHaveClass(/app-header-setup/)
  await page.getByRole('button', { name: 'back to editing', exact: true }).click()
  await expect(page.getByLabel('Treasury name', { exact: true })).toHaveValue('Keep this draft')
  await expect(page.getByRole('button', { name: 'Review setup', exact: true })).toBeEnabled()
})
