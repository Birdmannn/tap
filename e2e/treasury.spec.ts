import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { ccc } from '@ckb-ccc/core'
import { decodeSearch } from '@joyid/common'
import type {} from './fixtures/treasury'

async function setup(page: Page) {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.context().route('https://testnet.joyid.dev/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>JoyID signing protocol fixture</title>' }))
  await page.goto('/e2e/fixtures/treasury.html', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('button', { name: 'commence', exact: true })).toBeVisible()
}

async function review(page: Page, name = 'My contract', expectReview = true, destructionDate?: string) {
  const commence = page.getByRole('button', { name: 'commence', exact: true })
  if (await commence.isVisible()) await commence.click()
  else await page.getByRole('button', { name: 'New treasury', exact: true }).click()
  await expect(page).toHaveURL(/page=%2Fwallet%2Fsetup/)
  await page.getByLabel('Treasury name', { exact: true }).fill(name)
  await page.getByLabel('Expected payment (CKB)', { exact: true }).fill('1000')
  await page.getByLabel('Salary per day (CKB)', { exact: true }).fill('1.23456789')
  await page.getByLabel('Delivery frequency').selectOption('second')
  if (destructionDate) {
    await page.getByLabel('Treasury lifespan', { exact: true }).selectOption('date')
    await page.getByLabel('Earliest destruction date', { exact: true }).fill(destructionDate)
  }
  await page.getByRole('button', { name: 'Review setup', exact: true }).click()
  if (expectReview) await expect(page.getByRole('heading', { name: 'Check your treasury setup.' })).toBeVisible()
}

async function approval(page: Page) {
  const opened = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Approve in JoyID', exact: true }).click()
  const popup = await opened
  await popup.waitForURL(url => url.origin === 'https://testnet.joyid.dev', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('button', { name: 'Waiting for JoyID…', exact: true })).toBeDisabled()
  return popup
}

async function sign(page: Page, tamper = false) {
  // Read the prepared request from JoyID's documented URL payload in this fixture.
  const payload = decodeSearch(new URL(page.url()).searchParams.get('_data_')!) as { tx: ccc.TransactionLike }
  const transaction = ccc.Transaction.from(payload.tx)
  transaction.setWitnessArgs(0, { lock: `0x${'11'.repeat(100)}` })
  if (tamper) transaction.outputs[1].capacity -= 1n
  await page.evaluate(tx => window.opener.postMessage({ type: 'SignCkbRawTx', data: { tx } }, '*'), JSON.parse(transaction.stringify()))
}

test('treasury setup shows an address only after confirmation and restores a read-only treasury on reload', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-write'])
  await setup(page)
  await review(page)
  await sign(await approval(page))
  await expect(page.getByRole('heading', { name: 'Creating your treasury' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy treasury address' })).toHaveCount(0)
  expect(await page.evaluate(() => window.tapTreasuryTest.submissions())).toHaveLength(1)
  await page.evaluate(() => window.tapTreasuryTest.confirm())
  await page.getByRole('button', { name: 'Check status', exact: true }).click()
  const account = page.getByRole('article', { name: 'Treasury My contract' })
  await expect(account).toBeVisible()
  await expect(page).toHaveURL(/page=%2Fwallet(?:&|$)/)
  await expect(page.getByRole('button', { name: 'commence', exact: true })).toHaveCount(0)
  await expect(account).toContainText('1.23456789 CKB')
  await expect(account).toContainText('Every second')
  await expect(account).toContainText('Never')
  for (let i = 0; i < 2; i++) {
    await account.getByRole('button', { name: 'Copy treasury address' }).click()
    await expect(page.locator('.app-toast[role="status"]')).toHaveText('treasury address copied.')
    await expect(page.locator('.header-content-row')).toContainText('tap: treasury allowance protocol')
    await page.getByRole('button', { name: 'About Tap' }).focus()
    await page.keyboard.press('Escape')
  }
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(account).toBeVisible()
  await page.evaluate(() => window.tapTreasuryTest.deposit('150'))
  await page.getByRole('button', { name: 'Refresh treasuries', exact: true }).click()
  await expect(account).toContainText('150 CKB')
  await expect(account.getByRole('button', { name: /edit|destroy|return/i })).toHaveCount(0)
  await expect(account.locator('input, select, textarea')).toHaveCount(0)
  expect(await page.evaluate(() => window.tapTreasuryTest.submissions())).toHaveLength(1)
})

test('changed signing responses and cancelled approvals do not broadcast', async ({ page }) => {
  await setup(page)
  await review(page)
  await sign(await approval(page), true)
  await expect(page.locator('.app-toast[role="alert"]')).toContainText('differs from your review')
  expect(await page.evaluate(() => window.tapTreasuryTest.submissions())).toHaveLength(0)
  const popup = await approval(page)
  await popup.close()
  await expect(page.locator('.app-toast[role="alert"]')).toContainText('cancelled')
  expect(await page.evaluate(() => window.tapTreasuryTest.submissions())).toHaveLength(0)
})

test('lost submission responses recover the original transaction without creating another treasury', async ({ page }) => {
  await setup(page)
  await review(page)
  await page.evaluate(() => window.tapTreasuryTest.loseResponse())
  await sign(await approval(page))
  await expect(page.locator('.app-toast[role="alert"]')).toContainText('outcome is not known')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Creating your treasury' })).toBeVisible()
  await page.getByRole('button', { name: 'Retry same transaction' }).click()
  expect(await page.evaluate(() => window.tapTreasuryTest.submissions())).toHaveLength(1)
  await page.evaluate(() => window.tapTreasuryTest.confirm())
  await page.getByRole('button', { name: 'Check status', exact: true }).click()
  await expect(page.getByRole('article', { name: 'Treasury My contract' })).toBeVisible()
  await expect(page.locator('.treasury-account')).toHaveCount(1)
})

test('unverified deployment cannot reach JoyID signing', async ({ page }) => {
  await setup(page)
  await page.evaluate(() => window.tapTreasuryTest.failDeployment())
  await review(page, 'My contract', false)
  await expect(page.locator('.app-toast[role="alert"]')).toContainText('could not be verified')
  expect(await page.evaluate(() => window.tapTreasuryTest.submissions())).toHaveLength(0)
})

test('disconnecting while approval is open prevents a late broadcast', async ({ page }) => {
  await setup(page)
  await review(page)
  const popup = await approval(page)
  await page.evaluate(() => window.tapTreasuryTest.disconnect())
  await sign(popup)
  await expect(page.getByText('Disconnected', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.tapTreasuryTest.submissions())).toHaveLength(0)
})

test('a storage failure stops submission after approval and keeps the review available', async ({ page }) => {
  await setup(page)
  await review(page)
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith('tap.treasury.pending.')) throw new DOMException('Storage full', 'QuotaExceededError')
      original.call(this, key, value)
    }
  })
  await sign(await approval(page))
  await expect(page.locator('.app-toast[role="alert"]')).toContainText('could not be saved')
  expect(await page.evaluate(() => window.tapTreasuryTest.submissions())).toHaveLength(0)
  await expect(page.getByRole('button', { name: 'Approve in JoyID', exact: true })).toBeEnabled()
})

