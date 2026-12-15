import type {IncomingMessage,ServerResponse} from 'node:http'
import type {ccc} from '@ckb-ccc/core'
import {NodeReadAuthorizationError} from './nodeBalance.ts'
import type {WalletTransfers} from './walletTransfers.ts'
import type {WalletPaymentInput} from '../src/walletTransfer.ts'
import type {WalletWithdrawals} from './walletWithdrawals.ts'

export function walletHandler(service:WalletTransfers,origin:string,withdrawals?:WalletWithdrawals){
  const rates=new Map<string,{at:number;count:number}>()
  return async(req:IncomingMessage,res:ServerResponse)=>{
    const reply=(status:number,body:unknown)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body))}
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff')
    if(req.headers.origin!==origin){reply(403,{error:'Use the configured Tap app.'});return}
    res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type,Authorization')
    if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}
    try{
      const now=Date.now(),ip=req.socket.remoteAddress??'local'
      for(const[key,rate]of rates)if(now-rate.at>60000)rates.delete(key)
      const rate=rates.get(ip)??{at:now,count:0};rates.set(ip,rate)
      if(++rate.count>120||rates.size>1000){reply(429,{error:'Please wait before requesting another wallet operation.'});return}
      const url=new URL(req.url??'/','http://localhost'),token=req.headers.authorization?.replace(/^Bearer /,'')??''
      if(req.method==='GET'&&url.pathname==='/v1/wallet/receive'){reply(200,await service.info(url.searchParams.get('owner')??'',url.searchParams.get('source')??'tap',token));return}
      const invoice=url.pathname.match(/^\/v1\/wallet\/invoices\/([a-zA-Z0-9_-]{16,80})(\/cancel)?$/)
      // The random request ID is a recovery/cancellation capability. It is not
      // included in the shareable invoice or its payment hash.
      if(invoice&&req.method==='GET'&&!invoice[2]){reply(200,await service.invoiceStatus(invoice[1]));return}
      if(req.method!=='POST'){reply(404,{error:'Unknown wallet operation.'});return}
      if(req.headers['content-type']?.split(';')[0]!=='application/json')throw new Error('Use a JSON wallet request.')
      let raw='',size=0
      for await(const chunk of req){size+=Buffer.byteLength(chunk);if(size>40000)throw new Error('Wallet request is too large.');raw+=chunk.toString()}
      const body=JSON.parse(raw)
      if(!body||typeof body!=='object'||Array.isArray(body))throw new Error('Invalid wallet request.')
      if(invoice&&invoice[2]){reply(200,await service.invoiceStatus(invoice[1],true));return}
      if(url.pathname==='/v1/wallet/transfers/cancel-quote'){
        if(!withdrawals||typeof body.nonce!=='string'||!/^[0-9a-f]{64}$/.test(body.nonce))throw new Error('Choose a saved withdrawal quote.')
        reply(200,await withdrawals.cancelQuote(body.nonce));return
      }
      if(url.pathname==='/v1/wallet/receive'){
        if(typeof body.owner!=='string'||typeof body.source!=='string'||typeof body.id!=='string'||typeof body.amount!=='string')throw new Error('Provide the wallet source and CKB amount.')
        reply(200,await service.createInvoice(body.owner,body.source,body.id,body.amount,token));return
      }
      if(url.pathname==='/v1/wallet/transfers/quote'){
        if(body.kind==='onchain'){
          if(!withdrawals||typeof body.owner!=='string'||typeof body.source!=='string'||typeof body.destination!=='string'||typeof body.amount!=='string'||typeof body.maxFee!=='string')throw new Error('Provide a CKB withdrawal address and amount.')
          reply(200,await withdrawals.quote(body.owner,body.source,body.destination,body.amount,body.maxFee));return
        }
        if(typeof body.owner!=='string'||body.owner.length>300||typeof body.source!=='string'||typeof body.destination!=='string'||body.destination.length>16000||typeof body.maxFee!=='string'||(body.amount!==undefined&&typeof body.amount!=='string')||!['invoice','keysend'].includes(body.kind))throw new Error('Provide a valid wallet payment request.')
        reply(200,await service.quote(body as WalletPaymentInput));return
      }
      if(url.pathname==='/v1/wallet/transfers/pay'){
        if(typeof body.nonce!=='string'||!/^[0-9a-f]{64}$/.test(body.nonce)||typeof body.signature?.signature!=='string'||typeof body.signature?.identity!=='string')throw new Error('Approve this exact payment in JoyID.')
        reply(200,await service.pay(body.nonce,body.signature as ccc.Signature));return
      }
      reply(404,{error:'Unknown wallet operation.'})
    }catch(error){reply(error instanceof NodeReadAuthorizationError?401:400,{error:error instanceof Error?error.message.slice(0,240):'Wallet operation could not complete. Check the saved request before retrying.'})}
  }
}
