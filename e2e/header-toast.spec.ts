import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.clock.install()
  await page.goto('/e2e/fixtures/treasury.html?wallet&load=empty', { waitUntil: 'domcontentloaded' })
  await page.clock.runFor(1000)
  await expect(page.locator('.app-toast')).toHaveText('no treasuries found')
})

test('outside click dismisses a toast without activating the blurred page', async ({ page }) => {
  await expect(page.locator('main')).toHaveAttribute('inert', '')
  await page.evaluate(() => {
    const button = document.createElement('button')
    button.textContent = 'underlying action'
    button.style.cssText = 'position:fixed;top:350px;left:100px;width:200px;height:60px'
    button.onclick = () => { button.dataset.clicked = 'yes' }
    document.querySelector('main')!.append(button)
  })
  await page.mouse.click(150, 380)
  await expect(page.locator('.app-toast')).toHaveCount(0)
  await expect(page.locator('main')).not.toHaveAttribute('inert')
  const button = page.getByRole('button', { name: 'underlying action' })
  await expect(button).not.toHaveAttribute('data-clicked')
  await button.click()
  await expect(button).toHaveAttribute('data-clicked', 'yes')
})

test('hover holds an expired toast, then dismisses it 500ms after leaving', async ({ page }) => {
  await page.locator('.app-toast').hover()
  await page.clock.runFor(10_000)
  await expect(page.locator('.app-toast')).toHaveText('no treasuries found')
  await expect(page.locator('main')).toHaveAttribute('inert', '')
  await page.mouse.move(0, 500)
  await page.clock.runFor(400)
  await expect(page.locator('.app-toast')).toHaveText('no treasuries found')
  await page.clock.runFor(100)
  await expect(page.locator('.app-toast')).toHaveCount(0)
  await expect(page.locator('main')).not.toHaveAttribute('inert')
})

test('returning to the header cancels dismissal until the next leave', async ({ page }) => {
  await page.locator('.app-toast').hover()
  await page.clock.runFor(10_000)
  await page.mouse.move(0, 500)
  await page.clock.runFor(200)
  await page.locator('.app-toast').hover()
  await page.clock.runFor(1000)
  await expect(page.locator('.app-toast')).toBeVisible()
  await page.mouse.move(0, 500)
  await page.clock.runFor(500)
  await expect(page.locator('.app-toast')).toHaveCount(0)
})
