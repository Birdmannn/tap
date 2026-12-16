import {ccc} from '@ckb-ccc/core'

export function migrationPolicy(env:Record<string,string|undefined>=process.env){
  const money=(key:string,fallback:string)=>{const raw=env[key]??fallback;if(!/^\d+(?:\.\d{1,8})?$/.test(raw))throw new Error(`Invalid ${key}.`);const n=ccc.fixedPointFrom(raw);if(n>(1n<<64n)-1n)throw new Error(`Invalid ${key}.`);return n}
  const flag=env.TAP_CHANNEL_MIGRATION_ENABLED??'true'
  if(!['true','false'].includes(flag))throw new Error('Invalid TAP_CHANNEL_MIGRATION_ENABLED.')
  const p={enabled:flag==='true',maximumFunding:money('TAP_MIGRATION_MAX_CHANNEL_CKB','100000'),chunk:money('TAP_MIGRATION_CHUNK_CKB','1000'),fee:money('TAP_MIGRATION_MAX_FEE_CKB','10'),dailyFee:money('TAP_MIGRATION_DAILY_FEE_CKB','50')}
  if(p.maximumFunding<ccc.fixedPointFrom('1000')||p.chunk<=0n||p.chunk>p.maximumFunding||p.fee>ccc.fixedPointFrom('1000')||p.dailyFee<p.fee)throw new Error('Channel migration limits are inconsistent.')
  return p
}
export type MigrationPolicy=ReturnType<typeof migrationPolicy>
