import type {IncomingMessage,ServerResponse} from 'node:http'
import {ccc} from '@ckb-ccc/core'
import {TreasurySetup} from './treasurySetup.ts'
import {NodeBalances,NodeReadAuthorizationError} from './nodeBalance.ts'
import {SalaryAdvances} from './advanceService.ts'
import {TreasuryActivityReader} from './treasuryActivity.ts'
import {treasuryDepositHistory} from './treasuryHistory.ts'

export function setupHandler(setup:TreasurySetup,balances:NodeBalances,advances:SalaryAdvances,origin:string){
  const rates=new Map<string,{time:number;count:number}>()
  let activity:TreasuryActivityReader|undefined
  return async(req:IncomingMessage,res:ServerResponse)=>{
    const reply=(status:number,body:unknown)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body))}
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff')
    if(req.headers.origin!==origin){reply(403,{error:'Use the configured Tap app.'});return}
    res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type,Authorization')
    if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}
    try{
      const ip=req.socket.remoteAddress??'local',now=Date.now()
      for(const[key,v]of rates)if(now-v.time>60_000)rates.delete(key)
      const rate=rates.get(ip)??{time:now,count:0};rates.set(ip,rate);if(++rate.count>240||rates.size>1000){reply(429,{error:'Please wait before refreshing again.'});return}
      const url=new URL(req.url??'/','http://localhost'),match=url.pathname.match(/^\/v1\/treasuries\/(0x[0-9a-f]{64})\/setup$/)
      const history=url.pathname.match(/^\/v1\/treasuries\/(0x[0-9a-f]{64})\/history$/)
      if(history&&req.method==='GET'){
        const owner=(await ccc.Address.fromString(url.searchParams.get('owner')??'',setup.client)).script.hash()
        reply(200,await treasuryDepositHistory(setup,history[1],owner,url.searchParams.get('cursor')??undefined));return
      }
      if(match&&req.method==='GET'){reply(200,await setup.status(match[1]));return}
      if(match&&req.method==='POST'){
        // Ownership/destination are taken exclusively from the confirmed contract.
        // No request-body recipient, funding amount or RPC endpoint is accepted.
        let raw='',size=0
        for await(const chunk of req){size+=Buffer.byteLength(chunk);if(size>2048)throw new Error('Setup request is too large.');raw+=chunk.toString()}
        if(raw.trim()&&Object.keys(JSON.parse(raw)).length)throw new Error('Setup uses the confirmed contract; no owner, recipient, funding amount or RPC fields are accepted.')
        reply(200,await setup.ensure(match[1]));return
      }
      if(url.pathname==='/v1/wallet/setups'&&req.method==='GET'){
        const owner=(await ccc.Address.fromString(url.searchParams.get('owner')??'',setup.client)).script.hash()
        const rows=setup.ledger.db.prepare('SELECT treasury,public_key FROM treasury_setups WHERE owner=?').all(owner)
        const channels=rows.some(row=>row.public_key)?(await setup.fiber.call<{channels:Parameters<TreasurySetup['status']>[1]}>('list_channels',{})).channels:[]
        reply(200,{setups:await Promise.all(rows.map(row=>setup.status(row.treasury as string,channels)))});return
      }
      if(url.pathname==='/v1/wallet/treasuries'&&req.method==='GET'){
        const owner=(await ccc.Address.fromString(url.searchParams.get('owner')??'',setup.client)).script.hash()
        activity??=new TreasuryActivityReader(setup)
        reply(200,await activity.read(owner));return
      }
      if(url.pathname==='/v1/wallet/balance'&&req.method==='GET'){
        const address=await ccc.Address.fromString(url.searchParams.get('owner')??'',setup.client),owner=address.script.hash(),source=url.searchParams.get('source')??'tap'
        if(source!=='tap'){reply(200,await balances.balance(owner,source,req.headers.authorization?.replace(/^Bearer /,'')??''));return}
        let total=setup.ledger.walletCredit(owner)
        if(total<0n)throw new Error('Wallet funding history needs reconciliation before further spending.')
        for(const account of setup.ledger.db.prepare("SELECT treasury FROM treasury_setups WHERE owner=? AND public_key=''").all(owner)){
          const verified=setup.ledger.db.prepare('SELECT verified_at,frozen FROM earning_accounts WHERE treasury=? AND owner=?').get(account.treasury,owner)
          if(verified&&!verified.frozen&&Date.now()-Number(verified.verified_at)<5000)total+=setup.ledger.balance(account.treasury as string,owner)
          else total+=(await advances.balance(account.treasury as string,owner)).spendable
        }
        reply(200,{source:'tap',amount:String(total),asset:'ckb',updatedAt:Date.now()});return
      }
      if(req.method!=='POST'||!['/v1/node-balance/quote','/v1/node-balance/connect','/v1/node-balance/revoke'].includes(url.pathname)){reply(404,{error:'Unknown treasury setup endpoint.'});return}
      if(req.headers['content-type']?.split(';')[0]!=='application/json')throw new Error('Use a JSON approval request.')
      let raw='',size=0
      for await(const chunk of req){size+=Buffer.byteLength(chunk);if(size>40000)throw new Error('Approval request too large.');raw+=chunk.toString()}
      const body=JSON.parse(raw)
      if(url.pathname.endsWith('/revoke')){balances.revoke(req.headers.authorization?.replace(/^Bearer /,'')??'');reply(200,{revoked:true});return}
      if(url.pathname.endsWith('/quote')){
        if(typeof body.owner!=='string'||typeof body.treasury!=='string'||!/^0x[0-9a-f]{64}$/.test(body.treasury))throw new Error('Choose a valid treasury owner.')
        reply(200,await balances.quote(body.owner,body.treasury));return
      }
      if(typeof body.nonce!=='string'||!/^[0-9a-f]{64}$/.test(body.nonce)||typeof body.signature?.signature!=='string'||typeof body.signature?.identity!=='string')throw new Error('A fresh signed node read approval is required.')
      reply(200,await balances.connect(body.nonce,body.signature))
    }catch(error){reply(error instanceof NodeReadAuthorizationError?401:400,{error:error instanceof Error?error.message.slice(0,240):'Treasury setup is unavailable.'})}
  }
}
