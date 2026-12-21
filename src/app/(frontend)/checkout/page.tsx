import Link from 'next/link'
import { redirect } from 'next/navigation'
import { connection } from 'next/server'

import { chipConfig } from '@/shop/chip'
import { shopperShippingEnabled } from '@/shop/shippingEnabled'
import { checkoutConfig } from '@/shop/stripe'
import { easyParcelConfig } from '@/staff/easyparcel'
import { QuotedCheckout } from '../cart/controls'

export const metadata = { title: 'Checkout | Shop', robots: { index: false, follow: false } }

export default async function CheckoutPage() {
  await connection()
  if (!shopperShippingEnabled()) redirect('/cart')
  const shippingMode = easyParcelConfig()?.mode
  const stripeMode = checkoutConfig()?.mode
  return <div className="catalog">
    <Link href="/cart">Back to cart</Link>
    <h1>Checkout</h1>
    <QuotedCheckout mode={shippingMode === 'test' && stripeMode === 'test' ? stripeMode : undefined}
      chipEnabled={shippingMode === 'test' && Boolean(chipConfig())} />
  </div>
}
