import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { scriptToAddress } from '@nervosnetwork/ckb-sdk-utils'

// Protocol fixtures are confined to tests. The application always calls the real SDK.
const script = { codeHash: `0x${'11'.repeat(32)}`, hashType: 'type' as const, args: `0x${'22'.repeat(20)}` }
const address = scriptToAddress(script, true)
const testnetAddress = scriptToAddress(script, false)
async function openJoyId(page: Page, source = 'Connect with JoyID') {
  const testnet = (await page.locator('.badge').innerText()).includes('TESTNET')
  const origin = testnet ? 'https://testnet.joyid.dev' : 'https://app.joy.id'
  await page.context().route(`${origin}/**`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>JoyID protocol fixture</title><p>Wallet test response</p>' }))
  const opening = page.waitForEvent('popup')
  await page.getByRole('button', { name: source, exact: true }).click()
  const popup = await opening
  await popup.waitForURL(url => url.origin === origin, { waitUntil: 'domcontentloaded' })
  expect(new URL(popup.url()).origin).toBe(origin)
  return popup
}
async function respond(popup: Page, data: unknown) {
  await popup.evaluate(data => window.opener.postMessage({ type: 'Auth', data: { pubkey: `04${'11'.repeat(64)}`, keyType: 'main_key', alg: -7, ...(data as object) } }, '*'), data)
}

test('header connects through the SDK popup, displays address, and disconnects', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  const popup = await openJoyId(page, 'Connect wallet')
  await expect(page.getByRole('button', { name: 'Connect wallet', exact: true })).toBeDisabled()
  // A same-page message must never be accepted as a JoyID response.
  await page.evaluate(address => window.postMessage({ type: 'Auth', data: { address } }, location.origin), address)
  await expect(page.getByTestId('wallet-address')).toHaveCount(0)
  const expectedAddress = (await page.locator('.badge').innerText()).includes('TESTNET') ? testnetAddress : address
  await respond(popup, { address: expectedAddress })
  await expect(page.getByTestId('wallet-address')).toHaveText(expectedAddress)
  await expect(page).toHaveURL(/\/wallet$/)
  const panel = page.locator('#header-panel')
  await expect(panel.getByRole('status')).toContainText('joyid connected.')
  await expect(panel.getByText('tap: treasury allowance protocol', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'About Tap' })).toHaveAttribute('aria-expanded', 'true')
  const constant = (await panel.locator('.header-content-row').boundingBox())!
  const feedback = (await panel.locator('.wallet-feedback').boundingBox())!
  expect(feedback.y).toBeGreaterThanOrEqual(constant.y + constant.height)
  await expect(page.getByRole('button', { name: 'Dismiss wallet message' })).toHaveCount(0)
  await expect(panel.getByRole('status')).toHaveCSS('color', 'rgb(255, 255, 255)')
  await expect(panel.getByRole('status').locator(':scope > span')).toHaveCSS('color', 'rgb(22, 163, 74)')
  await expect(page.getByRole('button', { name: 'About Tap' })).toHaveAttribute('aria-expanded', 'false', { timeout: 5000 })
  await expect(panel.getByRole('status')).toHaveCount(0)
  await page.getByRole('button', { name: 'About Tap' }).hover()
  await expect(panel.getByText('tap: treasury allowance protocol', { exact: true })).toBeVisible()
  const explorer = expectedAddress === testnetAddress ? 'https://pudge.explorer.nervos.org' : 'https://explorer.nervos.org'
  await expect(page.getByRole('link', { name: 'View on explorer' })).toHaveAttribute('href', `${explorer}/address/${expectedAddress}`)
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 1000))
  await page.getByRole('button', { name: 'Disconnect wallet', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('joyid disconnected')
  await expect(panel.getByRole('status').locator(':scope > span')).toHaveCSS('color', 'rgb(245, 158, 11)')
  await page.clock.runFor(2999)
  await expect(panel.getByRole('status')).toHaveText('joyid disconnected')
  await page.clock.runFor(1)
  await expect(panel.getByRole('status')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'About Tap' })).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('wallet-address')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Connect with JoyID' })).toBeEnabled()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('link', { name: 'Wallet', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Home', exact: true })).toHaveCount(0)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByTestId('wallet-address')).toHaveCount(0)
})

