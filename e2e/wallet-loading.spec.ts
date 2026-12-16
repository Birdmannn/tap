import {test,expect} from '@playwright/test'
import {openTreasury} from './helpers/treasury'

for(const width of [1440,390]){
  test(`a confirmed empty wallet shows commence after loading at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:844})
    await page.route('https://fonts.googleapis.com/**',route=>route.abort())
    await page.goto('/e2e/fixtures/treasury.html?load=empty',{waitUntil:'domcontentloaded'})
    await expect(page.getByRole('status',{name:'Loading treasuries'})).toBeVisible()
    await expect(page.getByRole('button',{name:'commence',exact:true})).toHaveCount(0)
    const commence=page.getByRole('button',{name:'commence',exact:true})
    await expect(commence).toBeEnabled()
    await expect(page.getByRole('status',{name:'Loading treasuries'})).not.toBeVisible()
    await expect(page.locator('.wallet-frost')).toBeVisible()
    await expect(page.getByRole('region',{name:'Total spendable balance',exact:true})).toHaveCount(0)
    await expect(page.getByRole('button',{name:'new treasury',exact:true})).toHaveCount(0)
    const footer=(await page.locator('footer').boundingBox())!
    expect(footer.y+footer.height).toBeCloseTo(844,0)
    // A background refresh retains the known empty state instead of flashing
    // loading or making the initial action disappear.
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
    await expect(commence).toBeVisible()
    await expect(page.getByRole('status',{name:'Loading treasuries'})).not.toBeVisible()
    await commence.click()
    await expect(page).toHaveURL(/page=%2Fwallet%2Fsetup/)
    await expect(page.locator('.app-header')).toHaveClass(/app-header-setup/)
    await expect(page.getByRole('form',{name:'New treasury',exact:true})).toBeVisible()
    await expect(commence).toHaveCount(0)
    await page.getByRole('button',{name:'Cancel',exact:true}).click()
    await expect(commence).toBeEnabled()
    await expect(page.locator('.app-header')).not.toHaveClass(/app-header-setup/)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  })
}

test('a failed lookup shows retry rather than commence, and a successful retry can show commence',async({page})=>{
  await page.route('https://fonts.googleapis.com/**',route=>route.abort())
  await page.clock.install()
  await page.goto('/e2e/fixtures/treasury.html?load=timeout',{waitUntil:'domcontentloaded'})
  await expect(page.getByRole('status',{name:'Loading treasuries'})).toBeVisible()
  await page.clock.runFor(20100)
  await expect(page.getByRole('button',{name:'retry',exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'commence',exact:true})).toHaveCount(0)
  await page.evaluate(()=>history.replaceState(null,'','/e2e/fixtures/treasury.html'))
  await page.getByRole('button',{name:'retry',exact:true}).click()
  await expect(page.getByRole('button',{name:'commence',exact:true})).toBeEnabled()
  await expect(page.getByRole('button',{name:'retry',exact:true})).not.toBeVisible()
})

test('a wallet with a confirmed treasury skips the commence screen',async({page})=>{
  await openTreasury(page,'Existing treasury')
  await expect(page.getByRole('button',{name:'commence',exact:true})).toHaveCount(0)
  await expect(page.locator('.wallet-frost')).toHaveCount(0)
  await expect(page.getByRole('region',{name:'Total spendable balance',exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'new treasury',exact:true})).toBeEnabled()
})

test('returning to a recently loaded empty wallet reuses discovery without a loading screen', async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.goto('/e2e/fixtures/treasury.html?load=empty', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('button', { name: 'commence', exact: true })).toBeEnabled()
  const lookups = await page.evaluate(() => window.tapTreasuryTest.discoveryCalls())
  await page.getByRole('link', { name: 'Home', exact: true }).click()
  await page.getByRole('link', { name: 'Wallet', exact: true }).click()
  await expect(page.getByRole('button', { name: 'commence', exact: true })).toBeEnabled()
  await expect(page.getByRole('status', { name: 'Loading treasuries' })).not.toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  expect(await page.evaluate(() => window.tapTreasuryTest.discoveryCalls())).toBe(lookups)
})

test('automatic retry after a failed lookup preserves retry instead of showing the spinner', async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.clock.install()
  await page.goto('/e2e/fixtures/treasury.html?load=timeout', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('status', { name: 'Loading treasuries' })).toBeVisible()
  await page.clock.runFor(20_100)
  await expect(page.locator('.wallet-gate-state-active button')).toHaveText('retry')
  await page.mouse.click(2, 300)
  await page.clock.runFor(40_100)
  await expect(page.getByRole('status', { name: 'Loading treasuries' })).not.toBeVisible()
  await expect(page.getByRole('button', { name: 'retry', exact: true })).toBeVisible()
})

test('returning while the first lookup is pending shares that lookup', async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.clock.install()
  await page.goto('/e2e/fixtures/treasury.html?load=empty', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('status', { name: 'Loading treasuries' })).toBeVisible()
  const lookups = await page.evaluate(() => window.tapTreasuryTest.discoveryCalls())
  await page.getByRole('link', { name: 'Home', exact: true }).click()
  await page.getByRole('link', { name: 'Wallet', exact: true }).click()
  expect(await page.evaluate(() => window.tapTreasuryTest.discoveryCalls())).toBe(lookups)
  await page.clock.runFor(1000)
  await page.mouse.click(2, 300)
  await expect(page.getByRole('button', { name: 'commence', exact: true })).toBeEnabled()
  await expect(page.getByRole('status', { name: 'Loading treasuries' })).not.toBeVisible()
})
