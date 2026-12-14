import {ccc} from '@ckb-ccc/core'
import type { IncomingMessage,ServerResponse } from 'node:http'
import type { SalaryPayments } from './service.ts'
import type { SalaryAdvances } from './advanceService.ts'

export function paymentHandler(service:SalaryPayments,advances:SalaryAdvances,origin:string){
  const rates=new Map<string,{time:number;count:number}>()
  return async(req:IncomingMessage,res:ServerResponse)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff')
    const reply=(status:number,value:unknown)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value,(_,v)=>typeof v==='bigint'?String(v):v))}
    if(req.headers.origin!==origin){reply(403,{error:'Use the configured Tap app.'});return}
    res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type')
    if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}
    try{
      const url=new URL(req.url??'/','http://localhost'),path=url.pathname
      const ip=req.socket.remoteAddress??'local',now=Date.now()
      for(const[key,value]of rates)if(now-value.time>60_000)rates.delete(key)
      const rate=rates.get(ip)??{time:now,count:0};rate.count++;rates.set(ip,rate)
      if(rate.count>60||rates.size>1000){reply(429,{error:'Please wait before making another payment request.'});return}
      const balance=path.match(/^\/v1\/treasuries\/(0x[0-9a-f]{64})\/balance$/)
      if(req.method==='GET'&&balance){
        const owner=await ccc.Address.fromString(url.searchParams.get('owner')??'',advances.client)
        reply(200,await advances.balance(balance[1],owner.script.hash()));return
      }
      if(req.method!=='POST'||!['/v1/payments/quote','/v1/payments/pay'].includes(path)){reply(404,{error:'Unknown payment endpoint.'});return}
      if(req.headers['content-type']?.split(';')[0]!=='application/json'){reply(415,{error:'Use a JSON payment request.'});return}
      let size=0,raw=''
      for await(const chunk of req){size+=Buffer.byteLength(chunk);if(size>40000){reply(413,{error:'Payment request is too large.'});return}raw+=chunk.toString()}
      const body=JSON.parse(raw)
      if(!body||typeof body!=='object')throw new Error('Invalid payment request.')
      if(path.endsWith('/quote')){
        if(typeof body.owner!=='string'||body.owner.length>300||typeof body.treasury!=='string'||typeof body.invoice!=='string'||typeof body.maxFee!=='string'||!/^\d{1,20}$/.test(body.maxFee))throw new Error('Provide a valid owner, treasury, invoice and fee budget.')
        reply(200,await service.quote(body.owner,body.treasury,body.invoice,BigInt(body.maxFee)));return
      }
      if(typeof body.nonce!=='string'||!/^[0-9a-f]{64}$/.test(body.nonce)||!body.signature||typeof body.signature.signature!=='string'||typeof body.signature.identity!=='string')throw new Error('A signed JoyID payment intent is required.')
      const result=await service.pay(body.nonce,body.signature)
      // Do not expose a successful payment's preimage or another user's data.
      reply(200,{hash:result.hash,status:result.status,amount:result.amount,fee:result.fee})
    }catch(error){reply(400,{error:error instanceof Error?error.message.slice(0,240):'Payment failed. Preserve the signed intent and check the same payment.'})}
  }
}
