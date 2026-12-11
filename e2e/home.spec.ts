import { test, expect } from '@playwright/test'

for (const width of [1440, 390]) {
  test(`homepage guide alternates external numbers without overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('heading', { name: 'what?', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'how?', exact: true })).toHaveCount(1)
    const sections = page.locator('.guide-section')
    await expect(sections).toHaveCount(2)
    for (const section of await sections.all()) {
      await expect(section.locator('.guide-row')).toHaveCount(6)
      const rows = section.locator('.guide-row')
      for (let i = 0; i < 2; i++) {
        const number = (await rows.nth(i).locator('.guide-number').boundingBox())!
        const card = (await rows.nth(i).locator('.guide-card').boundingBox())!
        if (i === 0) expect(number.x + number.width).toBeLessThanOrEqual(card.x)
        else expect(card.x + card.width).toBeLessThanOrEqual(number.x)
      }
    }
    const firstCard = page.locator('.guide-card').first()
    await firstCard.focus()
    await expect(firstCard).toBeFocused()
    await expect(firstCard).toHaveCSS('border-top-color', 'rgb(23, 23, 23)')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(firstCard).toHaveCSS('transition-duration', '0s')
    await expect(page.locator('.heading-logo')).toHaveCSS('animation-name', 'none')
  })
}
