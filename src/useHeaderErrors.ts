import {useEffect,useLayoutEffect,useRef} from 'react'
import type {Wallet} from './wallet'
import {HeaderErrorEpisodes} from './headerErrorEpisodes'

// Automatically retried failures need sustained recovery before reannouncing.
// Actionable errors retain their immediate, per-failure notifications.
export function useHeaderErrors(errors:readonly (string|null|undefined)[],notify:Wallet['notify'],scope='') {
  const latest=useRef(notify),seen=useRef(new HeaderErrorEpisodes())
  useLayoutEffect(()=>{latest.current=notify},[notify])
  const signature=JSON.stringify([...new Set(errors.map(message=>message?.trim().toLowerCase()).filter((message):message is string=>Boolean(message)))])
  useEffect(()=>{
    const messages=JSON.parse(signature) as string[]
    const fresh=seen.current.next(scope,messages)
    if(fresh.length)latest.current(fresh.join(' · '),'error')
  },[signature,scope])
}
