import Link from 'next/link'

import { chipConfig } from '@/shop/chip'
import { findPaymentReturn } from '@/shop/paymentReturn'
import { checkoutConfig } from '@/shop/stripe'
import { PaymentStatus } from './paymentStatus'

export const metadata = {
  title: 'Payment status | Shop',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default async function PaymentSuccessPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const payment = findPaymentReturn(await searchParams, checkoutConfig()?.mode, Boolean(chipConfig()))
  return <div className="catalog">
    <h1>Payment status</h1>
    {payment ? <PaymentStatus key={payment.id} {...payment} /> : <>
      <p>This link does not identify a payment we can check.</p>
      <Link href="/cart">Back to cart</Link>
    </>}
  </div>
}
