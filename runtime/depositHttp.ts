import type { IncomingMessage, ServerResponse } from 'node:http'
import { nodePublicKey } from '../src/treasuryRecipient.ts'
import type { FiberClient } from './fiber.ts'
import type { TreasuryDeposits } from './treasuryDeposits.ts'

export function depositHandler(fiber: FiberClient, deposits: TreasuryDeposits | undefined, origin: string) {
  if (new URL(origin).origin !== origin) throw new Error('Set the exact Tap browser origin.')
  const rates = new Map<string, { since: number; count: number }>()
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control','no-store'); res.setHeader('X-Content-Type-Options','nosniff')
    const reply = (status: number, value: unknown) => { res.writeHead(status, {'Content-Type':'application/json'}); res.end(JSON.stringify(value)) }
    if (req.headers.origin !== origin) { reply(403,{error:'This request must come from the configured Tap app.'}); return }
    res.setHeader('Access-Control-Allow-Origin',origin); res.setHeader('Vary','Origin')
    res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS'); res.setHeader('Access-Control-Allow-Headers','Content-Type')
    if (req.method === 'OPTIONS') { res.writeHead(204);res.end();return }
    try {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname
      if (req.method === 'GET' && path === '/v1/fiber') {
        const info = await fiber.call<{pubkey:string}>('node_info')
        reply(200,{network:'testnet',nodePublicKey:nodePublicKey(info.pubkey),assets:[{id:'ckb',symbol:'CKB'}],depositsEnabled:Boolean(deposits)});return
      }
      const status = path.match(/^\/v1\/deposit-invoices\/([a-zA-Z0-9_-]{16,80})$/)
      if (req.method === 'GET' && status) {
        if (!deposits) { reply(503,{error:'Treasury invoice generation is not enabled yet.'});return }
        const row=deposits.ledger.db.prepare('SELECT id,invoice,amount,status FROM treasury_deposits WHERE id=?').get(status[1])
        if (!row?.invoice) {reply(404,{error:'This deposit invoice is not available yet. Retry the same request.'});return}
        reply(200,{id:row.id,invoice:row.invoice,amount:row.amount,asset:'ckb',status:row.status});return
      }
      const create = path.match(/^\/v1\/treasuries\/(0x[0-9a-f]{64})\/deposit-invoices$/)
      const cancel = path.match(/^\/v1\/deposit-invoices\/([a-zA-Z0-9_-]{16,80})\/cancel$/)
      if (req.method !== 'POST' || (!create && !cancel)) {reply(404,{error:'Unknown receive endpoint.'});return}
      if (!deposits) {reply(503,{error:'Treasury invoice generation is not enabled yet.'});return}
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') {reply(415,{error:'Use a JSON deposit request.'});return}
      // Issuing/cancelling requests never sends money or credits balances.
      // Cancellation uses the creator's private, random request handle, not
      // the invoice/payment hash shared with payers. Apply the same limits.
      const ip=req.socket.remoteAddress ?? 'local', now=Date.now()
      for (const [key,value] of rates) if (now-value.since>60_000) rates.delete(key)
      const rate=rates.get(ip) ?? {since:now,count:0};rate.count++;rates.set(ip,rate)
      if (rates.size>1000 || rate.count>20) {reply(429,{error:'Please wait before requesting another invoice.'});return}
      let size=0, raw=''
      for await (const chunk of req) { size+=Buffer.byteLength(chunk);if(size>2048){reply(413,{error:'Deposit request is too large.'});return}raw+=chunk.toString() }
      const body=JSON.parse(raw) as {requestId:string;amount:string;asset:string}
      if (cancel) { reply(200, await deposits.cancel(cancel[1])); return }
      if (body.asset !== 'ckb' || typeof body.amount !== 'string' || typeof body.requestId !== 'string' || !/^[1-9]\d{0,19}$/.test(body.amount) || !/^[a-zA-Z0-9_-]{16,80}$/.test(body.requestId)) {reply(400,{error:'Choose CKB and a valid deposit amount.'});return}
      const active=deposits.ledger.db.prepare("SELECT id FROM treasury_deposits WHERE treasury=? AND status NOT IN ('funded','cancelled') AND id<>? LIMIT 1").get(create![1],body.requestId)
      if(active){reply(409,{error:'This treasury already has a deposit invoice pending. Finish that deposit first.'});return}
      const result=await deposits.create(body.requestId,create![1],BigInt(body.amount))
      reply(200,{...result,amount:body.amount,asset:'ckb'})
    } catch(error) {reply(400,{error:error instanceof Error ? error.message.slice(0,220) : 'The invoice request failed. Retry the same request.'})}
  }
}
