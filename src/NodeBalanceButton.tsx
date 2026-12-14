import { Link2, LoaderCircle } from 'lucide-react'

export default function NodeBalanceButton({ connecting, onClick }: { connecting: boolean; onClick: () => void }) {
  const label = connecting ? 'connecting node balance…' : 'connect node balance'
  return <button type="button" className="header-mark header-icon form-action-icon node-balance-connect" aria-label={label} title={label} aria-busy={connecting} disabled={connecting} onClick={onClick}>
    {connecting ? <LoaderCircle className="wallet-spinner" strokeWidth={2.5} aria-hidden="true" /> : <Link2 strokeWidth={2.5} aria-hidden="true" />}
  </button>
}
