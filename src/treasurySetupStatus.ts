export function treasurySetupError(state?:{status:string;message:string;ready:boolean}) {
  if(!state||state.ready)return ''
  return ['failed','unknown','channel-unavailable'].includes(state.status)||/unavailable|not reachable|failed|error|timeout|timed out|mismatch|rejected/i.test(state.message)?state.message:''
}
