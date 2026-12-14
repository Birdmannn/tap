// Read-only capabilities stay in memory, scoped to the JoyID owner and node.
// Route switches preserve them; reload/disconnect requires a fresh approval.
export interface NodeReadSession {token:string;expiresAt:number;publicKey:string}
const sessions=new Map<string,NodeReadSession>()
export function nodeReadSession(owner:string,node:string){
  const key=`${owner}:${node}`,session=sessions.get(key)
  if(session&&session.expiresAt>Date.now())return session
  sessions.delete(key)
}
export function rememberNodeRead(owner:string,session:NodeReadSession){sessions.set(`${owner}:${session.publicKey}`,session)}
export function forgetNodeReads(owner?:string|null){
  for(const key of sessions.keys())if(!owner||key.startsWith(`${owner}:`))sessions.delete(key)
}
