import { getPayload } from 'payload'
import config from '@/payload.config'
import { checkoutItems, checkoutLines, CheckoutInputError } from '@/shop/checkoutLines'
import { parseDeliveryAddress } from '@/shop/deliveryAddress'
import { shippingOptions } from '@/shop/shippingQuote'
import { MAX_CARTONS } from '@/shop/packing'
import { shopperShippingEnabled } from '@/shop/shippingEnabled'
import { checkoutConfig } from '@/shop/stripe'
import { chipConfig } from '@/shop/chip'
import { easyParcelConfig, EasyParcelRequestError } from '@/staff/easyparcel'

const error = (message: string, status: number) => Response.json({ error: message }, { status })

function databaseFailure(cause: unknown): string {
  for (let depth = 0; depth < 3 && cause && typeof cause === 'object'; depth++) {
    const code = 'code' in cause ? cause.code : undefined
    if (code === '42P01') return 'missing_table'
    if (code === '42703') return 'missing_column'
    if (code === '42501') return 'permission_denied'
    cause = 'cause' in cause ? cause.cause : undefined
  }
  return 'unexpected'
}

export async function POST(request: Request) {
  const shipping = easyParcelConfig()
  if (shipping?.mode !== 'test' || !shopperShippingEnabled()) return error('Shipping quotes are unavailable.', 503)
  const stripe = checkoutConfig()
  const chip = chipConfig()
  const origin = request.headers.get('origin')
  if (!origin || !((stripe?.mode === shipping.mode && stripe.origin === origin) || chip?.origin === origin) ||
      request.headers.get('content-type')?.split(';')[0] !== 'application/json') return error('Invalid quote request.', 403)
  const body = await request.text()
  if (body.length > 16_384) return error('Cart is too large.', 413)
  const input = (() => { try { return JSON.parse(body) } catch { return null } })()
  const address = parseDeliveryAddress(input?.deliveryAddress)
  if (!checkoutItems(input?.items) || !address) return error('Enter valid cart and delivery details.', 400)
  let stage = 'payload_init'
  try {
    const payload = await getPayload({ config })
    stage = 'load_products'
    const { lines, packing, currency, amount } = await checkoutLines(payload, input.items)
    if (currency !== 'myr') return error('Shipping checkout is available for MYR carts only.', 422)
    stage = 'load_cartons'
    const { docs: cartons } = await payload.find({ collection: 'shipping-cartons', overrideAccess: true, depth: 0,
      where: { active: { equals: true } }, limit: MAX_CARTONS + 1 })
    if (!cartons.length || cartons.length > MAX_CARTONS) return error('Delivery is temporarily unavailable. Please contact the store.', 503)
    stage = 'build_quote'
    const options = await shippingOptions(payload.db.pool, shipping, lines, packing, address, cartons)
    if (!options.length) return error('No delivery option is available for this cart and address.', 422)
    return Response.json({ options, subtotal: amount }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (cause) {
    if (cause instanceof CheckoutInputError) return error(cause.message, 409)
    console.error('[shipping-quote-failed]', cause instanceof EasyParcelRequestError
      ? { stage: 'easyparcel', operation: cause.operation, kind: cause.kind, httpStatus: cause.httpStatus, apiStatus: cause.apiStatus }
      : { stage, kind: databaseFailure(cause) })
    return error('Could not get a delivery quote. Try again shortly.', 502)
  }
}