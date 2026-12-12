import { ccc } from '@ckb-ccc/core'
import { JoyIdA } from '@ckb-ccc/joy-id/advanced'
import { buildJoyIDURL, DappRequestType, openPopup } from '@joyid/common'
import { assertReviewedTransaction } from './treasury'
import type { TreasuryReview } from './treasury'

// Called directly by the approval click, with all input/fee RPC work completed.
// CCC's normal signOnlyTransaction payload is preserved, including sub-key data.
export function requestTreasurySignature(review: TreasuryReview, joyidAppURL: string, signal?: AbortSignal): Promise<ccc.Transaction> {
  const config = {
    name: 'Tap — Treasury Allowance Protocol',
    logo: new URL('/brand/tap-black.png', window.location.origin).href,
    joyidAppURL,
    redirectURL: window.location.href,
    tx: JSON.parse(review.transaction.stringify()),
    signerAddress: review.signerAddress,
    witnessIndexes: review.witnessIndexes,
  }
  const popup = openPopup('')
  if (!popup) return Promise.reject(new Error('Allow JoyID popups and try again.'))
  const abort = () => popup.close()
  signal?.addEventListener('abort', abort, { once: true })
  return JoyIdA.createPopup(buildJoyIDURL(config, 'popup', '/sign-ckb-raw-tx'), {
    joyidAppURL, popup, type: DappRequestType.SignCkbRawTx, timeoutInSeconds: 180,
  }).then(response => {
    const signed = ccc.Transaction.from(response.tx)
    assertReviewedTransaction(review, signed)
    return signed
  }).finally(() => signal?.removeEventListener('abort', abort))
}
