import { test, expect } from '@playwright/test'

for (const width of [1440, 390]) {
  for (const exit of ['outside', 'cancel', 'home', 'wallet', 'escape'] as const) {
    test(`setup closes smoothly to the compact header with ${exit} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await page.route('https://fonts.googleapis.com/**', route => route.abort())
      await page.goto('/e2e/fixtures/treasury.html', { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('button', { name: 'commence', exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'About Tap' }).focus()
      await page.keyboard.press('Escape')
      await page.mouse.move(0, 0)
      // Give the empty fixture enough content to exercise the compact state.
      await page.addStyleTag({ content: '.wallet-body:not([inert]) { min-height: 1300px; }' })
      await page.mouse.wheel(0, 160)
      const header = page.locator('.app-header')
      await expect(header).toHaveClass(/app-header-compact/)
      await header.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
      const compact = (await header.boundingBox())!
      await page.getByRole('button', { name: 'commence', exact: true }).click()
      await expect(header).toHaveClass(/app-header-setup/)
      await header.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
      await page.locator('.header-setup-surface').evaluate(el => el.scrollTo(0, el.scrollHeight))
      const frames = await page.evaluate(exit => new Promise<{ t: number; width: number; height: number }[]>(resolve => {
        const header = document.querySelector<HTMLElement>('.app-header')!
        const samples: { t: number; width: number; height: number }[] = []
        const started = performance.now()
        const sample = () => {
          const rect = header.getBoundingClientRect()
          samples.push({ t: performance.now() - started, width: rect.width, height: rect.height })
          if (performance.now() - started >= 1000) resolve(samples)
          else requestAnimationFrame(sample)
        }
        sample()
        if (exit === 'outside') document.documentElement.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 2, clientY: 200 }))
        else if (exit === 'escape') document.querySelector('.treasury-setup-page')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        else if (exit === 'cancel') [...header.querySelectorAll('button')].find(button => button.textContent === 'Cancel')!.click()
        else header.querySelector<HTMLAnchorElement>(`a[aria-label="${exit === 'home' ? 'Home' : 'Wallet'}"]`)!.click()
      }), exit)
      await expect(header).not.toHaveClass(/app-header-setup/)
      if (exit === 'home') await expect(page.getByRole('heading', { name: 'what?', exact: true })).toBeVisible()
      await expect.poll(async () => (await header.boundingBox())!.width).toBeCloseTo(compact.width, 0)
      await expect.poll(async () => (await header.boundingBox())!.height).toBeCloseTo(compact.height, 0)
      const lateChanges = frames.slice(1).filter(frame => frame.t > 500).map(frame => {
        const previous = frames[frames.indexOf(frame) - 1]
        return Math.max(Math.abs(frame.width - previous.width), Math.abs(frame.height - previous.height))
      })
      expect(Math.max(...lateChanges)).toBeLessThan(12)
      expect(frames.some(frame => frame.width < frames[0].width - 10 && frame.width > compact.width + 10)).toBe(true)
      expect(await page.evaluate(() => document.documentElement.style.overflow)).not.toBe('hidden')
    })
  }
}

test('a real outside click during opening cancels setup and leaves normal header interactions working', async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.goto('/e2e/fixtures/treasury.html', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'commence', exact: true }).click()
  await expect(page.locator('.app-header')).toHaveClass(/app-header-setup/)
  await page.mouse.click(2, 300)
  await expect(page.locator('.app-header')).not.toHaveClass(/app-header-setup/)
  await expect(page.getByRole('button', { name: 'commence', exact: true })).toBeVisible()
  await expect.poll(async () => (await page.locator('.app-header').boundingBox())!.height).toBeLessThan(150)
  await expect(page.locator('.app-header')).not.toHaveClass(/header-setup-motion/)
  await page.getByRole('button', { name: 'About Tap' }).hover()
  await expect(page.getByText('tap: treasury allowance protocol', { exact: true })).toBeVisible()
  await page.mouse.move(0, 0)
  await page.getByRole('button', { name: 'commence', exact: true }).click()
  await expect(page.locator('.app-header').getByRole('form', { name: 'New treasury' })).toBeVisible()
})
