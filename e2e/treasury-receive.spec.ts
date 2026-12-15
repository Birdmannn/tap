import { test, expect } from '@playwright/test'
import {openTreasury} from './helpers/treasury'
import jsQR from 'jsqr'
import {PNG} from 'pngjs'

const publicKey='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
for(const width of [1440,390]){
  test(`address file icon opens Fiber receive and restores the compact wallet at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:900})
    await page.route('https://fonts.googleapis.com/**',route=>route.abort())
    await page.route('http://127.0.0.1:8229/v1/fiber',route=>route.fulfill({contentType:'application/json',headers:{'Access-Control-Allow-Origin':new URL(page.url()).origin},body:JSON.stringify({network:'testnet',nodePublicKey:publicKey,assets:[{id:'ckb',symbol:'CKB'}],depositsEnabled:true})}))
    await openTreasury(page,'Receive test')
    await page.mouse.click(2,300)
    const header=page.locator('.app-header')
    await header.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
    await page.addStyleTag({content:'.wallet-body { min-height: 1600px; }'})
    await page.evaluate(()=>scrollTo(0,100))
    await expect(header).toHaveClass(/app-header-compact/)
    await header.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
    const file=page.getByRole('button',{name:'receive into this treasury with Fiber',exact:true})
    await file.scrollIntoViewIfNeeded()
    const scroll=await page.evaluate(()=>scrollY),bodyTop=(await page.locator('.wallet-body').boundingBox())!.y
    await page.locator('.treasury-address-cell').hover()
    await expect(file).toHaveCSS('opacity','1')
    await expect(page.getByRole('button',{name:'copy treasury address',exact:true})).toHaveCSS('opacity','1')
    await file.click()
    await expect(page.getByRole('region',{name:'Treasury Fiber receive',exact:true})).toBeVisible()
    await expect(page.getByLabel('Tap receiving node',{exact:true})).toHaveText(publicKey)
    await expect(page.getByRole('combobox',{name:'Token',exact:true})).toHaveText('CKB · testnet')
    await page.getByLabel('Amount',{exact:true}).fill('1e2')
    await expect(page.getByLabel('Amount',{exact:true})).toHaveValue('')
    await page.getByLabel('Amount',{exact:true}).fill('100')
    await expect(page.getByRole('button',{name:'generate invoice',exact:true})).toBeEnabled()
    await expect(page.locator('.treasury-receive-panel')).not.toContainText('saved in your browser')
    expect((await page.locator('.wallet-body').boundingBox())!.y).toBeCloseTo(bodyTop,0)
    await page.getByRole('button',{name:'Close Fiber receive',exact:true}).click()
    await header.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
    await expect(file).toBeFocused()
    expect(await page.evaluate(()=>scrollY)).toBe(scroll)
    await expect(header).toHaveClass(/app-header-compact/)
    await page.getByRole('button',{name:'view the saved settings for this treasury.',exact:true}).click()
    await page.locator('.treasury-config-panel .treasury-address-invoice').click()
    await expect(page.getByRole('heading',{name:'Receive',exact:true})).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.treasury-receive-panel')).toHaveCount(0)
  })
}

for(const width of [1440,390])test(`the displayed QR and clipboard contain the same complete long invoice at ${width}px`,async({page},testInfo)=>{
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async(text:string)=>sessionStorage.setItem('tap-test-clipboard',text)}}))
  const invoice='fibt1'+'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.repeat(23)
  let deposit:{id:string;amount:string;invoice:string;asset:string;status:string}|undefined
  let rejectReset=true,cancellations=0
  const creations:{id:string;amount:string}[]=[]
  await page.route('http://127.0.0.1:8229/v1/**',async route=>{
    const request=route.request(),url=new URL(request.url()),headers={'Access-Control-Allow-Origin':new URL(page.url()).origin,'Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
    if(request.method()==='OPTIONS'){await route.fulfill({status:204,headers});return}
    if(url.pathname==='/v1/fiber'){
      await route.fulfill({headers,contentType:'application/json',body:JSON.stringify({network:'testnet',nodePublicKey:publicKey,assets:[{id:'ckb',symbol:'CKB'}],depositsEnabled:true})});return
    }
    if(url.pathname.includes('/deposit-invoices')){
      if(url.pathname.endsWith('/cancel')){
        cancellations++
        expect(url.pathname).toBe(`/v1/deposit-invoices/${deposit!.id}/cancel`)
        if(rejectReset){await route.fulfill({status:400,headers,contentType:'application/json',body:JSON.stringify({error:'Cancellation could not be confirmed. Retry reset.'})});return}
        deposit={...deposit!,status:'cancelled'}
      }else if(request.method()==='POST'){
        const input=request.postDataJSON()
        creations.push({id:input.requestId,amount:input.amount})
        deposit={id:input.requestId,amount:input.amount,invoice:creations.length===1?invoice:invoice+'q',asset:'ckb',status:'open'}
      }
      await route.fulfill({headers,contentType:'application/json',body:JSON.stringify(deposit)});return
    }
    await route.continue()
  })
  await openTreasury(page,'Invoice preview')
  await page.mouse.click(2,300)
  await page.locator('.treasury-address-cell').hover()
  await page.getByRole('button',{name:'receive into this treasury with Fiber',exact:true}).click()
  await page.getByLabel('Amount',{exact:true}).fill('100')
  await page.getByRole('button',{name:'generate invoice',exact:true}).click()
  const grid=page.getByRole('group',{name:'Fiber invoice',exact:true}),qr=grid.getByRole('img',{name:'Scannable Fiber invoice',exact:true})
  await expect(grid.locator('.receive-invoice-text')).toHaveText(invoice)
  await expect(qr).toBeVisible()
  await page.locator('.app-header').evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)))
  await grid.screenshot({path:testInfo.outputPath('invoice-grid.png')})
  // Decode the actual displayed pixels, including CSS scaling and quiet zone.
  const raster=PNG.sync.read(await qr.screenshot({path:testInfo.outputPath('qr-pixels.png')}))
  expect(jsQR(new Uint8ClampedArray(raster.data),raster.width,raster.height)?.data).toBe(invoice)
  const box=(await grid.boundingBox())!,header=(await page.locator('.app-header').boundingBox())!
  if(width>760)expect(box.height/header.height).toBeCloseTo(.4,2)
  expect(await grid.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  const textBox=grid.locator('.receive-invoice-text-box'),copy=textBox.locator('button')
  await textBox.hover()
  await expect(copy).toHaveCSS('backdrop-filter','blur(4px)')
  await expect(copy).toHaveCSS('opacity','1')
  await copy.click()
  expect(await page.evaluate(()=>sessionStorage.getItem('tap-test-clipboard'))).toBe(invoice)
  await expect(copy.locator('.treasury-address-check-icon')).toHaveCSS('opacity','1')
  await page.mouse.move(1,1)
  await expect(copy).toHaveCSS('backdrop-filter','none')
  await expect(copy).toHaveCSS('opacity','0')
  await page.getByRole('button',{name:'Close Fiber receive',exact:true}).click()
  await page.locator('.treasury-address-cell').hover()
  await page.getByRole('button',{name:'receive into this treasury with Fiber',exact:true}).click()
  await expect(page.getByRole('img',{name:'Scannable Fiber invoice',exact:true})).toBeVisible()
  await expect(page.locator('.receive-invoice-text')).toHaveText(invoice)
  await page.getByRole('button',{name:'reset invoice',exact:true}).click()
  await expect(page.locator('.app-toast')).toHaveText('cancellation could not be confirmed. retry reset.')
  await expect(page.getByLabel('Amount',{exact:true})).toBeDisabled()
  await expect(page.locator('.receive-invoice-text')).toHaveText(invoice)
  const saved=await page.evaluate(()=>JSON.parse(Object.entries(sessionStorage).find(([key])=>key.startsWith('tap.deposit.request.v1:'))![1]))
  expect(saved.id).toBe(creations[0].id)
  rejectReset=false
  await page.getByRole('button',{name:'reset invoice',exact:true}).click()
  await expect(page.locator('.receive-invoice-grid')).toHaveCount(0)
  await expect(page.getByLabel('Amount',{exact:true})).toBeEnabled()
  await expect(page.getByLabel('Token',{exact:true})).toBeEnabled()
  expect(await page.evaluate(()=>Object.keys(sessionStorage).some(key=>key.startsWith('tap.deposit.request.v1:')))).toBe(false)
  await page.getByLabel('Amount',{exact:true}).fill('200')
  await page.getByRole('button',{name:'generate invoice',exact:true}).click()
  await expect(page.getByText('200 CKB invoice',{exact:true})).toBeVisible()
  await expect(page.locator('.receive-invoice-text')).toHaveText(invoice+'q')
  expect(creations).toHaveLength(2)
  expect(creations[1].id).not.toBe(creations[0].id)
  expect(creations[1].amount).toBe('20000000000')
  expect(cancellations).toBe(2)
})
