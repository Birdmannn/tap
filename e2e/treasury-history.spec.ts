import {test,expect} from '@playwright/test'
import {openTreasury} from './helpers/treasury'

for(const width of [1440,390])test(`treasury name receipt opens deposit history in the header at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900})
  await openTreasury(page,'Deposit receipts')
  let reads=0,offline=false,empty=false
  const onchain=`0x${'11'.repeat(32)}`,fiber=`0x${'22'.repeat(32)}`
  await page.route('**/v1/treasuries/*/history*',async route=>{
    reads++
    const url=new URL(route.request().url()),treasury=url.pathname.split('/')[3],cursor=url.searchParams.get('cursor')
    await route.fulfill({status:offline?503:200,headers:{'Access-Control-Allow-Origin':new URL(page.url()).origin},contentType:'application/json',body:JSON.stringify(offline?{error:'History is temporarily unavailable.'}:{treasury,entries:empty?[]:cursor?[{id:'old',type:'onchain',amount:'20000000000',status:'confirmed',transactionHash:`0x${'44'.repeat(32)}`,outputIndex:0,timestamp:1797400000000,confirmations:100}]:[
      {id:'direct',type:'onchain',amount:'200000000000',status:'confirmed',transactionHash:onchain,outputIndex:0,timestamp:1797460000000,confirmations:10},
      {id:'fiber',type:'fiber',amount:'10000000000',status:'confirmed',transactionHash:fiber,paymentHash:`0x${'33'.repeat(32)}`,outputIndex:0,timestamp:1797450000000,confirmations:20},
    ],...(!empty&&!cursor?{nextCursor:'0x01'}:{})})})
  })
  const grid=page.getByRole('listitem',{name:'Treasury Deposit receipts',exact:true}),button=grid.getByRole('button',{name:'view deposits for Deposit receipts',exact:true})
  await page.mouse.move(0,0)
  await expect(button).toHaveCSS('opacity','0')
  await grid.locator('.wallet-treasury-name').hover()
  await expect(button).toHaveCSS('opacity','1')
  const nameBounds=(await grid.locator('.wallet-treasury-name').boundingBox())!,buttonBounds=(await button.boundingBox())!
  expect(buttonBounds.x+buttonBounds.width).toBeLessThanOrEqual(nameBounds.x+nameBounds.width)
  await button.click()
  const panel=page.getByRole('region',{name:'Deposits for Deposit receipts',exact:true})
  await expect(panel).toBeVisible()
  await expect(page.locator('.app-header')).toHaveClass(/app-header-setup/)
  await expect(panel.getByRole('listitem')).toHaveCount(2)
  await expect(panel).toContainText('+2000 CKB');await expect(panel).toContainText('fiber');await expect(panel).toContainText('onchain')
  await expect(panel.getByRole('link',{name:`view onchain deposit transaction ${onchain}`})).toHaveAttribute('href',`https://pudge.explorer.nervos.org/transaction/${onchain}`)
  await panel.getByRole('button',{name:'load earlier transactions',exact:true}).click()
  await expect(panel.getByRole('listitem')).toHaveCount(3)
  offline=true
  await panel.getByRole('button',{name:'refresh deposit history',exact:true}).click()
  await expect(page.locator('.app-toast[role="alert"]')).toContainText('history is temporarily unavailable.')
  await expect(panel.getByRole('listitem'),'a failed refresh preserves the previous receipts').toHaveCount(3)
  offline=false;empty=true
  await panel.getByRole('button',{name:'refresh deposit history',exact:true}).click()
  await expect(panel).toContainText('no incoming deposits yet.')
  empty=false
  await panel.getByRole('button',{name:'refresh deposit history',exact:true}).click()
  await expect(panel.getByRole('listitem')).toHaveCount(2)
  await page.screenshot({path:`test-results/treasury-history-${width}.png`})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await expect(page.locator('.app-toast')).toHaveCount(0,{timeout:7000})
  await panel.getByRole('button',{name:'Close deposit history',exact:true}).click()
  await expect(panel).toHaveCount(0)
  await expect(page.locator('.app-header')).not.toHaveClass(/app-header-setup/)
  await expect(button).toBeFocused()
  expect(reads).toBeGreaterThanOrEqual(5)
})
