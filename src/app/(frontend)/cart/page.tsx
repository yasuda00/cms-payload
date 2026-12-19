import Link from 'next/link'
import { getPayload } from 'payload'

import config from '@/payload.config'
import { checkoutConfig } from '@/shop/stripe'
import { Cart } from './controls'

export default async function CartPage({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
  const { session } = await searchParams
  const mode = checkoutConfig()?.mode
  let paidSession: string | undefined
  const returned = mode && typeof session === 'string' && /^cs_(test|live)_[a-zA-Z0-9]{1,200}$/.test(session)
  if (returned) {
    const payload = await getPayload({ config })
    const { totalDocs } = await payload.count({ collection: 'orders', where: {
      stripeSession: { equals: session }, mode: { equals: mode }, status: { equals: 'paid' },
    } })
    if (totalDocs === 1) paidSession = session
  }
  return <div className="catalog">
    <Link href="/">Back to shop</Link>
    <h1>Cart</h1>
    {paidSession ? <p>Payment confirmed{mode === 'test' ? ' (test mode)' : ''}.</p> : returned &&
      <p>Payment is not confirmed yet. Refresh this page to check again before retrying checkout.</p>}
    <Cart mode={mode} paidSession={paidSession} awaitingPayment={Boolean(returned && !paidSession)} />
  </div>
}
