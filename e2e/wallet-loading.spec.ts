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

for(const width of [1440,390]){
  for(const first of ['details','balance'] as const){
    test(`wallet stays blurred until both ${first} and the other initial read finish at ${width}px`,async({page})=>{
      await page.setViewportSize({width,height:900})
      await page.route('https://fonts.googleapis.com/**',route=>route.abort())
      await page.goto('/e2e/fixtures/treasury.html?load=empty',{waitUntil:'domcontentloaded'})
      const reference=await page.locator('.wallet-frost').evaluate(el=>{
        const box=el.getBoundingClientRect(),style=getComputedStyle(el)
        return {x:box.x,y:box.y,width:box.width,height:box.height,radius:style.borderRadius,blur:style.backdropFilter}
      })
      await openTreasury(page,'Loading existing funds')
      await page.goto('/e2e/fixtures/treasury.html?walletData=held',{waitUntil:'domcontentloaded'})
      const loader=page.getByRole('status',{name:'Loading treasuries'})
      await expect(loader).toBeVisible()
      await expect(page.locator('.wallet-body')).toHaveAttribute('aria-busy','true')
      await expect(page.locator('.wallet-content')).toHaveAttribute('inert','')
      await expect(page.locator('.wallet-frost')).toBeVisible()
      const frost=await page.locator('.wallet-frost').evaluate(el=>{
        const box=el.getBoundingClientRect(),style=getComputedStyle(el)
        return {x:box.x,y:box.y,width:box.width,height:box.height,radius:style.borderRadius,blur:style.backdropFilter}
      })
      expect(frost).toEqual(reference)
      await page.evaluate(first=>{
        window.tapTreasuryTest.sharedBalance('123400000000')
        if(first==='details')window.tapTreasuryTest.holdActivityReads(false)
        else window.tapTreasuryTest.holdSpendableReads(false)
      },first)
      await expect(loader).toBeVisible()
      await page.evaluate(()=>{window.tapTreasuryTest.holdActivityReads(false);window.tapTreasuryTest.holdSpendableReads(false)})
      await expect(loader).not.toBeVisible()
      await expect(page.locator('.wallet-body')).toHaveAttribute('aria-busy','false')
      await expect(page.locator('.wallet-spendable-value > span').first()).toHaveText('1234')
      await expect(page.getByRole('button',{name:'new treasury',exact:true})).toBeEnabled()
      // Polling may be slow later without hiding already loaded balances.
      await page.evaluate(()=>{window.tapTreasuryTest.holdActivityReads(true);window.tapTreasuryTest.holdSpendableReads(true);window.dispatchEvent(new Event('focus'))})
      await expect(loader).not.toBeVisible()
      await expect(page.locator('.wallet-spendable-value > span').first()).toHaveText('1234')
      await page.getByRole('link',{name:'Home',exact:true}).click()
      await page.getByRole('link',{name:'Wallet',exact:true}).click()
      await expect(loader).toBeVisible()
      await page.evaluate(()=>{window.tapTreasuryTest.holdActivityReads(false);window.tapTreasuryTest.holdSpendableReads(false)})
      await expect(loader).not.toBeVisible()
    })
  }
}

test('a personal node awaiting approval leaves its connect control accessible',async({page})=>{
  await openTreasury(page,'Shared wallet')
  await page.evaluate(()=>window.tapTreasuryTest.seed('Personal node',{mode:'node',publicKey:'0x02265053420f695549d18e331fcddee7ff74c37a2e592e758867756e4047bedf83'}))
  await page.reload({waitUntil:'domcontentloaded'})
  await expect(page.locator('.wallet-frost')).toHaveCount(0)
  await expect(page.getByRole('button',{name:'connect node balance',exact:true})).toBeEnabled()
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
