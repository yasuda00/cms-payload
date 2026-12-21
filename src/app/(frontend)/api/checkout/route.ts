import { getPayload } from 'payload'

import config from '@/payload.config'
import { checkoutItems, checkoutLines, CheckoutInputError } from '@/shop/checkoutLines'
import { shopperShippingEnabled } from '@/shop/shippingEnabled'
import { verifyShippingQuote } from '@/shop/shippingQuote'
import { easyParcelConfig } from '@/staff/easyparcel'
import { parseDeliveryAddress } from '@/shop/deliveryAddress'
import { checkoutConfig } from '@/shop/stripe'
import { chipConfig, isChipId } from '@/shop/chip'
import { startChipCheckout } from '@/shop/startChipCheckout'
import { attachCheckout, InventoryUnavailable, reserveOrder, settleOrder } from '@/shop/inventory'

const error = (message: string, status: number) => Response.json({ error: message }, { status })

export async function POST(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return error('Invalid checkout request.', 403)
  }
  const body = await request.text()
  if (body.length > 16_384) return error('Cart is too large.', 413)
  const input = (() => { try { return JSON.parse(body) } catch { return null } })()
  const items: unknown = input?.items
  const attempt = input?.attempt
  const provider = input?.provider ?? 'stripe'
  if (provider !== 'stripe' && provider !== 'chip') return error('Invalid payment provider.', 400)
  const checkout = provider === 'stripe' ? checkoutConfig() : null
  const chip = provider === 'chip' ? chipConfig() : null
  if (!checkout && !chip) return error('Checkout is not configured.', 503)
  if (request.headers.get('origin') !== (checkout ?? chip)?.origin) return error('Invalid checkout request.', 403)
  if (!isChipId(attempt) || attempt !== attempt.toLowerCase() ||
      !checkoutItems(items)) {
    return error('Invalid cart.', 400)
  }
  const email = typeof input?.email === 'string' ? input.email.trim() : ''
  if (chip && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return error('Enter a valid email address for CHIP checkout.', 400)
  }
  const deliveryAddress = items[0].currency === 'MYR' ? parseDeliveryAddress(input?.deliveryAddress) : null
  if (items[0].currency === 'MYR' && !deliveryAddress) {
    return error('Enter valid Malaysian delivery details, including a phone number and a five-digit postcode.', 400)
  }

  try {
    const payload = await getPayload({ config })
    const { lines, currency, amount: subtotal } = await checkoutLines(payload, items)
    const shipping = currency === 'myr' && shopperShippingEnabled() ? easyParcelConfig() : null
    if (currency === 'myr' && shopperShippingEnabled() && shipping?.mode !== 'test') {
      return error('Shipping quotes are unavailable.', 503)
    }
    let shippingPlan, shippingQuoteExpired = false
    if (shipping) {
      if ((checkout && checkout.mode !== shipping.mode) || !deliveryAddress) return error('Payment is not available for this delivery option.', 422)
      shippingPlan = verifyShippingQuote(input.shippingQuote, lines, deliveryAddress, shipping.account) ?? undefined
      if (!shippingPlan) {
        shippingPlan = verifyShippingQuote(input.shippingQuote, lines, deliveryAddress, shipping.account, true) ?? undefined
        if (!shippingPlan) return error('Get a new shipping quote for this cart and address.', 422)
        shippingQuoteExpired = true
      }
    } else if (input.shippingQuote !== undefined) {
      return error('Quoted delivery is unavailable. Return to checkout to review your options.', 422)
    }
    const amount = subtotal + (shippingPlan?.shippingAmount ?? 0)
    if (!Number.isSafeInteger(amount)) return error('Invalid checkout total.', 400)
    const paymentLines = [...lines.map(({ name, quantity, unitAmount }) => ({ name, quantity, unitAmount })),
      ...(shippingPlan?.shippingAmount ? [{ name: shippingPlan.deliveryTerms === 'standard' ? 'Standard delivery' : 'Delivery', quantity: 1, unitAmount: shippingPlan.shippingAmount }] : [])]

    if (chip) {
      if (currency !== 'myr') return error('CHIP checkout is available for MYR carts only.', 400)
      if (!deliveryAddress) return error('Enter a Malaysian delivery address.', 400)
      return await startChipCheckout(payload, chip, { attempt, email, amount, lines, deliveryAddress, shippingPlan, shippingQuoteExpired, paymentLines })
    }
    if (!checkout) return error('Checkout is not configured.', 503)
    // Stripe requires at least 30 minutes from creation; allow a small setup margin.
    const expiresAt = new Date((Math.floor(Date.now() / 1000) + 35 * 60) * 1000)
    const reserved = await reserveOrder(payload, { attempt, provider, mode: checkout.mode, amount, currency, lines, expiresAt, deliveryAddress, shippingPlan, shippingQuoteExpired })
    if (reserved.quoteExpired) return error('Shipping quote expired. Get a new quote before paying.', 422)
    if (reserved.conflict) return error('The cart changed. Update your cart before retrying.', 409)
    const { order, created } = reserved
    if (order.status === 'expired') return error('Checkout expired. Try again to open a new session.', 410)
    if (order.status === 'paid' && order.stripe_session) {
      return Response.json({ url: `${checkout.origin}/checkout/success?session=${order.stripe_session}`, session: order.stripe_session })
    }
    if (!created && !order.stripe_session) {
      if (await settleOrder(payload, order.id, 'expired', true)) return error('Checkout expired. Try again.', 410)
      return error('Checkout is still starting. Try again shortly.', 409)
    }
    const session = order.stripe_session ? await checkout.stripe.checkout.sessions.retrieve(order.stripe_session) :
      await checkout.stripe.checkout.sessions.create({
        mode: 'payment', allowed_payment_method_types: ['card'], adaptive_pricing: { enabled: false },
        expires_at: Math.floor(expiresAt.getTime() / 1000),
        success_url: `${checkout.origin}/checkout/success?session={CHECKOUT_SESSION_ID}`,
        cancel_url: `${checkout.origin}/cart`,
        line_items: paymentLines.map(({ name, quantity, unitAmount }) => ({
          quantity, price_data: { currency, unit_amount: unitAmount, product_data: { name } },
        })),
      }, { idempotencyKey: `inventory-${checkout.mode}-${attempt}`, timeout: 10_000, maxNetworkRetries: 0 })
    if ((order.stripe_session && order.stripe_session !== session.id) || session.livemode !== (checkout.mode === 'live') ||
        session.amount_total !== amount || session.currency !== currency) {
      return error('Checkout could not be started. Check your cart and try again.', 502)
    }
    if (session.status === 'expired') {
      await settleOrder(payload, order.id, 'expired')
      return error('Checkout expired. Try again to open a new session.', 410)
    }
    if (session.status === 'open' && reserved.addressChanged) {
      return error('An open Stripe checkout uses different delivery details. Re-enter the original details or wait for that checkout to expire.', 409)
    }
    const url = session.status === 'complete' ? `${checkout.origin}/checkout/success?session=${session.id}` : session.url
    if (!url || (created && !(await attachCheckout(payload, order.id, 'stripe', session.id)))) {
      return error('Checkout could not be started. Check your cart and try again.', 502)
    }
    return Response.json({ url, session: session.id })
  } catch (cause) {
    if (cause instanceof CheckoutInputError) return error(cause.message, 409)
    if (cause instanceof InventoryUnavailable) {
      return error('An item is no longer available in that quantity. Update your cart.', 409)
    }
    console.error('Storefront checkout session creation failed')
    return error('Checkout could not be started. Check your cart and try again.', 502)
  }
}