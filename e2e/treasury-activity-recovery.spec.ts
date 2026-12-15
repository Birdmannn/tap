import {test,expect} from '@playwright/test'
import {ccc} from '@ckb-ccc/core'
import {openTreasury} from './helpers/treasury'

for(const width of [1440,390])test(`treasury grid remains usable and resumes after a signal timeout at ${width}px`,async({page})=>{
  test.setTimeout(65000)
  await page.setViewportSize({width,height:900})
  await openTreasury(page,'Retrying treasury')
  const raw=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('tap-test-ledger')!).cells.find((value:string)=>JSON.parse(value).outputData.startsWith('0x5441505245533032')))
  const cell=ccc.Cell.from(JSON.parse(raw)),treasury=cell.cellOutput.type!.hash(),origin=new URL(page.url()).origin
  let reads=0,stalled=false,recovered=false,upstreamTimeout=false
  await page.route('http://127.0.0.1:8229/v1/**',async route=>{
    const request=route.request(),url=new URL(request.url()),headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
    if(request.method()==='OPTIONS'){await route.fulfill({status:204,headers});return}
    const owner=(await ccc.Address.fromString(url.searchParams.get('owner')!,new ccc.ClientPublicTestnet())).script.hash()
    let body:unknown
    if(url.pathname==='/v1/wallet/setups')body={setups:[{treasury,owner,recipient:{mode:'tap'},status:'ready',ready:true,message:'treasury ready'}]}
    else if(url.pathname==='/v1/wallet/balance')body={source:'tap',amount:'1234000000',asset:'ckb',updatedAt:Date.now()}
    else if(url.pathname==='/v1/wallet/treasuries'){
      reads++
      if(upstreamTimeout){
        upstreamTimeout=false
        await route.fulfill({status:400,headers,contentType:'application/json',body:JSON.stringify({error:'The operation was aborted due to timeout'})});return
      }
      if(stalled&&!recovered){
        await new Promise(resolve=>setTimeout(resolve,16000))
        recovered=true
      }
      const totalSiphoned=recovered?'3000000000':'2000000000',remaining=recovered?'9997000000000':'9998000000000'
      body={activities:[{treasury,owner,stateRef:`${cell.outPoint.txHash}:0`,updatedAt:Date.now(),chainUpdatedAt:Date.now(),active:true,phase:'salary',payment:'1000000000',interval:60,totalDeposited:'10000000000000',remaining,remainingSalary:remaining,totalSiphoned,rewards:'0'}]}
    }else throw new Error(`Unexpected fixture request: ${url.pathname}`)
    await route.fulfill({headers,contentType:'application/json',body:JSON.stringify(body)}).catch(()=>{})
  })
  await page.goto('/e2e/fixtures/treasury.html?service=external',{waitUntil:'domcontentloaded'})
  const grid=page.getByRole('listitem',{name:'Treasury Retrying treasury',exact:true}),paid=grid.locator('.treasury-siphoned-icon .treasury-metric-value')
  await expect(paid).toHaveText('20CKB')
  upstreamTimeout=true
  await expect(page.locator('.app-toast')).toHaveText('the wallet service took too long to respond. tap will retry automatically.',{timeout:6000})
  stalled=true
  await expect(page.locator('.app-toast')).toHaveCount(0,{timeout:7000})
  await expect(paid).toHaveText('20CKB')
  await expect(grid).toHaveAttribute('aria-busy','false')
  await expect(grid.locator('.treasury-tap-mark-active')).toHaveCount(1)
  await grid.getByRole('button',{name:'view the saved settings for this treasury.'}).click()
  await expect(page.locator('.header-setup-surface')).toBeVisible()
  await page.getByRole('button',{name:'Close configuration',exact:true}).click()
  await expect(paid).toHaveText('30CKB',{timeout:23000})
  expect(reads).toBeGreaterThanOrEqual(4)
  await expect(page.locator('.wallet-body')).not.toContainText('signal')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
