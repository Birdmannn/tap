import {useEffect,useLayoutEffect,useRef} from 'react'
import type {Wallet} from './wallet'

// Notify once per ongoing failure. A successful refresh clears its episode,
// so a later recurrence is reported without polling reopening the header.
export function useHeaderErrors(errors:readonly (string|null|undefined)[],notify:Wallet['notify'],scope='') {
  const latest=useRef(notify),seen=useRef({scope,messages:new Set<string>()})
  useLayoutEffect(()=>{latest.current=notify},[notify])
  const signature=JSON.stringify([...new Set(errors.map(message=>message?.trim().toLowerCase()).filter((message):message is string=>Boolean(message)))])
  useEffect(()=>{
    const messages=JSON.parse(signature) as string[]
    const previous=seen.current.scope===scope?seen.current.messages:new Set<string>()
    const fresh=messages.filter(message=>!previous.has(message))
    seen.current={scope,messages:new Set(messages)}
    if(fresh.length)latest.current(fresh.join(' · '),'error')
  },[signature,scope])
}
