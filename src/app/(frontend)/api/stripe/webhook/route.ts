import { getPayload } from 'payload'
import type Stripe from 'stripe'

import config from '@/payload.config'
import { checkoutConfig, isPaidEvent } from '@/shop/stripe'
import { settleOrder } from '@/shop/inventory'

export async function POST(request: Request) {
  const checkout = checkoutConfig()
  if (!checkout) return new Response(null, { status: 503 })
  const signature = request.headers.get('stripe-signature')
  if (!signature) return new Response(null, { status: 400 })

  let event
  try {
    event = checkout.stripe.webhooks.constructEvent(await request.text(), signature, checkout.webhookSecret)
  } catch {
    return new Response(null, { status: 400 })
  }
  const live = checkout.mode === 'live'
  if (event.livemode !== live) return new Response(null, { status: 400 })
  const expired = event.type === 'checkout.session.expired'
  if (!isPaidEvent(event) && !expired) return new Response(null, { status: 204 })

  const session = event.data.object as Stripe.Checkout.Session
  if (session.livemode !== live) return new Response(null, { status: 400 })
  if (expired && (session.mode !== 'payment' || session.status !== 'expired' || session.payment_status !== 'unpaid')) {
    return new Response(null, { status: 400 })
  }
  try {
    const payload = await getPayload({ config })
    const { docs: [order] } = await payload.find({ collection: 'orders', depth: 0, limit: 1,
      where: { provider: { equals: 'stripe' }, stripeSession: { equals: session.id } } })
    if (!order) return new Response(null, { status: 204 }) // Not a session exposed by this shop.
    if (order.mode !== checkout.mode || order.amount !== session.amount_total || order.currency !== session.currency) {
      return new Response(null, { status: 400 })
    }
    await settleOrder(payload, order.id, expired ? 'expired' : 'paid')
    return new Response(null, { status: 204 })
  } catch {
    console.error('Storefront webhook order update failed')
    return new Response(null, { status: 500 })
  }
}