test('cancelling the popup allows a fresh connection attempt', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  const popup = await openJoyId(page)
  await popup.close()
  await expect(page.getByRole('alert')).toContainText('cancelled')
  await expect(page.getByRole('alert')).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Connect with JoyID' })).toBeEnabled()
  const retry = await openJoyId(page)
  const expectedAddress = (await page.locator('.badge').innerText()).includes('TESTNET') ? testnetAddress : address
  await respond(retry, { address: expectedAddress })
  await expect(page.getByTestId('wallet-address')).toHaveText(expectedAddress)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByTestId('wallet-address')).toHaveText(expectedAddress)
})

test('rejects the wrong network and malformed addresses without connecting', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  let popup = await openJoyId(page)
  const testnet = (await page.locator('.badge').innerText()).includes('TESTNET')
  await respond(popup, { address: testnet ? address : testnetAddress })
  await expect(page.getByRole('alert')).toContainText(testnet ? 'testnet' : 'mainnet')
  popup = await openJoyId(page)
  await respond(popup, { address: testnet ? 'ckt1invalid' : 'ckb1invalid' })
  await expect(page.getByRole('alert')).toContainText('invalid ckb address')
  await expect(page.getByTestId('wallet-address')).toHaveCount(0)
})

test('old simulated treasury data is never shown as real funds', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tap.demo.v1', JSON.stringify({ plan: { reserve: 900000000000, daily: 100000000, name: 'Old demo', frequency: 'day', startedAt: 0 }, elapsed: 86400, paid: 100000000 })))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await expect(page.getByText('Old demo')).toHaveCount(0)
  await expect(page.getByLabel('Tap — Treasury Allowance Protocol', { exact: true })).toBeVisible()
  await expect(page.getByText('Simulate next interval', { exact: false })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})


test('corrupt saved connection is cleared and cannot block connecting', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tap.joyid.connections.v1', '{broken'))
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('button', { name: 'Connect wallet', exact: true })).toBeEnabled()
  await expect(page.getByTestId('wallet-address')).toHaveCount(0)
  const popup = await openJoyId(page, 'Connect wallet')
  const expectedAddress = (await page.locator('.badge').innerText()).includes('TESTNET') ? testnetAddress : address
  await respond(popup, { address: expectedAddress })
  await expect(page.getByTestId('wallet-address')).toHaveText(expectedAddress)
  await expect(page.getByRole('status')).toContainText('joyid connected.')
})


test('a repeated copy toast reopens the i panel without replacing its constant line', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-write'])
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  const popup = await openJoyId(page, 'Connect wallet')
  const expectedAddress = (await page.locator('.badge').innerText()).includes('TESTNET') ? testnetAddress : address
  await respond(popup, { address: expectedAddress })
  await expect(page.getByTestId('wallet-address')).toHaveText(expectedAddress)
  const panel = page.locator('#header-panel')
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Copy address' }).click()
    await expect(panel.getByRole('status')).toHaveText('address copied.')
    await expect(panel.getByText('tap: treasury allowance protocol', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'About Tap' }).focus()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'About Tap' })).toHaveAttribute('aria-expanded', 'false')
  }
})


test('long errors are lowercase in the header and remain longer than three seconds', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.clock.install()
  const popup = await openJoyId(page, 'Connect wallet')
  await page.clock.pauseAt(new Date(Date.now() + 1000))
  const panel = page.locator('#header-panel')
  await page.clock.runFor(4000)
  await expect(panel.getByRole('status')).toHaveText('finish connecting in the joyid window.')
  const message = 'JoyID is temporarily unavailable. Please check your internet connection before attempting to connect your wallet again.'
  await popup.evaluate(error => window.opener.postMessage({ type: 'Auth', error }, '*'), message)
  await expect(panel.getByRole('alert')).toHaveText(message.toLowerCase())
  await expect(page.getByRole('alert')).toHaveCount(1)
  await page.clock.runFor(3000)
  await expect(panel.getByRole('alert')).toBeVisible()
  await page.clock.runFor(3000)
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'About Tap' })).toHaveAttribute('aria-expanded', 'false')
})


