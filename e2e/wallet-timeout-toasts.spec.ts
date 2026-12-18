import {test,expect} from '@playwright/test'
import {openTreasury} from './helpers/treasury'

for(const width of [1440,390])test(`intermittent balance timeouts retry without repeatedly reopening the header at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900})
  await page.clock.install()
  await openTreasury(page,'Unstable wallet connection')
  const amount=page.locator('.wallet-spendable-value > span').first(),toast=page.locator('.app-toast')
  await page.evaluate(()=>window.tapTreasuryTest.sharedBalance('1234000000'))
  await page.clock.runFor(1000)
  await expect(amount).toHaveText('12.34')
  await page.evaluate(()=>window.tapTreasuryTest.sharedBalanceError('The operation was aborted due to timeout'))
  await page.clock.runFor(1000)
  await expect(toast).toHaveText('the wallet service took too long to respond. tap will retry automatically.')
  await page.clock.runFor(8000)
  await expect(toast).toHaveCount(0)
  await expect(amount,'timeouts preserve the last successful balance').toHaveText('12.34')

  for(const balance of ['12.35','12.36','12.37']){
    await page.evaluate(value=>{window.tapTreasuryTest.sharedBalanceError(undefined);window.tapTreasuryTest.sharedBalance(String(Math.round(Number(value)*1e8)))},balance)
    await page.clock.runFor(2000)
    await expect(amount).toHaveText(balance)
    await page.evaluate(()=>window.tapTreasuryTest.sharedBalanceError('The operation was aborted due to timeout'))
    await page.clock.runFor(2000)
    await expect(toast,'a brief successful poll must not rearm the same timeout toast').toHaveCount(0)
  }
  await page.evaluate(()=>window.tapTreasuryTest.sharedBalanceError(undefined))
  await page.clock.runFor(32_000)
  await page.evaluate(()=>window.tapTreasuryTest.sharedBalanceError('The operation was aborted due to timeout'))
  await page.clock.runFor(1000)
  await expect(toast).toHaveText('the wallet service took too long to respond. tap will retry automatically.')
})
