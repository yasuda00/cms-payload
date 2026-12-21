'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'

import { clearPaidCart } from '@/shop/cart'

export function PaymentStatus({ id, provider, mode }: {
  id: string; provider: 'stripe' | 'chip'; mode: 'test' | 'live'
}) {
  const [status, setStatus] = useState<'checking' | 'waiting' | 'confirmed'>('checking')
  const [retry, setRetry] = useState(0)
  const [tracking, setTracking] = useState<string>()

  useEffect(() => {
    const request = new AbortController()
    const query = new URLSearchParams({ [provider === 'chip' ? 'chip' : 'session']: id })
    let nextCheck: ReturnType<typeof setTimeout> | undefined
    const deadline = setTimeout(() => {
      request.abort()
      clearTimeout(nextCheck)
      setStatus('waiting')
    }, 30_000)

    async function check() {
      try {
        const response = await fetch(`/api/checkout/status?${query}`, { signal: request.signal, cache: 'no-store' })
        const result = response.ok ? await response.json() : null
        if (result?.confirmed === true && !request.signal.aborted) {
          clearTimeout(deadline)
          clearPaidCart(id)
          const path = typeof result.tracking === 'string' && result.tracking.startsWith('/orders/')
            ? URL.parse(result.tracking, window.location.origin) : null
          if (path?.origin === window.location.origin && path.pathname.startsWith('/orders/')) {
            setTracking(`${path.pathname}${path.search}${path.hash}`)
          }
          setStatus('confirmed')
          return
        }
      } catch { /* A failed check does not mean the payment failed. */ }
      if (!request.signal.aborted) nextCheck = setTimeout(check, 2_000)
    }

    void check()
    return () => {
      request.abort()
      clearTimeout(deadline)
      clearTimeout(nextCheck)
    }
  }, [id, provider, retry])

  return <>
    <p role="status">{status === 'confirmed' ? `Payment confirmed${mode === 'test' ? ' (test mode)' : ''}.` :
      status === 'checking' ? 'Confirming payment…' : 'Payment is not confirmed yet. Check again before starting another checkout.'}</p>
    {status === 'waiting' && <button type="button" onClick={() => {
      setStatus('checking')
      setRetry(value => value + 1)
    }}>Check again</button>}
    {status === 'confirmed' && <nav aria-label="Next steps">
      {tracking && <a href={tracking} referrerPolicy="no-referrer">Track your order</a>}
      <Link href="/">Back to shop</Link>
    </nav>}
  </>
}
