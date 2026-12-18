import {useEffect,useState} from 'react'
import type {Wallet} from './wallet'
import type {TreasuryReview} from './treasury'
import {readReviewWalletFunding} from './reviewWalletFunding'
import type {ReviewWalletFunding} from './reviewWalletFunding'
import {useHeaderErrors} from './useHeaderErrors'

export function useReviewWalletFunding(wallet:Wallet,review:TreasuryReview){
  const {signer,address}=wallet
  const [state,setState]=useState<{signer:typeof signer;address:typeof address;review:TreasuryReview;funding?:ReviewWalletFunding;checking:boolean;error:string}>()
  const [expiredFunding,setExpiredFunding]=useState<ReviewWalletFunding>()
  useEffect(()=>{
    let disposed=false,running=false
    const read=async()=>{
      if(running||disposed)return
      running=true
      setState(prior=>{
        const current=prior&&prior.signer===signer&&prior.address===address&&prior.review===review?prior:undefined
        // Refresh quietly once a result exists. A routine poll or focus event
        // must not repeatedly interrupt the user's approval click.
        return {signer,address,review,funding:current?.funding,checking:!current?.funding,error:current?.error??''}
      })
      try{
        if(!signer||address!==review.owner)throw new Error('The connected wallet changed. Return to the form and review again.')
        const funding=await readReviewWalletFunding(signer,review)
        if(!disposed)setState({signer,address,review,funding,checking:false,error:''})
      }catch(cause){if(!disposed)setState({signer,address,review,checking:false,error:cause instanceof Error?cause.message:'Wallet balance is unavailable. Tap will retry.'})}
      finally{running=false}
    }
    const refresh=()=>{if(document.visibilityState==='visible')void read()}
    void read()
    const timer=window.setInterval(refresh,10_000)
    window.addEventListener('focus',refresh)
    document.addEventListener('visibilitychange',refresh)
    return()=>{disposed=true;window.clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh)}
  },[signer,address,review])
  const current=state?.signer===signer&&state?.address===address&&state?.review===review?state:undefined
  const funding=current?.funding
  useEffect(()=>{
    if(!funding)return
    // A hung background RPC must not keep an old approval check valid forever.
    const timer=window.setTimeout(()=>setExpiredFunding(funding),30_000)
    return()=>window.clearTimeout(timer)
  },[funding])
  const expired=Boolean(funding&&funding===expiredFunding)
  useHeaderErrors([current?.error],wallet.notify,`${address}:${review.hash}`)
  return {funding,checking:expired||(current?.checking??true),error:current?.error??'',canApprove:Boolean(funding?.sufficient&&funding.inputsLive&&!expired&&!current?.checking&&!current?.error)}
}
