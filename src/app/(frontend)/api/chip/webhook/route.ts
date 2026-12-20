import { getPayload } from 'payload'

import config from '@/payload.config'
import { chipConfig, matchesChipPurchase, verifyChipSignature } from '@/shop/chip'

export async function POST(request: Request) {
  const chip = chipConfig()
  if (!chip) return new Response(null, { status: 503 })
  const signature = request.headers.get('x-signature')
  if (!signature) return new Response(null, { status: 400 })
  const body = Buffer.from(await request.arrayBuffer())
  if (!verifyChipSignature(body, signature, chip.publicKey)) return new Response(null, { status: 400 })
  let purchase
  try { purchase = JSON.parse(body.toString('utf8')) }
  catch { return new Response(null, { status: 400 }) }
  if (purchase?.event_type !== 'purchase.paid' || purchase.status !== 'paid') return new Response(null, { status: 204 })
  if (purchase.is_test !== true || purchase.brand_id !== chip.brandId || typeof purchase.reference !== 'string') {
    return new Response(null, { status: 400 })
  }
  try {
    const payload = await getPayload({ config })
    const { docs: [order] } = await payload.find({ collection: 'orders', depth: 0, limit: 1,
      where: { provider: { equals: 'chip' }, mode: { equals: 'test' }, chipReference: { equals: purchase.reference } } })
    if (!order) return new Response(null, { status: 204 })
    if (!order.chipPurchaseId) return new Response(null, { status: 503 })
    if (order.currency !== 'myr' || order.chipPurchaseId !== purchase.id ||
        !matchesChipPurchase(purchase, chip.brandId, order.amount, purchase.reference)) {
      return new Response(null, { status: 400 })
    }
    await payload.db.updateOne({ collection: 'orders', options: { atomic: true },
      where: { id: { equals: order.id }, status: { equals: 'pending' } },
      data: { status: 'paid', updatedAt: new Date().toISOString() },
    })
    return new Response(null, { status: 204 })
  } catch {
    console.error('CHIP callback order update failed')
    return new Response(null, { status: 500 })
  }
}