for (const width of [1440, 390]) {
  test(`treasury setup form and review stay readable without overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await setup(page)
    await review(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await expect(page.getByRole('region', { name: 'Check your treasury setup.' })).toContainText('Salary limits and automatic payments are not active.')
    await page.screenshot({ path: `test-results/treasury-review-${width}.png`, fullPage: true })
  })
}

test('two plans create separate treasury addresses under the same JoyID owner', async ({ page }) => {
  await setup(page)
  await review(page, 'First contract')
  await sign(await approval(page))
  await expect.poll(() => page.evaluate(() => window.tapTreasuryTest.submissions().length)).toBe(1)
  await page.evaluate(() => window.tapTreasuryTest.confirm())
  await page.getByRole('button', { name: 'Refresh treasuries' }).click()
  await expect(page.getByRole('article', { name: 'Treasury First contract' })).toBeVisible()
  await review(page, 'Second contract')
  await sign(await approval(page))
  await expect.poll(() => page.evaluate(() => window.tapTreasuryTest.submissions().length)).toBe(2)
  await page.evaluate(() => window.tapTreasuryTest.confirm())
  await page.getByRole('button', { name: 'Refresh treasuries' }).click()
  await expect(page.locator('.treasury-account')).toHaveCount(2)
  const addresses = await page.locator('.treasury-account .wallet-address').allTextContents()
  expect(new Set(addresses).size).toBe(2)
})

test('a finite destruction date is reviewed, stored, and remains read-only after reload', async ({ page }) => {
  await setup(page)
  await review(page, 'Limited treasury', true, '2099-01-01T12:00')
  await expect(page.getByRole('region', { name: 'Check your treasury setup.' })).toContainText('2099')
  await sign(await approval(page))
  await expect.poll(() => page.evaluate(() => window.tapTreasuryTest.submissions().length)).toBe(1)
  await page.evaluate(() => window.tapTreasuryTest.confirm())
  await page.getByRole('button', { name: 'Refresh treasuries' }).click()
  await expect(page).toHaveURL(/page=%2Fwallet(?:&|$)/)
  await page.reload({ waitUntil: 'domcontentloaded' })
  const account = page.getByRole('article', { name: 'Treasury Limited treasury' })
  await expect(account).toContainText('2099')
  await expect(account.getByRole('button', { name: /edit|destroy|return/i })).toHaveCount(0)
  await expect(account.locator('input, select, textarea')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'commence', exact: true })).toHaveCount(0)
})

test('a passed destruction date cannot reach approval, and cancellation returns to commence', async ({ page }) => {
  await setup(page)
  await review(page, 'Invalid lifetime', false, '2000-01-01T12:00')
  await expect(page.locator('.app-toast[role="alert"]')).toContainText('future destruction date')
  await expect(page.getByRole('button', { name: 'Approve in JoyID' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Copy treasury address' })).toHaveCount(0)
  expect(await page.evaluate(() => window.tapTreasuryTest.submissions())).toHaveLength(0)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'quit', exact: true }).click()
  await expect(page).toHaveURL(/page=%2Fwallet(?:&|$)/)
  await expect(page.getByRole('button', { name: 'commence', exact: true })).toBeVisible()
})


test('commence starts a fresh creation after leaving an unsigned review', async ({ page }) => {
  await setup(page)
  await review(page, 'Unsigned draft')
  await page.getByRole('link', { name: 'Wallet', exact: true }).click()
  await page.getByRole('button', { name: 'quit', exact: true }).click()
  await expect(page.getByRole('button', { name: 'commence', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'commence', exact: true }).click()
  await expect(page.getByRole('form', { name: 'New treasury' })).toBeVisible()
  await expect(page.getByLabel('Treasury name', { exact: true })).toHaveValue('')
  await expect(page.getByLabel('Treasury lifespan', { exact: true })).toHaveValue('never')
  expect(await page.evaluate(() => window.tapTreasuryTest.submissions())).toHaveLength(0)
})
