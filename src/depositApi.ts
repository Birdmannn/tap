export interface FiberReceiveInfo { network: 'testnet'; nodePublicKey: string; assets: { id: 'ckb'; symbol: 'CKB' }[]; depositsEnabled: boolean }
export interface DepositInvoice { id: string; invoice: string; amount: string; asset: 'ckb'; status: string }

function endpoint() {
  const value = import.meta.env.VITE_TAP_API_URL?.trim()
  if (!value) throw new Error('Fiber receiving is not connected yet.')
  const url = new URL(value)
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) throw new Error('The Fiber receive service is not configured correctly.')
  return value.replace(/\/$/, '')
}
async function request<T>(path: string, signal?: AbortSignal, body?: unknown): Promise<T> {
  const timeout=AbortSignal.timeout(body ? 30_000 : 15_000)
  const response = await fetch(`${endpoint()}${path}`, { method: body ? 'POST' : 'GET', redirect: 'error', credentials: 'omit', signal:signal ? AbortSignal.any([signal,timeout]) : timeout, headers: body ? { 'Content-Type':'application/json' } : {}, ...(body ? { body:JSON.stringify(body) } : {}) })
  const result = await response.json()
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'The Fiber receive service is unavailable.')
  return result as T
}
export function receiveInfo(signal?: AbortSignal) { return request<FiberReceiveInfo>('/v1/fiber', signal) }
export function createDepositInvoice(treasury: string, id: string, amount: string, signal?: AbortSignal) { return request<DepositInvoice>(`/v1/treasuries/${treasury}/deposit-invoices`, signal, { requestId:id, amount, asset:'ckb' }) }
export function depositInvoiceStatus(id: string, signal?: AbortSignal) { return request<DepositInvoice>(`/v1/deposit-invoices/${id}`,signal) }
