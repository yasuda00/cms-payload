import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getPayload } from 'payload'
import config from '@/payload.config'
import { guestTracking, validTrackingToken } from '@/shop/guestTracking'
import { formatPrice } from '@/shop/cart'
import { DeliveryTimeline } from './deliveryTimeline'

export const dynamic = 'force-dynamic'
export const metadata = {
  title: 'Track order | Shop', robots: { index: false, follow: false }, referrer: 'no-referrer',
}

export default async function TrackOrder({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!validTrackingToken(token)) notFound()
  const order = await guestTracking(await getPayload({ config }), token)
  if (!order) notFound()
  return <section className="catalog">
    <h1>Order #{order.id}</h1>
    <p>Payment confirmed{order.mode === 'test' ? ' (test mode)' : ''} · {formatPrice(order.amount, order.currency)}</p>
    <p>Delivery paid: {formatPrice(order.deliveryPaid, order.currency)}</p>
    <p>Save this private link to check your order. Anyone with the link can see this page.</p>
    <DeliveryTimeline key={token} token={token} initial={order.delivery} />
    <Link href="/">Back to shop</Link>
  </section>
}
