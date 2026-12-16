import { ccc } from '@ckb-ccc/core'

export interface FiberPayment { payment_hash: string; status: 'Created' | 'Inflight' | 'InFlight' | 'Success' | 'Succeeded' | 'Failed'; fee: string; failed_error?: string | null }
export interface FiberInvoice { currency: string; amount?: string | null; data: { payment_hash: string; timestamp: string; attrs: Record<string, unknown>[] } }
export interface FiberChannel {channel_id:string;pubkey:string;state:{state_name:string;state_flags?:string};enabled:boolean;local_balance:string;offered_tlc_balance:string;remote_balance?:string;received_tlc_balance?:string;pending_tlcs?:unknown[];tlc_fee_proportional_millionths?:string;funding_udt_type_script?:unknown;is_one_way?:boolean;is_acceptor?:boolean;created_at?:string;channel_outpoint?:string|null;shutdown_transaction_hash?:string|null;failure_detail?:string|null}
export interface FiberRouterHop {target:string;channel_outpoint:string;amount_received:string;incoming_tlc_expiry:string}
export function invoiceAllowsMPP(invoice:FiberInvoice){
  return invoice.data.attrs.some(attr=>Array.isArray(attr.feature)&&attr.feature.some(value=>value==='BASIC_MPP_OPTIONAL'||value==='BASIC_MPP_REQUIRED'))&&invoice.data.attrs.some(attr=>typeof attr.payment_secret==='string'&&/^0x[0-9a-f]{64}$/i.test(attr.payment_secret))
}
export function channelSpendable(channel:FiberChannel){
  if(channel.state.state_name!=='ChannelReady'||!channel.enabled||channel.funding_udt_type_script||(channel.is_one_way&&channel.is_acceptor))return 0n
  const balance=BigInt(channel.local_balance)-BigInt(channel.offered_tlc_balance)
  return balance>0n?balance:0n
}

// Server-side only. FNN RPC credentials must never enter VITE_ configuration.
export class FiberClient {
  private sequence = 0
  private url: string
  private token?: string
  private fetcher: typeof fetch
  constructor(url: string, token?: string, fetcher: typeof fetch = fetch) {
    this.url = url; this.token = token; this.fetcher = fetcher
    const parsed = new URL(url)
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('Invalid Fiber RPC endpoint.')
    if (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) throw new Error('Remote Fiber RPC requires HTTPS.')
    if (parsed.protocol === 'https:' && !token) throw new Error('Remote Fiber RPC requires a server-side authorization token.')
  }
  async call<T>(method: string, params?: object): Promise<T> {
    const id = ++this.sequence
    const response = await this.fetcher(this.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { 'Content-Type': 'application/json', ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params: params ? [params] : [] }) })
    if (!response.ok) throw new Error(`Fiber RPC HTTP ${response.status}.`)
    const body = await response.json() as { id?: number; jsonrpc?: string; result?: T; error?: { code?: number } }
    if (body.id !== id || body.jsonrpc !== '2.0' || body.error || !('result' in body)) throw new Error(`Fiber RPC rejected ${method}${body.error?.code ? ` (${body.error.code})` : ''}.`)
    return body.result as T
  }
  async fundingLock(): Promise<ccc.Script> {
    const info = await this.call<{ default_funding_lock_script?: { code_hash: string; hash_type: 'type' | 'data' | 'data1' | 'data2'; args: string } }>('node_info')
    const lock = info.default_funding_lock_script
    if (!lock) throw new Error('Fiber node did not report its funding lock.')
    return ccc.Script.from({ codeHash: lock.code_hash, hashType: lock.hash_type, args: lock.args })
  }
  async parse(invoice: string): Promise<FiberInvoice> {
    if (!invoice || invoice.length > 16_000) throw new Error('Invalid Fiber invoice.')
    const { invoice: parsed } = await this.call<{ invoice: FiberInvoice }>('parse_invoice', { invoice })
    if (parsed.currency !== 'Fibt' || !/^0x[0-9a-f]{64}$/i.test(parsed.data?.payment_hash) || !/^0x[0-9a-f]+$/i.test(parsed.amount ?? '') || BigInt(parsed.amount!) <= 0n || parsed.data.attrs.some(attr => 'udt_script' in attr)) throw new Error('A fixed-amount, plain-CKB testnet invoice is required.')
    return parsed
  }
  send(invoice: string, hash: string, amount: bigint, maxFee: bigint,maxParts=1,dryRun=false) {
    if(!Number.isInteger(maxParts)||maxParts<1||maxParts>12)throw new Error('Use between one and twelve invoice payment parts.')
    return this.call<FiberPayment>('send_payment', { invoice, payment_hash: hash, amount: ccc.numToHex(amount), max_fee_amount: ccc.numToHex(maxFee), max_parts: ccc.numToHex(maxParts),...(dryRun?{dry_run:true}:{}) })
  }
  get(hash: string) { return this.call<FiberPayment>('get_payment', { payment_hash: hash }) }
  async outboundCKB() {
    const {channels}=await this.call<{channels:FiberChannel[]}>('list_channels',{})
    return channels.reduce((sum,channel)=>sum+channelSpendable(channel),0n)
  }
  keysend(publicKey: string, reference: string, amount: bigint, maxFee: bigint) {
    // FNN 0.10.1 generates its own keysend hash and rejects a supplied hash.
    // This reference allows recovery through list_payments after a lost reply.
    return this.call<FiberPayment>('send_payment', { target_pubkey: publicKey, amount: ccc.numToHex(amount), max_fee_amount: ccc.numToHex(maxFee), max_parts: '0x1', keysend: true, custom_records: { '0x7461': ccc.hexFrom(new TextEncoder().encode(reference)) } })
  }
  async findKeysend(reference: string): Promise<FiberPayment | undefined> {
    const encoded = ccc.hexFrom(new TextEncoder().encode(reference))
    let after: string | undefined
    for (let page = 0; page < 20; page++) {
      const result = await this.call<{ payments: (FiberPayment & { custom_records?: Record<string, string> })[]; last_cursor?: string }>('list_payments', { limit: '0x32', ...(after ? { after } : {}) })
      const matches = result.payments.filter(p => p.custom_records?.['0x7461'] === encoded)
      if (matches.length > 1) throw new Error('Conflicting automatic salary payments; reconcile manually.')
      if (matches.length === 1) return matches[0]
      if (!result.last_cursor || !result.payments.length) return
      if (result.last_cursor === after) throw new Error('Fiber payment cursor did not advance.')
      after = result.last_cursor
    }
    throw new Error('Fiber payment recovery scan limit reached; reconcile manually.')
  }
  invoice(hash: string) { return this.call<{ invoice_address: string; invoice: FiberInvoice; status: string }>('get_invoice', { payment_hash: hash }) }
  receive(amount: bigint, description: string, preimage?: string,allowMpp=false) {
    if (amount <= 0n || amount > (1n << 64n) - 1n || description.length > 200) throw new Error('Invalid invoice request.')
    return this.call<{ invoice_address: string; invoice: FiberInvoice }>('new_invoice', { amount: ccc.numToHex(amount), currency: 'Fibt', description, expiry: '0xe10', ...(preimage ? { payment_preimage: preimage } : {}),...(allowMpp?{allow_mpp:true}:{}) })
  }
}
