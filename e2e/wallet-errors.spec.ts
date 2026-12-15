import {test,expect} from '@playwright/test'
import {ccc} from '@ckb-ccc/core'
import {openTreasury} from './helpers/treasury'

for(const width of [1440,390])test(`wallet errors use header toasts and receive retries recover at ${width}px`,async({page})=>{
  test.setTimeout(60000)
  await page.setViewportSize({width,height:900})
  await openTreasury(page,'Error recovery')
  const raw=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('tap-test-ledger')!).cells.find((value:string)=>JSON.parse(value).outputData.startsWith('0x5441505245533032')))
  const treasury=ccc.Cell.from(JSON.parse(raw)).cellOutput.type!.hash(),origin=new URL(page.url()).origin
  let activityOffline=true,setupOffline=false,receiveOffline=true,receiveReads=0,healthyActivityReads=0,failedActivityReads=0
  await page.route('http://127.0.0.1:8229/v1/**',async route=>{
    const request=route.request(),url=new URL(request.url()),headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
    if(request.method()==='OPTIONS'){await route.fulfill({status:204,headers});return}
    let body:unknown,status=200
    if(url.pathname==='/v1/wallet/setups'){
      const owner=(await ccc.Address.fromString(url.searchParams.get('owner')!,new ccc.ClientPublicTestnet())).script.hash()
      body={setups:[{treasury,owner,recipient:{mode:'tap'},ready:!setupOffline,status:setupOffline?'failed':'ready',message:setupOffline?'Recipient connection failed.':'treasury ready'}]}
    }else if(url.pathname==='/v1/wallet/treasuries'){
      if(activityOffline){failedActivityReads++;status=503;body={error:'Treasury activity is temporarily unavailable.'}}
      else{healthyActivityReads++;body={activities:[]}}
    }else if(url.pathname==='/v1/wallet/balance')body={source:'tap',amount:'1234000000',asset:'ckb',updatedAt:Date.now()}
    else if(url.pathname==='/v1/wallet/receive'){
      if(request.method()==='GET'){
        receiveReads++
        if(receiveOffline){status=503;body={error:'Receiving is temporarily unavailable.'}}
        else body={source:'tap',publicKey:`0x02${'11'.repeat(32)}`,canInvoice:true,keysend:false,help:'Share a unique invoice.'}
      }else{status=503;body={error:'Invoice creation is temporarily unavailable.'}}
    }else if(url.pathname.endsWith('/quote')){status=503;body={error:'Payment review is temporarily unavailable.'}}
    else{status=500;body={error:`Unexpected test request: ${url.pathname}`}}
    await route.fulfill({headers,status,contentType:'application/json',body:JSON.stringify(body)})
  })
  await page.goto('/e2e/fixtures/treasury.html?service=external',{waitUntil:'domcontentloaded'})
  const toast=page.locator('.app-toast'),body=page.locator('.wallet-body')
  await expect(toast).toHaveText('treasury activity is temporarily unavailable.')
  await expect(body).not.toContainText('temporarily unavailable')
  await expect(page.getByText('tap: treasury allowance protocol',{exact:true})).toBeVisible()
  await expect(toast).toHaveCount(0,{timeout:7000})
  const failures=failedActivityReads
  await expect.poll(()=>failedActivityReads).toBeGreaterThan(failures)
  await expect(toast).toHaveCount(0)
  activityOffline=false
  await expect.poll(()=>healthyActivityReads).toBeGreaterThan(0)
  activityOffline=true
  await expect(toast).toHaveText('treasury activity is temporarily unavailable.')
  activityOffline=false;setupOffline=true
  await expect(toast).toHaveText('recipient connection failed.')
  await expect(body).not.toContainText('connection failed')
  setupOffline=false
  await expect(page.locator('.wallet-treasury-grid')).toHaveCount(1)

  await page.getByRole('button',{name:'receive',exact:true}).click()
  const receive=page.getByRole('region',{name:'Receive wallet funds'})
  await expect(toast).toHaveText('receiving is temporarily unavailable.')
  await expect(receive.getByRole('alert')).toHaveCount(0)
  receiveOffline=false;const reads=receiveReads
  await expect(receive.getByRole('button',{name:'generate wallet invoice',exact:true})).toBeEnabled()
  expect(receiveReads).toBeGreaterThan(reads)
  await receive.getByLabel('Amount (CKB)',{exact:true}).fill('5')
  await receive.getByRole('button',{name:'generate wallet invoice',exact:true}).click()
  await expect(toast).toHaveText('invoice creation is temporarily unavailable.')
  await expect(receive.getByRole('alert')).toHaveCount(0)
  await receive.getByRole('button',{name:'Close wallet receive',exact:true}).click()
  await page.locator('.app-header').evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)))

  await page.getByRole('button',{name:'send',exact:true}).click()
  const send=page.getByRole('region',{name:'Send wallet funds'})
  await send.getByLabel('Invoice',{exact:true}).fill('fibt1testinvoice')
  await send.getByRole('button',{name:'review wallet payment',exact:true}).click()
  await expect(toast).toHaveText('payment review is temporarily unavailable.')
  await expect(send.getByRole('alert')).toHaveCount(0)
  await expect(send.getByLabel('Invoice',{exact:true})).toHaveValue('fibt1testinvoice')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
