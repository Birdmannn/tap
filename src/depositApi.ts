export interface FiberReceiveInfo { network: 'testnet'; nodePublicKey: string; assets: { id: 'ckb'; symbol: 'CKB' }[]; depositsEnabled: boolean }
export interface DepositInvoice { id: string; invoice: string; amount: string; asset: 'ckb'; status: string }
export class TapApiError extends Error {
  readonly status:number
  constructor(message:string,status:number){super(message);this.status=status}
}

function endpoint() {
  const value = import.meta.env.VITE_TAP_API_URL?.trim()
  if (!value) throw new Error('The Tap wallet service is not connected yet.')
  const url = new URL(value)
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) throw new Error('The Tap wallet service is not configured correctly.')
  return value.replace(/\/$/, '')
}
async function request<T>(path: string, signal?: AbortSignal, body?: unknown, token?:string): Promise<T> {
  const timeout=AbortSignal.timeout(body ? 30_000 : 15_000)
  const timeoutMessage=body?'the request timed out. check the saved request before trying again.':'the wallet service took too long to respond. tap will retry automatically.'
  try{
    const response = await fetch(`${endpoint()}${path}`, { method: body ? 'POST' : 'GET', redirect: 'error', credentials: 'omit', signal:signal ? AbortSignal.any([signal,timeout]) : timeout, headers: {...(body ? { 'Content-Type':'application/json' } : {}),...(token?{Authorization:`Bearer ${token}`}:{})}, ...(body ? { body:JSON.stringify(body) } : {}) })
    const result = await response.json()
    if (!response.ok){
      const message=typeof result.error==='string'?result.error:'The Tap wallet service is unavailable.'
      throw new TapApiError(/timeout|timed out/i.test(message)?timeoutMessage:message,response.status)
    }
    return result as T
  }catch(error){
    if(!signal?.aborted&&timeout.aborted)throw new Error(timeoutMessage)
    throw error
  }
}
export function receiveInfo(signal?: AbortSignal) { return request<FiberReceiveInfo>('/v1/fiber', signal) }
export function createDepositInvoice(treasury: string, id: string, amount: string, signal?: AbortSignal) { return request<DepositInvoice>(`/v1/treasuries/${treasury}/deposit-invoices`, signal, { requestId:id, amount, asset:'ckb' }) }
export function depositInvoiceStatus(id: string, signal?: AbortSignal) { return request<DepositInvoice>(`/v1/deposit-invoices/${id}`,signal) }
export function cancelDepositInvoice(id: string, signal?: AbortSignal) { return request<DepositInvoice>(`/v1/deposit-invoices/${id}/cancel`,signal,{}) }
export interface SalaryBalance { earned:string; spendable:string; reimbursed:string; operatorExposure:string }
export interface SalaryQuote { nonce:string;expiresAt:number;message:string }
export interface SalaryPayment {hash:string;status:string;amount:string;fee:string|null}
export function salaryBalance(treasury:string,owner:string,signal?:AbortSignal){return request<SalaryBalance>(`/v1/treasuries/${treasury}/balance?owner=${encodeURIComponent(owner)}`,signal)}
export function quoteSalary(owner:string,treasury:string,invoice:string,maxFee:string,signal?:AbortSignal){return request<SalaryQuote>('/v1/payments/quote',signal,{owner,treasury,invoice,maxFee})}
export function paySalary(nonce:string,signature:unknown,signal?:AbortSignal){return request<SalaryPayment>('/v1/payments/pay',signal,{nonce,signature})}

export interface TreasurySetupStatus {treasury:string;owner:string;recipient:{mode:'tap'}|{mode:'node';publicKey:string};status:string;ready:boolean;message:string;channelId?:string;channelReady?:boolean;balanceReady?:boolean}
export interface WalletBalance {source:string;amount:string;asset:'ckb';updatedAt:number;sessionExpiresAt?:number}
export function ensureTreasurySetup(treasury:string,signal?:AbortSignal){return request<TreasurySetupStatus>(`/v1/treasuries/${treasury}/setup`,signal,{})}
export function treasurySetupStatus(treasury:string,signal?:AbortSignal){return request<TreasurySetupStatus>(`/v1/treasuries/${treasury}/setup`,signal)}
export function walletBalance(owner:string,source:string,token?:string,signal?:AbortSignal){return request<WalletBalance>(`/v1/wallet/balance?owner=${encodeURIComponent(owner)}&source=${encodeURIComponent(source)}`,signal,undefined,token)}
export function quoteNodeRead(owner:string,treasury:string,signal?:AbortSignal){return request<SalaryQuote>('/v1/node-balance/quote',signal,{owner,treasury})}
export function connectNodeRead(nonce:string,signature:unknown,signal?:AbortSignal){return request<{token:string;expiresAt:number;publicKey:string}>('/v1/node-balance/connect',signal,{nonce,signature})}
export function revokeNodeRead(token:string){return request<{revoked:boolean}>('/v1/node-balance/revoke',AbortSignal.timeout(3000),{},token)}

export function walletSetups(owner:string,signal?:AbortSignal){return request<{setups:TreasurySetupStatus[]}>(`/v1/wallet/setups?owner=${encodeURIComponent(owner)}`,signal)}
export function walletTreasuries(owner:string,signal?:AbortSignal){return request<{activities:import('./treasuryActivity').TreasuryActivity[];warning?:string}>(`/v1/wallet/treasuries?owner=${encodeURIComponent(owner)}`,signal)}
export function treasuryHistory(treasury:string,owner:string,cursor?:string,signal?:AbortSignal){return request<import('./treasuryHistory').TreasuryDepositHistory>(`/v1/treasuries/${treasury}/history?owner=${encodeURIComponent(owner)}${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`,signal)}
export function walletReceiveInfo(owner:string,source:string,token?:string,signal?:AbortSignal){return request<import('./walletTransfer').WalletReceiveInfo>(`/v1/wallet/receive?owner=${encodeURIComponent(owner)}&source=${encodeURIComponent(source)}`,signal,undefined,token)}
export function walletReceiveInvoice(owner:string,source:string,id:string,amount:string,token?:string){return request<import('./walletTransfer').WalletReceiveInvoice>('/v1/wallet/receive',undefined,{owner,source,id,amount},token)}
export function walletInvoiceStatus(id:string,signal?:AbortSignal){return request<import('./walletTransfer').WalletReceiveInvoice>(`/v1/wallet/invoices/${id}`,signal)}
export function resetWalletInvoice(id:string){return request<import('./walletTransfer').WalletReceiveInvoice>(`/v1/wallet/invoices/${id}/cancel`,undefined,{})}
export function quoteWalletPayment(input:import('./walletTransfer').WalletPaymentInput){return request<SalaryQuote>('/v1/wallet/transfers/quote',undefined,input)}
export function payWalletPayment(nonce:string,signature:unknown){return request<import('./walletTransfer').WalletTransfer>('/v1/wallet/transfers/pay',undefined,{nonce,signature})}
export function cancelWalletQuote(nonce:string){return request<{cancelled:boolean}>('/v1/wallet/transfers/cancel-quote',undefined,{nonce})}
