import { isDeepStrictEqual } from 'node:util'
import type { Payload } from 'payload'

import { chipCheckoutUrl, chipRequest, isChipId, matchesChipPurchase, type ChipConfig } from './chip'

type Line = { productId: number; variantId: string | null; name: string; quantity: number; unitAmount: number; currency: string }
const fail = (error: string, status: number) => Response.json({ error }, { status })

export async function startChipCheckout(payload: Payload, config: ChipConfig, input: {
  attempt: string; email: string; amount: number; lines: Line[]
}) {
  const { attempt, email, amount, lines } = input
  const reference = `shop-${attempt}`
  const where = { provider: { equals: 'chip' }, mode: { equals: 'test' }, chipReference: { equals: reference } }
  const find = async () => (await payload.find({ collection: 'orders', where, limit: 1 })).docs[0]
  let order = await find()
  let purchase
  if (order) {
    if (order.amount !== amount || !isDeepStrictEqual(order.items, lines)) return fail('The cart changed. Update your cart before retrying.', 409)
    if (order.status === 'paid') return Response.json({ url: `${config.origin}/cart?chip=${attempt}`, session: attempt })
    if (!isChipId(order.chipPurchaseId)) {
      return fail('CHIP checkout could not be confirmed. If this persists, contact the shop before retrying.', 409)
    }
    purchase = await chipRequest(config, `/purchases/${order.chipPurchaseId}/`)
    if (purchase?.id !== order.chipPurchaseId) throw new Error('CHIP purchase ID did not match')
  } else {
    const params = new URLSearchParams({ brand_id: config.brandId, currency: 'MYR', amount: String(amount) })
    const methods = (await chipRequest(config, `/payment_methods/?${params}`))?.available_payment_methods
    if (!Array.isArray(methods)) throw new Error('Invalid CHIP payment methods')
    const qr = methods.includes('dnqr') ? 'dnqr' : 'duitnow_qr'
    const allowed = ['fpx', qr].filter(method => methods.includes(method))
    if (!allowed.length) return fail('FPX and DuitNow QR are unavailable for this amount.', 422)
    try {
      // Claim the attempt before creating a purchase; CHIP does not document create idempotency.
      order = await payload.create({ collection: 'orders', data: {
        provider: 'chip', mode: 'test', currency: 'myr', chipReference: reference, amount, items: lines, status: 'pending',
      } })
    } catch (cause) {
      if (await find()) return fail('CHIP checkout is already starting. Try again shortly.', 409)
      throw cause
    }
    purchase = await chipRequest(config, '/purchases/', {
      brand_id: config.brandId, reference, client: { email },
      purchase: { currency: 'MYR', due_strict: true,
        products: lines.map(({ name, unitAmount, quantity }) => ({ name, price: unitAmount, quantity })) },
      due: Math.floor(Date.now() / 1000) + 30 * 60,
      payment_method_whitelist: allowed,
      success_redirect: `${config.origin}/cart?chip=${attempt}`,
      failure_redirect: `${config.origin}/cart?chipRetry=1`, cancel_redirect: `${config.origin}/cart`,
      success_callback: `${config.origin}/api/chip/webhook`,
    })
    if (!matchesChipPurchase(purchase, config.brandId, amount, reference) ||
        purchase.status !== 'created' || !chipCheckoutUrl(purchase.checkout_url)) {
      throw new Error('Unexpected CHIP purchase')
    }
    await payload.update({ collection: 'orders', id: order.id, data: { chipPurchaseId: purchase.id } })
  }
  if (!matchesChipPurchase(purchase, config.brandId, amount, reference)) throw new Error('Unexpected CHIP purchase')
  if (purchase.status === 'paid') return Response.json({ url: `${config.origin}/cart?chip=${attempt}`, session: attempt })
  if (['expired', 'cancelled'].includes(purchase.status)) return fail('CHIP checkout ended. Try again to open a new session.', 410)
  if (purchase.status === 'pending_execute') {
    return Response.json({ url: `${config.origin}/cart?chip=${attempt}`, session: attempt })
  }
  const url = chipCheckoutUrl(purchase.checkout_url)
  if (!url) throw new Error('Missing CHIP checkout URL')
  return Response.json({ url, session: attempt })
}
