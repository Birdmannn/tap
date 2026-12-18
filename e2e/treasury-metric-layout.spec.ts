import {test,expect} from '@playwright/test'
import {openTreasury} from './helpers/treasury'

for(const width of [1920,1440,1024,760,390,320])test(`treasury numbers stay inside their cells at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:1100})
  await openTreasury(page,'1000bit')
  const grid=page.getByRole('listitem',{name:'Treasury 1000bit',exact:true})
  const cases=[
    {payment:'9999',totalSiphoned:'29998',totalDeposited:'1000000000000',remaining:'999999970002',interval:60,rate:'≈0.0001CKB/min',paid:'≈0.0003CKB'},
    {payment:'1',totalSiphoned:'19',totalDeposited:'1000000000000',remaining:'999999999981',interval:31536000,rate:'0.00000001CKB/8.76Khr',paid:'0.00000019CKB'},
    {payment:'1844674407370955161',totalSiphoned:'1844674407370955161',totalDeposited:'18446744073709551615',remaining:'16602069666338596454',interval:60,rate:'18.4BCKB/min',paid:'18.4BCKB'},
  ]
  for(const [index,value] of cases.entries()){
    await page.evaluate(value=>window.tapTreasuryTest.activity({active:true,phase:'salary',rewards:'0',payment:value.payment,totalSiphoned:value.totalSiphoned,totalDeposited:value.totalDeposited,remaining:value.remaining,remainingSalary:value.remaining,interval:value.interval}),value)
    await expect(grid.locator('.wallet-treasury-status .treasury-metric-value')).toHaveText(value.rate)
    await expect(grid.locator('.treasury-siphoned-icon .treasury-metric-value')).toHaveText(value.paid)
    await expect.poll(()=>grid.evaluate(grid=>{
      const failures:string[]=[]
      const cells=grid.querySelectorAll<HTMLElement>('.treasury-metric-icon')
      for(const cell of cells){
        const bounds=cell.getBoundingClientRect()
        for(const el of cell.querySelectorAll<HTMLElement>('.treasury-metric-content, .treasury-metric-value, .treasury-currency-amount, small')){
          const value=el.getBoundingClientRect()
          if(value.left<bounds.left-1||value.right>bounds.right+1||value.top<bounds.top-1||value.bottom>bounds.bottom+1)failures.push(cell.getAttribute('aria-label')??'metric')
        }
      }
      return failures
    })).toEqual([])
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    if(index===0){
      await expect(grid.locator('.wallet-treasury-status button')).toHaveAttribute('aria-label',/0\.00009999 CKB/)
      await grid.locator('.treasury-siphoned-icon').click()
      await expect(grid.locator('.treasury-siphoned-icon [role="tooltip"]')).toContainText('0.00029998 CKB')
      await grid.locator('.treasury-siphoned-icon').click()
      await page.mouse.move(0,0)
      await page.screenshot({path:`test-results/treasury-metrics-${width}.png`,fullPage:true})
    }
  }
})
