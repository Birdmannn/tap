import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import type {} from './fixtures/treasury'

async function open(page: Page) {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  // Browser setup must not depend on a working treasury RPC/indexer.
  await page.goto('/e2e/fixtures/treasury.html?storage=browser&load=timeout&page=%2Fwallet%2Fsetup', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('form', { name: 'New treasury', exact: true })).toBeVisible()
}

async function review(page: Page, name: string) {
  if (!await page.getByRole('form', { name: 'New treasury', exact: true }).isVisible()) {
    const url = new URL(page.url())
    url.searchParams.set('page', '/wallet/setup')
    await page.goto(url.toString(), { waitUntil: 'domcontentloaded' })
  }
  await page.getByLabel('Treasury name', { exact: true }).fill(name)
  await page.getByLabel('Initial deposit minimum (CKB)', { exact: true }).fill('1000')
  await page.getByLabel('Starting payment (CKB)', { exact: true }).fill('10')
  await page.getByLabel('Delivery frequency').selectOption('custom')
  await page.getByLabel('Seconds between deliveries').fill('17')
  await page.getByRole('switch', { name: 'Savings', exact: true }).check()
  await page.getByRole('radio', { name: 'dynamic', exact: true }).check()
  await page.getByRole('radio', { name: 'steep, then steady', exact: true }).check()
  await page.getByLabel('Minimum payment (CKB)', { exact: true }).fill('1')
  await page.getByLabel('Wait', { exact: true }).fill('2')
  await page.getByLabel('Wait unit', { exact: true }).selectOption('hour')
  await page.getByLabel('Fallback per minute (%)', { exact: true }).fill('0.000002')
  await page.getByRole('button', { name: 'Review setup', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Save treasury', exact: true })).toBeVisible()
}

for (const width of [1440, 390]) {
  test(`browser plans save, list, survive reload and support another treasury at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const popups: Page[] = []
    page.on('popup', popup => popups.push(popup))
    await open(page)
    await review(page, 'My browser treasury')
    await expect(page.getByRole('button', { name: 'Approve in JoyID', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page.getByLabel('Wait', { exact: true })).toHaveValue('2')
    await page.getByRole('button', { name: 'Review setup', exact: true }).click()
    await page.getByRole('button', { name: 'Save treasury', exact: true }).click()
    const card = page.getByRole('listitem', { name: 'Treasury My browser treasury' })
    await expect(card).toBeVisible()
    await expect(page.locator('.app-toast')).toHaveText('treasury saved in this browser.')
    await expect(card.locator('input, select, a')).toHaveCount(0)
    await expect(card.getByRole('button', { name: 'view the saved settings for this treasury.', exact: true })).toHaveCount(1)
    const preview = (await card.locator('.wallet-treasury-address').getAttribute('aria-label'))!
    expect(preview).toMatch(/^ckt1/)
    await expect(card.locator('.wallet-treasury-address')).toHaveAttribute('title', `preview only · ${preview}`)
    await expect(card).not.toContainText('setup confirmed')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(card).toBeVisible()
    await expect(card.locator('.wallet-treasury-address')).toHaveAttribute('aria-label', preview)
    // Simulate a treasury saved before preview addresses were introduced.
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find(key => key.startsWith('tap.treasury.browser.v1:'))!
      const record = JSON.parse(localStorage.getItem(key)!)
      delete record.previewAddress
      localStorage.setItem(key, JSON.stringify(record))
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(card.locator('.wallet-treasury-address')).toHaveAttribute('aria-label', preview)
    expect(await page.evaluate(() => {
      const key = Object.keys(localStorage).find(key => key.startsWith('tap.treasury.browser.v1:'))!
      return JSON.parse(localStorage.getItem(key)!).previewAddress
    })).toBe(preview)
    await expect(page.locator('.wallet-body .treasury-account, .wallet-body .treasury-stage-note')).toHaveCount(0)
    await review(page, 'Another browser treasury')
    await page.getByRole('button', { name: 'Save treasury', exact: true }).click()
    await expect(page.locator('.wallet-address-list > li')).toHaveCount(2)
    const addresses = await page.locator('.wallet-treasury-address').allTextContents()
    expect(new Set(addresses).size).toBe(2)
    await page.mouse.click(2, 300)
    await expect.poll(async () => (await page.locator('.app-header').boundingBox())!.height).toBeLessThan(100)
    await expect(page.locator('main')).not.toHaveAttribute('inert', '')
    await page.locator('.app-header').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    await page.locator('footer').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `test-results/browser-treasuries-${width}.png`, fullPage: true })
    expect(popups).toHaveLength(0)
    expect(await page.evaluate(() => window.tapTreasuryTest.submissions())).toHaveLength(0)
  })
}

test('a failed browser write keeps the review and can be retried without duplicates', async ({ page }) => {
  await open(page)
  await review(page, 'Retry my save')
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    let fail = true
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith('tap.treasury.browser.') && fail) { fail = false; throw new DOMException('Storage full', 'QuotaExceededError') }
      original.call(this, key, value)
    }
  })
  await page.getByRole('button', { name: 'Save treasury', exact: true }).click()
  await expect(page.locator('.app-toast[role="alert"]')).toContainText('storage full')
  await expect(page.getByRole('button', { name: 'Save treasury', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save treasury', exact: true }).click()
  await expect(page.getByRole('listitem', { name: 'Treasury Retry my save' })).toBeVisible()
  await expect(page.locator('.wallet-address-list > li')).toHaveCount(1)
})

test('other tabs update their browser treasury lists after a save', async ({ page, context }) => {
  await open(page)
  const other = await context.newPage()
  await other.goto('/e2e/fixtures/treasury.html?storage=browser', { waitUntil: 'domcontentloaded' })
  await review(page, 'Shared between tabs')
  await page.getByRole('button', { name: 'Save treasury', exact: true }).click()
  await expect(other.getByRole('listitem', { name: 'Treasury Shared between tabs' })).toBeVisible()
  await expect(other.getByRole('button', { name: 'commence', exact: true })).toHaveCount(0)
})
