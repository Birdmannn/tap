// Retry read-only startup checks after transport failures. Invalid identities,
// deployment configuration and other validation failures must still stop startup.
export async function networkCheck<T>(check:()=>Promise<T>,pause:()=>Promise<void>=()=>new Promise(resolve=>setTimeout(resolve,5000)),report:(message:string)=>void=console.error):Promise<T>{
  for(;;)try{return await check()}catch(error){
    const message=error instanceof Error?error.message:''
    if(!/fetch failed|failed to fetch|timeout|timed out|ECONN|ENET|EHOST|EAI_AGAIN|network (?:error|request|connection)|RPC unavailable|socket|HTTP (?:502|503|504)/i.test(message))throw error
    report('tap connection is unavailable. retrying the startup check in five seconds.')
    await pause()
  }
}
