import Stripe from 'stripe'

export function checkoutConfig() {
  const { SHOP_URL, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_MODE, VERCEL_ENV } = process.env
  const live = STRIPE_MODE === 'live'
  if (STRIPE_MODE && STRIPE_MODE !== 'test' && !live) return null
  if (live && VERCEL_ENV !== 'production') return null
  if (!STRIPE_SECRET_KEY?.match(live ? /^(sk|rk)_live_/ : /^(sk|rk)_test_/) ||
      !STRIPE_WEBHOOK_SECRET?.startsWith('whsec_') || !SHOP_URL) return null
  const url = URL.parse(SHOP_URL)
  if (!url || url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && !VERCEL_ENV &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) return null
  return { stripe: new Stripe(STRIPE_SECRET_KEY), webhookSecret: STRIPE_WEBHOOK_SECRET, origin: url.origin, mode: live ? 'live' as const : 'test' as const }
}

export function isPaidEvent(event: Stripe.Event): event is Stripe.CheckoutSessionCompletedEvent {
  return event.type === 'checkout.session.completed' && event.data.object.mode === 'payment' &&
    event.data.object.status === 'complete' && event.data.object.payment_status === 'paid'
}
