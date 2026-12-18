import {Biscuit,PublicKey,SignatureAlgorithm,authorizer} from '@biscuit-auth/biscuit-wasm'

export const rules=Object.freeze({
  node_info:['read','node'],
  list_channels:['read','channels'],
  new_invoice:['write','invoices'],
  parse_invoice:['read','invoices'],
  get_invoice:['read','invoices'],
  cancel_invoice:['write','invoices'],
  settle_invoice:['write','invoices'],
  send_payment:['write','payments'],
  send_payment_with_router:['write','payments'],
  build_router:['read','payments'],
  get_payment:['read','payments'],
  list_payments:['read','payments'],
})

export class AccessError extends Error {
  constructor(status,message){super(message);this.status=status}
}

export function parseRequest(raw){
  let body
  try{body=JSON.parse(raw)}catch{throw new AccessError(400,'Use a JSON-RPC request object.')}
  if(!body||Array.isArray(body)||body.jsonrpc!=='2.0'||typeof body.method!=='string'||!Object.hasOwn(body,'id')||!(body.id===null||(typeof body.id==='string'&&body.id.length<=128)||Number.isSafeInteger(body.id))||(body.params!==undefined&&!Array.isArray(body.params)))throw new AccessError(400,'Use one JSON-RPC 2.0 request with an id and positional params. Batch requests are not supported.')
  return body
}

export function authenticate(header,config){
  if(typeof header!=='string'||header.length>8192||!/^Bearer [A-Za-z0-9_+/=-]+$/.test(header))throw new AccessError(401,'A bearer credential is required.')
  let publicKey,token
  try{
    if(!/^ed25519\/[0-9a-f]{64}$/.test(config.publicKey))throw new Error('Invalid issuer public key.')
    publicKey=PublicKey.fromString(config.publicKey.slice(8),SignatureAlgorithm.Ed25519)
    token=Biscuit.fromBase64(header.slice(7),publicKey)
  }catch{throw new AccessError(401,'Invalid bearer credential.')}
  finally{publicKey?.free()}
  const root=token.getRevocationIdentifiers()[0]
  if(token.countBlocks()>4){token.free();throw new AccessError(403,'Too many credential attenuation blocks.')}
  if(!Array.isArray(config.enabledCredentials)||!config.enabledCredentials.includes(root)){
    token.free();throw new AccessError(403,'This credential has been revoked.')
  }
  return token
}

export function authorize(token,method,nodePublicKey,now=new Date()){
  if(!Object.hasOwn(rules,method))throw new AccessError(403,'This RPC method is not available through the shared connection.')
  const [permission,resource]=rules[method]
  let builder,auth
  try{
    builder=authorizer`time(${now}); node(${nodePublicKey}); method(${method});`
    // Resource and permission come only from the fixed method table above.
    builder.addCode(`allow if ${permission}("${resource}");`)
    const ready=builder
    builder=undefined // buildAuthenticated consumes the WASM builder.
    auth=ready.buildAuthenticated(token)
    // Leave room for cold WASM compilation and shared VPS CPU scheduling.
    // Fact/iteration limits still bound the amount of authorization work.
    auth.authorizeWithLimits({max_facts:256,max_iterations:20,max_time_micro:100000})
  }catch{throw new AccessError(403,'This credential has expired or does not permit this operation.')}
  finally{auth?.free();builder?.free()}
}
