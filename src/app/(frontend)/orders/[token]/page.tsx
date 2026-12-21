import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getPayload } from 'payload'
import config from '@/payload.config'
import { shopperShipping } from '@/staff/shippingState'
import { formatPrice } from '@/shop/cart'

export const dynamic = 'force-dynamic'
export const metadata = {
  title: 'Track order | Shop', robots: { index: false, follow: false }, referrer: 'no-referrer',
}

export default async function TrackOrder({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(token)) notFound()
  const payload = await getPayload({ config })
  const { rows: [order] } = await payload.db.pool.query<{
    id: number; amount: string; currency: string; mode: 'test' | 'live'; easy_parcel: unknown
    shipping_plan: { parcels: unknown[]; shippingAmount: number }
  }>(`SELECT id, amount, currency, mode, easy_parcel, shipping_plan FROM orders
    WHERE tracking_token = $1::uuid AND status = 'paid'`, [token]).catch((error: unknown) => {
      // Main can deploy before the optional demo migration is applied.
      if (error && typeof error === 'object' && 'code' in error && error.code === '42703') notFound()
      throw error
    })
  if (!order?.shipping_plan) notFound()
  const booked = shopperShipping(order.easy_parcel)
  const state = order.easy_parcel as { stage?: string; parcels?: unknown[] } | null
  const parcels = state?.stage === 'packaged' && Array.isArray(state.parcels) ? state.parcels : order.shipping_plan.parcels
  return <section className="catalog">
    <h1>Order #{order.id}</h1>
    <p>Payment confirmed{order.mode === 'test' ? ' (test mode)' : ''} · {formatPrice(Number(order.amount), order.currency.toUpperCase())}</p>
    <p>Delivery paid: {formatPrice(order.shipping_plan.shippingAmount, order.currency.toUpperCase())}</p>
    <p>Save this private link to check your order. Anyone with the link can see this page.</p>
    <h2>Delivery</h2>
    <ol>
      {parcels.map((_, index) => {
        const shipment = booked.find(row => row.parcel === index + 1)
        return <li key={index}>Parcel {index + 1}: {shipment ? shipment.status || 'Courier booked' : 'Preparing'}
          {shipment?.awb && <> · Tracking number: <strong>{shipment.awb}</strong></>}
        </li>
      })}
    </ol>
    <Link href="/">Back to shop</Link>
  </section>
}