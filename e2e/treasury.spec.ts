import {test,expect} from '@playwright/test'
import {approveTreasury,confirmTreasury,fillTreasury} from './helpers/treasury'
import type {Page} from '@playwright/test'

async function setup(page:Page){
  await page.route('https://fonts.googleapis.com/**',route=>route.abort())
  await page.context().route('https://testnet.joyid.dev/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>JoyID signing fixture</title>'}))
  await page.goto('/e2e/fixtures/treasury.html',{waitUntil:'domcontentloaded'})
  await expect(page.getByRole('button',{name:'commence',exact:true})).toBeEnabled()
  await page.getByRole('button',{name:'commence',exact:true}).click()
  await expect(page.getByRole('form',{name:'New treasury',exact:true})).toBeVisible()
}
async function review(page:Page,name='My contract'){
  await fillTreasury(page,name)
  await page.getByRole('button',{name:'Review setup',exact:true}).click()
  await expect(page.getByRole('button',{name:'Approve in JoyID',exact:true})).toBeVisible()
}

for(const width of [1440,390]){
  test(`creation requires approval and confirmation, then reloads from chain at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:900})
    await setup(page)
    await expect(page.getByLabel('Treasury lifespan',{exact:true})).toBeDisabled()
    await expect(page.getByLabel('Treasury lifespan',{exact:true})).toHaveText('Never destroy')
    await review(page)
    await expect(page.getByRole('button',{name:'Save treasury',exact:true})).toHaveCount(0)
    await expect(page.locator('.treasury-review')).toContainText('Network fee')
    await expect(page.locator('.treasury-review')).toContainText('irreversible')
    await approveTreasury(page)
    await expect(page.getByRole('heading',{name:'Creating your treasury',exact:true})).toBeVisible()
    await expect(page.locator('.wallet-treasury-grid')).toHaveCount(0)
    expect(await page.evaluate(()=>window.tapTreasuryTest.submissions().length)).toBe(1)
    await confirmTreasury(page,'My contract')
    const address=await page.locator('.wallet-treasury-address').getAttribute('aria-label')
    // Recovery records are not the treasury database. Confirmed plans load from
    // the fixture's simulated chain even with every localStorage key removed.
    await page.evaluate(()=>localStorage.clear())
    await page.reload({waitUntil:'domcontentloaded'})
    await expect(page.getByRole('listitem',{name:'Treasury My contract'})).toBeVisible()
    await expect(page.locator('.wallet-treasury-address')).toHaveAttribute('aria-label',address!)
    expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('tap.treasury.browser.')))).toHaveLength(0)
    await page.getByRole('button',{name:'view the saved settings for this treasury.',exact:true}).click()
    await expect(page.locator('.treasury-config-panel')).toContainText('Recorded on CKB testnet')
    await expect(page.locator('.treasury-config-panel')).not.toContainText('Saved in this browser')
    await page.getByRole('button',{name:'Close configuration',exact:true}).click()
    await page.getByRole('button',{name:'new treasury',exact:true}).click()
    await expect(page.getByLabel('Treasury name',{exact:true})).toHaveValue('')
  })
}

test('a lost submission response keeps the exact signed transaction across reload and retry',async({page})=>{
  await setup(page)
  await review(page)
  await page.evaluate(()=>window.tapTreasuryTest.loseResponse())
  await approveTreasury(page)
  await expect(page.getByRole('button',{name:'Retry same transaction',exact:true})).toBeVisible()
  const hashes=await page.evaluate(()=>window.tapTreasuryTest.submissions())
  expect(hashes).toHaveLength(1)
  await page.reload({waitUntil:'domcontentloaded'})
  await page.getByRole('button',{name:'Retry same transaction',exact:true}).click()
  expect(await page.evaluate(()=>window.tapTreasuryTest.submissions())).toEqual(hashes)
  await confirmTreasury(page,'My contract')
})

test('a changed signed transaction cannot be broadcast',async({page})=>{
  await setup(page)
  await review(page)
  await approveTreasury(page,true)
  await expect(page.locator('.app-toast[role="alert"]')).toContainText('differs from your review')
  expect(await page.evaluate(()=>window.tapTreasuryTest.submissions())).toHaveLength(0)
  await expect(page.getByRole('button',{name:'Approve in JoyID',exact:true})).toBeEnabled()
})

test('an unavailable reserve deployment blocks approval without a browser fallback',async({page})=>{
  await setup(page)
  await page.evaluate(()=>window.tapTreasuryTest.failDeployment())
  await fillTreasury(page,'Unavailable contract')
  await page.getByRole('button',{name:'Review setup',exact:true}).click()
  await expect(page.locator('.app-toast[role="alert"]')).toContainText('deployment could not be verified')
  await expect(page.getByRole('button',{name:'Approve in JoyID',exact:true})).toHaveCount(0)
  expect(await page.evaluate(()=>window.tapTreasuryTest.submissions())).toHaveLength(0)
  expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('tap.treasury.browser.')))).toHaveLength(0)
})

test('review keeps the header icons and edits, and reset clears only the draft',async({page})=>{
  await setup(page)
  await review(page,'Keep my edits')
  await expect(page.getByRole('heading',{name:'Review',exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'reset',exact:true})).toHaveCount(0)
  for(const name of ['Back','Approve in JoyID']){
    const button=page.getByRole('button',{name,exact:true})
    await expect(button).toHaveCSS('border-top-width','0px')
    await expect(button.locator('svg')).toHaveAttribute('stroke-width','2.5')
  }
  await page.getByRole('button',{name:'Back to form',exact:true}).click()
  await expect(page.getByLabel('Treasury name',{exact:true})).toHaveValue('Keep my edits')
  await page.getByRole('button',{name:'reset',exact:true}).click()
  await expect(page.getByLabel('Treasury name',{exact:true})).toHaveValue('')
  expect(await page.evaluate(()=>window.tapTreasuryTest.submissions())).toHaveLength(0)
})

test('a JoyID placeholder estimate at the fee cap still submits the unchanged signed transaction',async({page})=>{
  await page.route('https://fonts.googleapis.com/**',route=>route.abort())
  await page.context().route('https://testnet.joyid.dev/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>JoyID fixture</title>'}))
  await page.goto('/e2e/fixtures/treasury.html?fee=high',{waitUntil:'domcontentloaded'})
  await page.getByRole('button',{name:'commence',exact:true}).click()
  await review(page,'Fee cap recovery')
  await approveTreasury(page)
  await expect(page.getByRole('heading',{name:'Creating your treasury',exact:true})).toBeVisible()
  expect(await page.evaluate(()=>window.tapTreasuryTest.submissions())).toHaveLength(1)
  await expect(page.getByRole('button',{name:'copy error details',exact:true})).toHaveCount(0)
  await confirmTreasury(page,'Fee cap recovery')
})
