import { chipConfig } from '@/shop/chip'
import { findPaymentReturn, isPaymentConfirmed } from '@/shop/paymentReturn'
import { checkoutConfig } from '@/shop/stripe'

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const [session, chip] = ['session', 'chip'].map(key => {
    const values = params.getAll(key)
    return values.length > 1 ? values : values[0]
  })
  const payment = findPaymentReturn({ session, chip }, checkoutConfig()?.mode, Boolean(chipConfig()))
  if (!payment) return Response.json({ confirmed: false }, { status: 400, headers })
  try {
    return Response.json({ confirmed: await isPaymentConfirmed(payment) }, { headers })
  } catch {
    console.error('Storefront payment status lookup failed')
    return Response.json({ confirmed: false }, { status: 503, headers })
  }
}
