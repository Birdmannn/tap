import {ccc} from '@ckb-ccc/core'

export function capitalPolicy(env:Record<string,string|undefined>=process.env){
  const money=(key:string,fallback:string)=>{const raw=env[key]??fallback;if(!/^\d+(?:\.\d{1,8})?$/.test(raw))throw new Error(`Invalid ${key}.`);const n=ccc.fixedPointFrom(raw);if(n>(1n<<64n)-1n)throw new Error(`Invalid ${key}.`);return n}
  const flag=env.TAP_CAPITAL_ENABLED??'true',cooldownText=env.TAP_CAPITAL_COOLDOWN_SECONDS??'60',cooldown=Number(cooldownText)
  if(!['true','false'].includes(flag)||!/^\d+$/.test(cooldownText)||!Number.isInteger(cooldown)||cooldown<1||cooldown>3600)throw new Error('Invalid operator capital policy.')
  const p={enabled:flag==='true',payoutLow:money('TAP_CAPITAL_PAYOUT_LOW_CKB','15000'),payoutTarget:money('TAP_CAPITAL_PAYOUT_TARGET_CKB','25000'),payoutHigh:money('TAP_CAPITAL_PAYOUT_HIGH_CKB','40000'),fundingLow:money('TAP_CAPITAL_FUNDING_LOW_CKB','20000'),fundingTarget:money('TAP_CAPITAL_FUNDING_TARGET_CKB','30000'),maximum:money('TAP_CAPITAL_MAX_TRANSFER_CKB','10000'),daily:money('TAP_CAPITAL_DAILY_LIMIT_CKB','50000'),fee:money('TAP_CAPITAL_MAX_FEE_CKB','0.1'),cooldown}
  if(p.payoutLow<ccc.fixedPointFrom('200')||p.payoutTarget<=p.payoutLow||p.payoutHigh<=p.payoutTarget||p.fundingLow<ccc.fixedPointFrom('200')||p.fundingTarget<=p.fundingLow||p.maximum<ccc.fixedPointFrom('200')||p.daily<p.maximum||p.fee<=0n||p.fee>ccc.fixedPointFrom('1'))throw new Error('Operator capital thresholds are inconsistent.')
  return p
}
export type CapitalPolicy=ReturnType<typeof capitalPolicy>

export function configuredCapitalPolicy(env:Record<string,string|undefined>=process.env){
  if(env.TAP_CAPITAL_FUNDING_KEY_FILE&&env.TAP_WITHDRAWAL_KEY_FILE){const p=capitalPolicy(env);if(p.enabled)return p}
}