for (const width of [1440, 390]) {
  test(`connected header navigates, marks the current page, and fits when compact at ${width}px`, async ({ page }) => {
    // External font requests can block the animation timeline after reload.
    await page.route('https://fonts.googleapis.com/**', route => route.abort())
    await page.setViewportSize({ width, height: 700 })
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    const walletLink = page.getByRole('link', { name: 'Wallet', exact: true })
    const homeLink = page.getByRole('link', { name: 'Home', exact: true })
    await expect(walletLink).toHaveCount(0)
    await expect(homeLink).toHaveCount(0)
    const popup = await openJoyId(page, 'Connect wallet')
    const expectedAddress = (await page.locator('.badge').innerText()).includes('TESTNET') ? testnetAddress : address
    await respond(popup, { address: expectedAddress })
    await expect(page).toHaveURL(/\/wallet$/)
    await expect(page.getByRole('heading', { name: 'Your wallet.' })).toBeVisible()
    await expect(walletLink).toHaveAttribute('aria-current', 'page')
    await expect(homeLink).not.toHaveAttribute('aria-current')
    await expect(page.locator('.header-actions a svg.lucide-circle-question-mark')).toHaveCount(1)
    await page.getByRole('button', { name: 'About Tap' }).focus()
    await page.keyboard.press('Escape')
    await page.mouse.move(0, 600)
    expect(await walletLink.evaluate(el => getComputedStyle(el, '::after').opacity)).toBe('1')
    expect(await homeLink.evaluate(el => getComputedStyle(el, '::after').opacity)).toBe('0')
    await homeLink.click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { name: 'what?', exact: true })).toBeVisible()
    await expect(homeLink).toHaveAttribute('aria-current', 'page')
    await expect(walletLink).not.toHaveAttribute('aria-current')
    await page.mouse.move(0, 600)
    expect(await homeLink.evaluate(el => getComputedStyle(el, '::after').opacity)).toBe('1')
    expect(await walletLink.evaluate(el => getComputedStyle(el, '::after').opacity)).toBe('0')
    await page.goBack()
    await expect(page).toHaveURL(/\/wallet$/)
    await expect(walletLink).toHaveAttribute('aria-current', 'page')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('wallet-address')).toHaveText(expectedAddress)
    await expect(walletLink).toHaveAttribute('aria-current', 'page')
    await homeLink.click()
    await expect(page.getByRole('heading', { name: 'what?', exact: true })).toBeVisible()
    await page.mouse.move(0, 600)
    const header = page.locator('.app-header')
    const full = (await header.boundingBox())!
    await page.bringToFront()
    await page.mouse.wheel(0, 200)
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(24)
    await expect(header).toHaveClass(/app-header-compact/)
    await expect.poll(async () => (await header.boundingBox())!.height).toBeCloseTo(full.height * .75, 0)
    await expect.poll(async () => (await header.boundingBox())!.width).toBeCloseTo(full.height * .75 * 4.19325, 0)
    const compact = (await header.boundingBox())!
    expect(compact.y).toBeCloseTo(full.y, 0)
    const icons = page.locator('.header-top .header-mark')
    await expect(icons).toHaveCount(4)
    let right = compact.x
    for (const icon of await icons.all()) {
      const box = (await icon.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(right - 1)
      expect(box.x + box.width).toBeLessThanOrEqual(compact.x + compact.width + 1)
      right = box.x + box.width
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('opening the wallet route without a connected wallet returns home', async ({ page }) => {
  await page.goto('/wallet', { waitUntil: 'domcontentloaded' })
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('button', { name: 'Connect wallet', exact: true })).toBeEnabled()
  await expect(page.getByRole('link', { name: 'Wallet', exact: true })).toHaveCount(0)
})


for (const width of [1440, 390]) {
  test(`compact header survives navigation and returns after login and logout toasts at ${width}px`, async ({ page }) => {
    await page.route('https://fonts.googleapis.com/**', route => route.abort())
    await page.setViewportSize({ width, height: 700 })
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('button', { name: 'Connect wallet', exact: true })).toBeEnabled()
    const header = page.locator('.app-header')
    const full = (await header.boundingBox())!
    const compactHeight = full.height * .75
    const signedOutWidth = compactHeight * 2.19325
    const signedInWidth = compactHeight * 4.19325
    await page.mouse.move(0, 600)
    await page.mouse.wheel(0, 250)
    await expect.poll(async () => (await header.boundingBox())!.width).toBeCloseTo(signedOutWidth, 0)
    const expectedAddress = (await page.locator('.badge').innerText()).includes('TESTNET') ? testnetAddress : address
    const popup = await openJoyId(page, 'Connect wallet')
    await expect(header).toHaveClass(/app-header-compact/)
    await expect(page.locator('#header-panel').getByRole('status')).toHaveText('finish connecting in the joyid window.')
    await respond(popup, { address: expectedAddress })
    await expect(page).toHaveURL(/\/wallet$/)
    await expect(header).toHaveClass(/app-header-compact/)
    await expect(page.locator('#header-panel').getByRole('status')).toHaveText('joyid connected.')
    await expect(page.locator('#header-panel').getByRole('status')).toHaveCount(0, { timeout: 5000 })
    await expect.poll(async () => (await header.boundingBox())!.width).toBeCloseTo(signedInWidth, 0)
    await expect.poll(async () => (await header.boundingBox())!.height).toBeCloseTo(compactHeight, 0)
    expect((await header.boundingBox())!.y).toBeCloseTo(full.y, 0)
    expect(await page.evaluate(() => scrollY)).toBe(0)

    await header.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    const beforeNavigation = (await header.boundingBox())!
    for (const destination of ['Home', 'Wallet']) {
      await page.getByRole('link', { name: destination, exact: true }).click()
      await expect(page).toHaveURL(destination === 'Home' ? /\/$/ : /\/wallet$/)
      await expect(header).toHaveClass(/app-header-compact/)
      await expect.poll(async () => (await header.boundingBox())!.width).toBeCloseTo(signedInWidth, 0)
      await expect.poll(async () => (await header.boundingBox())!.height).toBeCloseTo(compactHeight, 0)
      await header.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
      const before = (await header.boundingBox())!
      for (const key of ['x', 'y', 'width', 'height'] as const) expect(before[key]).toBeCloseTo(beforeNavigation[key], 1)
      // Trackpad momentum or tiny scroll input at the destination's top must
      // not restore the full header, even when that page cannot scroll.
      await page.mouse.move(0, 600)
      await page.mouse.wheel(0, 1)
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
      await expect(header).toHaveClass(/app-header-compact/)
      const after = (await header.boundingBox())!
      for (const key of ['x', 'y', 'width', 'height'] as const) expect(after[key]).toBeCloseTo(before[key], 1)
    }

    await page.getByRole('button', { name: 'Disconnect wallet', exact: true }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(header).toHaveClass(/app-header-compact/)
    await expect(page.locator('#header-panel').getByRole('status')).toHaveText('joyid disconnected')
    await expect(page.locator('#header-panel').getByRole('status')).toHaveCount(0, { timeout: 5000 })
    await expect.poll(async () => (await header.boundingBox())!.width).toBeCloseTo(signedOutWidth, 0)
    await expect.poll(async () => (await header.boundingBox())!.height).toBeCloseTo(compactHeight, 0)
    expect((await header.boundingBox())!.y).toBeCloseTo(full.y, 0)

    // Deliberate scrolling resumes normal sizing, including restoring at the top.
    await page.mouse.move(0, 600)
    await page.mouse.wheel(0, 120)
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(24)
    await page.mouse.wheel(0, -1000)
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
    await expect.poll(async () => (await header.boundingBox())!.height).toBeCloseTo(full.height, 0)
    await expect.poll(async () => (await header.boundingBox())!.width).toBeCloseTo(full.width, 0)
  })
}


for (const width of [1440, 390]) {
  test(`each page restores its own scroll on switching, history, and reload at ${width}px`, async ({ page }) => {
    await page.route('https://fonts.googleapis.com/**', route => route.abort())
    await page.setViewportSize({ width, height: 300 })
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    const popup = await openJoyId(page, 'Connect wallet')
    const expectedAddress = (await page.locator('.badge').innerText()).includes('TESTNET') ? testnetAddress : address
    await respond(popup, { address: expectedAddress })
    await expect(page).toHaveURL(/\/wallet$/)
    await page.getByRole('button', { name: 'About Tap' }).focus()
    await page.keyboard.press('Escape')
    await page.mouse.move(0, 280)
    await page.evaluate(() => window.scrollTo(0, 140))
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(140)
    await page.getByRole('link', { name: 'Home', exact: true }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
    await page.evaluate(() => window.scrollTo(0, 900))
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(900)
    await page.getByRole('link', { name: 'Wallet', exact: true }).click()
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(140)
    await page.goBack()
    await expect(page).toHaveURL(/\/$/)
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(900)
    await page.goForward()
    await expect(page).toHaveURL(/\/wallet$/)
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(140)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('wallet-address')).toHaveText(expectedAddress)
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(140)
    await page.getByRole('link', { name: 'Home', exact: true }).click()
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(900)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('link', { name: 'Wallet', exact: true })).toBeVisible()
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(900)
    // Zero is a saved position too; leaving at the top replaces the older offset.
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.getByRole('link', { name: 'Wallet', exact: true }).click()
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(140)
    await page.getByRole('link', { name: 'Home', exact: true }).click()
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
  })
}
