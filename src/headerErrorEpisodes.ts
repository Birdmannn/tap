const RECOVERY_MS=30_000
const automaticallyRetried=(message:string)=>/retry automatically|while tap reconnects/.test(message)

// One warning per unstable connection. A single fast poll between timeouts
// does not mean the connection has recovered; wait for a healthy interval.
export class HeaderErrorEpisodes {
  private scope:string|undefined
  private readonly episodes=new Map<string,{recoveredAt?:number}>()
  next(scope:string,messages:readonly string[],now=Date.now()){
    if(this.scope!==scope){this.scope=scope;this.episodes.clear()}
    const active=new Set(messages)
    for(const [message,episode] of this.episodes){
      if(!automaticallyRetried(message)){
        if(!active.has(message))this.episodes.delete(message)
        continue
      }
      if(episode.recoveredAt!==undefined&&now-episode.recoveredAt>=RECOVERY_MS)this.episodes.delete(message)
      else if(!active.has(message))episode.recoveredAt??=now
      else episode.recoveredAt=undefined
    }
    const fresh=messages.filter(message=>!this.episodes.has(message))
    for(const message of fresh)this.episodes.set(message,{})
    return fresh
  }
}
