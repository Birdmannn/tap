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
  await popup.evaluate(data => window.opener.postMessage({ type: 'Auth', data }, '*'), data)
}

test('header connects through the SDK popup, displays address, and disconnects', async ({ page }) => {
  await page.goto('/')
  const popup = await openJoyId(page, 'Connect wallet')
  await expect(page.getByRole('button', { name: 'Connect wallet', exact: true })).toBeDisabled()
  // A same-page message must never be accepted as a JoyID response.
  await page.evaluate(address => window.postMessage({ type: 'Auth', data: { address } }, location.origin), address)
  await expect(page.getByTestId('wallet-address')).toHaveCount(0)
  const expectedAddress = (await page.locator('.badge').innerText()).includes('TESTNET') ? testnetAddress : address
  await respond(popup, { address: expectedAddress })
  await expect(page.getByTestId('wallet-address')).toHaveText(expectedAddress)
  const explorer = expectedAddress === testnetAddress ? 'https://pudge.explorer.nervos.org' : 'https://explorer.nervos.org'
  await expect(page.getByRole('link', { name: 'View on explorer' })).toHaveAttribute('href', `${explorer}/address/${expectedAddress}`)
  await page.getByRole('button', { name: 'Disconnect wallet', exact: true }).click()
  await expect(page.getByTestId('wallet-address')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Connect with JoyID' })).toBeEnabled()
})

test('cancelling the popup allows a fresh connection attempt', async ({ page }) => {
  await page.goto('/')
  const popup = await openJoyId(page)
  await popup.close()
  await expect(page.getByRole('alert')).toContainText('cancelled')
  await expect(page.getByRole('button', { name: 'Connect with JoyID' })).toBeEnabled()
  const retry = await openJoyId(page)
  const expectedAddress = (await page.locator('.badge').innerText()).includes('TESTNET') ? testnetAddress : address
  await respond(retry, { address: expectedAddress })
  await expect(page.getByTestId('wallet-address')).toHaveText(expectedAddress)
  await page.reload()
  await expect(page.getByTestId('wallet-address')).toHaveCount(0)
})

test('rejects the wrong network and malformed addresses without connecting', async ({ page }) => {
  await page.goto('/')
  let popup = await openJoyId(page)
  const testnet = (await page.locator('.badge').innerText()).includes('TESTNET')
  await respond(popup, { address: testnet ? address : testnetAddress })
  await expect(page.getByRole('alert')).toContainText(testnet ? 'testnet' : 'mainnet')
  popup = await openJoyId(page)
  await respond(popup, { address: testnet ? 'ckt1invalid' : 'ckb1invalid' })
  await expect(page.getByRole('alert')).toContainText('invalid CKB address')
  await expect(page.getByTestId('wallet-address')).toHaveCount(0)
})

test('old simulated treasury data is never shown as real funds', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tap.demo.v1', JSON.stringify({ plan: { reserve: 900000000000, daily: 100000000, name: 'Old demo', frequency: 'day', startedAt: 0 }, elapsed: 86400, paid: 100000000 })))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.getByText('Old demo')).toHaveCount(0)
  await expect(page.getByText('You can connect your wallet today.', { exact: false })).toBeVisible()
  await expect(page.getByText('Simulate next interval', { exact: false })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
