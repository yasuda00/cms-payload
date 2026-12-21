import type { Payload } from 'payload'

import { chipConfig, chipRequest, matchesChipPurchase } from './chip'
import { settleOrder } from './inventory'
import { checkoutConfig } from './stripe'

export async function reconcileInventory(payload: Payload) {
  const stripe = checkoutConfig()
  const chip = chipConfig()
  const { docs } = await payload.find({ collection: 'orders', depth: 0, limit: 5,
    sort: ['updatedAt', 'id'], where: {
      checkoutAttempt: { exists: true }, checkoutExpiresAt: { less_than_equal: new Date().toISOString() },
      status: { equals: 'pending' }, or: [
        { stripeSession: { exists: false }, chipPurchaseId: { exists: false } },
        ...(stripe ? [{ provider: { equals: 'stripe' }, mode: { equals: stripe.mode } }] : []),
        ...(chip ? [{ provider: { equals: 'chip' }, mode: { equals: 'test' } }] : []),
      ],
    },
  })
  return Promise.all(docs.map(async order => {
    try {
      if (!order.stripeSession && !order.chipPurchaseId) {
        return await settleOrder(payload, order.id, 'expired', true)
      }
      if (order.provider === 'stripe' && stripe && order.stripeSession) {
        const session = await stripe.stripe.checkout.sessions.retrieve(order.stripeSession, {}, { timeout: 10_000, maxNetworkRetries: 0 })
        if (session.id !== order.stripeSession || session.mode !== 'payment' || session.livemode !== (order.mode === 'live') ||
            session.amount_total !== order.amount || session.currency !== order.currency) throw new Error('Stripe order mismatch')
        if (session.status === 'complete' && session.payment_status === 'paid') return await settleOrder(payload, order.id, 'paid')
        if (session.status === 'expired' && session.payment_status === 'unpaid') return await settleOrder(payload, order.id, 'expired')
      } else if (order.provider === 'chip' && chip && order.chipPurchaseId && order.chipReference) {
        const purchase = await chipRequest(chip, `/purchases/${order.chipPurchaseId}/`)
        if (purchase?.id !== order.chipPurchaseId || !matchesChipPurchase(purchase, chip.brandId, order.amount, order.chipReference)) {
          throw new Error('CHIP order mismatch')
        }
        if (purchase.status === 'paid') return await settleOrder(payload, order.id, 'paid')
        if (['expired', 'cancelled'].includes(purchase.status)) return await settleOrder(payload, order.id, 'expired')
      }
      return false
    } catch {
      console.error('Inventory reconciliation failed for an order')
      return null
    } finally {
      // Rotate still-pending orders behind older candidates so slow payments cannot starve the queue.
      await payload.db.pool.query(`UPDATE orders SET updated_at = now() WHERE id = $1 AND status = 'pending'`, [order.id])
    }
  }))
}
