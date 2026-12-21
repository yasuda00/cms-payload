import Link from 'next/link'
import { checkoutConfig } from '@/shop/stripe'
import { chipConfig } from '@/shop/chip'
import { findPaymentReturn, isPaymentConfirmed } from '@/shop/paymentReturn'
import { shopperShippingEnabled } from '@/shop/shippingEnabled'
import { easyParcelConfig } from '@/staff/easyparcel'
import { Cart } from './controls'

export default async function CartPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { session, chip, chipRetry } = await searchParams
  const mode = checkoutConfig()?.mode
  const chipEnabled = Boolean(chipConfig())
  const quotedShipping = shopperShippingEnabled()
  const shippingMode = quotedShipping ? easyParcelConfig()?.mode : undefined
  const quotedPaymentAvailable = shippingMode === 'test' && (mode === 'test' || chipEnabled)
  const returned = findPaymentReturn({ session, chip }, mode, chipEnabled)
  const paidSession = returned && await isPaymentConfirmed(returned) ? returned.id : undefined
  return <div className="catalog">
    <Link href="/">Back to shop</Link>
    <h1>Cart</h1>
    {paidSession ? <p>Payment confirmed{returned?.mode === 'test' ? ' (test mode)' : ''}.</p> : returned &&
      <p>Payment is not confirmed yet. Refresh this page to check again before retrying checkout.</p>}
    {chipEnabled && chipRetry === '1' && !returned && <p>CHIP payment did not complete. Your cart is unchanged.</p>}
    <Cart mode={mode} chipEnabled={chipEnabled} paidSession={paidSession} awaitingPayment={Boolean(returned && !paidSession)}
      quotedShipping={quotedShipping} quotedPaymentAvailable={quotedPaymentAvailable} />
  </div>
}
