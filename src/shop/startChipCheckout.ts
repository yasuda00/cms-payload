import type { Payload } from 'payload'

import { chipCheckoutUrl, chipRequest, isChipId, matchesChipPurchase, type ChipConfig } from './chip'
import { attachCheckout, reserveOrder, settleOrder, type OrderLine } from './inventory'
import type { DeliveryAddress } from './deliveryAddress'
import type { ShippingPlan } from './shippingPlan'

const fail = (error: string, status: number) => Response.json({ error }, { status })

export async function startChipCheckout(payload: Payload, config: ChipConfig, input: {
  attempt: string; email: string; amount: number; lines: OrderLine[]; deliveryAddress: DeliveryAddress
  shippingPlan?: ShippingPlan; shippingQuoteExpired?: boolean; paymentLines?: Pick<OrderLine, 'name' | 'quantity' | 'unitAmount'>[]
}) {
  const { attempt, email, amount, lines, deliveryAddress, shippingPlan, shippingQuoteExpired, paymentLines = lines } = input
  const reference = `shop-${attempt}`
  const successUrl = `${config.origin}/checkout/success?chip=${attempt}`
  const due = Math.floor(Date.now() / 1000) + 30 * 60
  const reserved = await reserveOrder(payload, {
    attempt, provider: 'chip', mode: 'test', amount, currency: 'myr', lines, deliveryAddress, shippingPlan, shippingQuoteExpired, expiresAt: new Date(due * 1000),
  })
  if (reserved.quoteExpired) return fail('Shipping quote expired. Get a new quote before paying.', 422)
  if (reserved.conflict) return fail('The cart changed. Update your cart before retrying.', 409)
  const { order, created } = reserved
  const ended = () => fail('CHIP checkout ended. Try again to open a new session.', 410)
  if (order.status === 'paid') return Response.json({ url: successUrl, session: attempt })
  if (order.status === 'expired') return ended()
  let purchase
  if (!created) {
    if (!isChipId(order.chip_purchase_id)) {
      if (order.checkout_expires_at && await settleOrder(payload, order.id, 'expired', true)) return ended()
      return fail('CHIP checkout could not be confirmed. Try again shortly.', 409)
    }
    purchase = await chipRequest(config, `/purchases/${order.chip_purchase_id}/`)
    if (purchase?.id !== order.chip_purchase_id) throw new Error('CHIP purchase ID did not match')
  } else {
    let allowed: string[]
    try {
      const params = new URLSearchParams({ brand_id: config.brandId, currency: 'MYR', amount: String(amount) })
      const methods = (await chipRequest(config, `/payment_methods/?${params}`))?.available_payment_methods
      if (!Array.isArray(methods)) throw new Error('Invalid CHIP payment methods')
      const qr = methods.includes('dnqr') ? 'dnqr' : 'duitnow_qr'
      allowed = ['fpx', qr].filter(method => methods.includes(method))
    } catch (error) {
      await settleOrder(payload, order.id, 'expired')
      throw error
    }
    if (!allowed.length) {
      await settleOrder(payload, order.id, 'expired')
      return fail('FPX and DuitNow QR are unavailable for this amount.', 422)
    }
    // Only the request that claimed the attempt can create a purchase.
    purchase = await chipRequest(config, '/purchases/', {
      brand_id: config.brandId, reference, client: { email },
      purchase: { currency: 'MYR', due_strict: true,
        products: paymentLines.map(({ name, unitAmount, quantity }) => ({ name, price: unitAmount, quantity })) },
      due, payment_method_whitelist: allowed,
      success_redirect: successUrl,
      failure_redirect: `${config.origin}/cart?chipRetry=1`, cancel_redirect: `${config.origin}/cart`,
      success_callback: `${config.origin}/api/chip/webhook`,
    })
    if (!matchesChipPurchase(purchase, config.brandId, amount, reference) ||
        purchase.status !== 'created' || !chipCheckoutUrl(purchase.checkout_url) ||
        !(await attachCheckout(payload, order.id, 'chip', purchase.id))) {
      throw new Error('Unexpected CHIP purchase')
    }
  }
  if (!matchesChipPurchase(purchase, config.brandId, amount, reference)) throw new Error('Unexpected CHIP purchase')
  if (['expired', 'cancelled'].includes(purchase.status)) {
    await settleOrder(payload, order.id, 'expired')
    return ended()
  }
  if (['paid', 'pending_execute'].includes(purchase.status)) return Response.json({ url: successUrl, session: attempt })
  if (reserved.addressChanged) {
    return fail('An open CHIP checkout uses different delivery details. Re-enter the original details or wait for that checkout to expire.', 409)
  }
  const url = chipCheckoutUrl(purchase.checkout_url)
  if (!url) throw new Error('Missing CHIP checkout URL')
  return Response.json({ url, session: attempt })
}