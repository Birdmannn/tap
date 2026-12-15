import {test,expect} from '@playwright/test'
import {decodeSearch} from '@joyid/common'
import {openTreasury} from './helpers/treasury'
import {ccc} from '@ckb-ccc/core'

const node='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
for(const width of [1440,390])test(`wallet arrows receive to spendable funds and send invoice/keysend with exact approval at ${width}px`,async({page,context})=>{
  await page.setViewportSize({width,height:900})
  await context.route('https://testnet.joyid.dev/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>JoyID payment approval fixture</title>'}))
  await openTreasury(page,'Wallet transfers')
  const chainAddress=(await ccc.Address.fromKnownScript(new ccc.ClientPublicTestnet(),ccc.KnownScript.Secp256k1Blake160,`0x${'11'.repeat(20)}`)).toString()
  let invoice:{id:string;source:string;amount:string;invoice:string;status:string}|undefined,quoteMessage='',posts=0,kind=''
  const origin=new URL(page.url()).origin,nonce='66'.repeat(32)
  await page.route('http://127.0.0.1:8229/v1/wallet/**',async route=>{
    const request=route.request(),url=new URL(request.url()),headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
    if(request.method()==='OPTIONS'){await route.fulfill({status:204,headers});return}
    let body:unknown
    if(url.pathname==='/v1/wallet/receive'&&request.method()==='GET')body={source:'tap',publicKey:node,onchainAddress:chainAddress,canSend:true,canInvoice:true,keysend:false,help:'Use a unique invoice or your Tap deposit address.'}
    else if(url.pathname==='/v1/wallet/receive'){
      const input=request.postDataJSON();expect(input.source).toBe('tap');expect(input.amount).toBe('500000000')
      invoice={id:input.id,source:'tap',amount:input.amount,invoice:'fibt1walletreceivefixture',status:'open'};body=invoice
    }else if(url.pathname.includes('/invoices/')){
      if(url.pathname.endsWith('/cancel'))invoice!.status='cancelled'
      body=invoice
    }else if(url.pathname.endsWith('/quote')){
      const input=request.postDataJSON(),expiresAt=Date.now()+300000;kind=input.kind
      expect(input.source).toBe('tap')
      expect(input.destination).toBe(input.kind==='invoice'?'fibt1payfixture':input.kind==='onchain'?chainAddress:node)
      quoteMessage=JSON.stringify({protocol:'tap.wallet.payment.v1',network:'testnet',origin,owner:input.owner,source:'tap',kind:input.kind==='onchain'?'invoice':input.kind,destination:input.kind==='onchain'?'fibt1withdrawfixture':input.destination,amount:input.kind==='onchain'?'10000000000':'500000000',maxFee:input.maxFee,nonce,expiresAt,...(input.kind==='onchain'?{withdrawal:{id:'withdrawal-fixture',address:chainAddress,amount:'10000000000',transactionHash:`0x${'99'.repeat(32)}`,networkFeePaidBy:'tap'}}:{})})
      body={nonce,expiresAt,message:quoteMessage}
    }else if(url.pathname.endsWith('/pay')){
      posts++;expect(request.postDataJSON().nonce).toBe(nonce)
      body={id:nonce,source:'tap',amount:kind==='onchain'?'10000000000':'500000000',hash:`0x${'44'.repeat(32)}`,fee:'0',status:'succeeded',...(kind==='onchain'?{transactionHash:`0x${'99'.repeat(32)}`}:{})}
    }else{await route.fallback();return}
    await route.fulfill({headers,contentType:'application/json',body:JSON.stringify(body)})
  })
  const receive=page.getByRole('button',{name:'receive',exact:true})
  await receive.click()
  const receivePanel=page.getByRole('region',{name:'Receive wallet funds'})
  await expect(receivePanel).toBeVisible()
  await receivePanel.getByLabel('Amount (CKB)',{exact:true}).fill('5')
  await receivePanel.getByRole('button',{name:'generate wallet invoice',exact:true}).click()
  await expect(receivePanel.locator('.receive-invoice-text')).toHaveText('fibt1walletreceivefixture')
  await expect(receivePanel.getByRole('img',{name:'Scannable Fiber invoice'})).toBeVisible()
  await receivePanel.getByRole('button',{name:'reset wallet invoice',exact:true}).click()
  await expect(receivePanel.getByLabel('Amount (CKB)',{exact:true})).toBeEnabled()
  await receivePanel.getByRole('combobox',{name:'Receive with',exact:true}).click()
  await receivePanel.getByRole('option',{name:'On-chain CKB',exact:true}).click()
  await expect(receivePanel.locator('.wallet-receive-detail')).toHaveText(chainAddress)
  await expect(receivePanel).toContainText('six confirmations')
  await receivePanel.getByRole('button',{name:'Close wallet receive',exact:true}).click()
  await expect(receivePanel).toHaveCount(0)
  await page.locator('.app-header').evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)))
  await expect(receive).toBeFocused()
  for(const method of ['invoice','keysend','onchain']){
    await page.getByRole('button',{name:'send',exact:true}).click()
    const sendPanel=page.getByRole('region',{name:'Send wallet funds'})
    await expect(sendPanel).toBeVisible()
    await sendPanel.getByRole('combobox',{name:'Send with',exact:true}).click()
    await sendPanel.getByRole('option',{name:method==='invoice'?'Fiber invoice':method==='keysend'?'Fiber keysend':'On-chain CKB',exact:true}).click()
    await sendPanel.getByLabel(method==='invoice'?'Invoice':method==='onchain'?'CKB address':'Receiving public key',{exact:true}).fill(method==='invoice'?'fibt1payfixture':method==='onchain'?chainAddress:node)
    if(method!=='invoice')await sendPanel.getByLabel('Amount (CKB)',{exact:true}).fill(method==='onchain'?'100':'5')
    await sendPanel.getByRole('button',{name:'review wallet payment',exact:true}).click()
    await expect(sendPanel).toContainText(`${method==='onchain'?'100':'5'} CKB · maximum fee 0 CKB`);expect(kind).toBe(method)
    if(method==='onchain'){await expect(sendPanel).toContainText(chainAddress);await expect(sendPanel).toContainText('Tap pays the CKB network fee')}
    const before=posts,opened=page.waitForEvent('popup')
    await sendPanel.getByRole('button',{name:'approve wallet payment',exact:true}).click()
    const popup=await opened;await popup.waitForURL(url=>url.origin==='https://testnet.joyid.dev')
    const payload=decodeSearch(new URL(popup.url()).searchParams.get('_data_')!) as {challenge:string};expect(payload.challenge).toBe(quoteMessage);expect(posts).toBe(before)
    await popup.evaluate(()=>window.opener.postMessage({type:'SignMessage',data:{alg:-7,message:'fixture',signature:'fixture'}},'*'))
    await expect(sendPanel.getByRole('status')).toContainText(method==='onchain'?'on-chain withdrawal confirmed':'fiber payment sent');expect(posts).toBe(before+1)
    await sendPanel.getByRole('button',{name:'Close wallet send',exact:true}).click()
    await page.mouse.move(0,500)
    await expect(page.locator('.app-header')).not.toHaveClass(/app-header-setup/)
    await page.locator('.app-header').evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)))
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
