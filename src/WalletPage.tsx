import type { TreasuryManager } from './treasuryManager'
import WalletTreasury, { SpendableBalance } from './WalletTreasury'

export default function WalletPage({ treasury, setupOpen = false, configId, onConfig, onReceive, receiveOpen = false }: { treasury: TreasuryManager; setupOpen?: boolean; configId: string | null; onConfig: (id: string) => void; onReceive?: (id: string) => void; receiveOpen?: boolean }) {
  const addresses = treasury.storageMode === 'browser'
    ? treasury.accounts.map(account => ({ id: account.id, plan: account.plan, address: account.previewAddress, preview: true }))
    : treasury.accounts.map(account => ({ id: account.id, plan: account.plan, address: account.address, preview: false, ...(account.reserve ? { funding: { remaining: account.reserve.flow.balance, totalDeposited: account.reserve.flow.balance + account.reserve.flow.credit + account.reserve.flow.released } } : {}) }))

  return <div className="wallet-body wallet-address-body" aria-busy={treasury.loading} inert={setupOpen} aria-hidden={setupOpen}>
    <SpendableBalance />
    <ul className="wallet-address-list" aria-label="Treasury addresses">
      {addresses.map(account => <WalletTreasury key={account.id} treasury={account} configOpen={!receiveOpen && configId === account.id} onConfig={onConfig} onReceive={onReceive} receiveOpen={receiveOpen && configId === account.id} />)}
    </ul>
  </div>
}
