import Link from 'next/link'
import { getPayload } from 'payload'

import config from '@/payload.config'
import { checkoutConfig } from '@/shop/stripe'
import { chipConfig, isChipId } from '@/shop/chip'
import { Cart } from './controls'

export default async function CartPage({ searchParams }: { searchParams: Promise<{ session?: string; chip?: string; chipRetry?: string }> }) {
  const { session, chip, chipRetry } = await searchParams
  const mode = checkoutConfig()?.mode
  const chipEnabled = Boolean(chipConfig())
  const chipReturned = chipEnabled && isChipId(chip)
  let paidSession: string | undefined
  const stripeReturned = mode && typeof session === 'string' && /^cs_(test|live)_[a-zA-Z0-9]{1,200}$/.test(session)
  if (chipReturned) {
    const payload = await getPayload({ config })
    const { totalDocs } = await payload.count({ collection: 'orders', where: {
      provider: { equals: 'chip' }, mode: { equals: 'test' }, chipReference: { equals: `shop-${chip}` }, status: { equals: 'paid' },
    } })
    if (totalDocs === 1) paidSession = chip
  } else if (stripeReturned) {
    const payload = await getPayload({ config })
    const { totalDocs } = await payload.count({ collection: 'orders', where: {
      provider: { equals: 'stripe' }, stripeSession: { equals: session }, mode: { equals: mode }, status: { equals: 'paid' },
    } })
    if (totalDocs === 1) paidSession = session
  }
  const returned = chipReturned || stripeReturned
  return <div className="catalog">
    <Link href="/">Back to shop</Link>
    <h1>Cart</h1>
    {paidSession ? <p>Payment confirmed{chipReturned || mode === 'test' ? ' (test mode)' : ''}.</p> : returned &&
      <p>Payment is not confirmed yet. Refresh this page to check again before retrying checkout.</p>}
    {chipEnabled && chipRetry === '1' && !returned && <p>CHIP payment did not complete. Your cart is unchanged.</p>}
    <Cart mode={mode} chipEnabled={chipEnabled} paidSession={paidSession} awaitingPayment={Boolean(returned && !paidSession)} />
  </div>
}
