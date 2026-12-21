'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { CART_KEY, CHECKOUT_KEY, clearPaidCart, formatPrice, isCartItem, itemKey, MAX_LINES, MAX_QUANTITY, saveCart, SESSION_KEY, type CartItem } from '@/shop/cart'
import { parseDeliveryAddress, shippingStates } from '@/shop/deliveryAddress'

const subscribe = (change: () => void) => {
  window.addEventListener('shop-cart', change)
  window.addEventListener('storage', change)
  return () => {
    window.removeEventListener('shop-cart', change)
    window.removeEventListener('storage', change)
  }
}
const snapshot = () => {
  try { return localStorage.getItem(CART_KEY) ?? '[]' } catch { return '[]' }
}
const serverSnapshot = () => '[]'
function readCart(raw = snapshot()): CartItem[] {
  try {
    const items: unknown = JSON.parse(raw)
    return Array.isArray(items) ? items.filter(isCartItem).slice(0, MAX_LINES) : []
  } catch { return [] }
}

export function AddToCart({ items }: { items: CartItem[] }) {
  const [selected, setSelected] = useState(0)
  const [message, setMessage] = useState('')
  const item = items[selected]
  if (!item) return null

  function add() {
    const cart = readCart()
    const key = itemKey(item)
    const existing = cart.find(line => itemKey(line) === key)
    if (existing ? existing.quantity >= MAX_QUANTITY : cart.length >= MAX_LINES) {
      setMessage('Cart limit reached.')
      return
    }
    if (cart.some(line => line.currency !== item.currency)) {
      setMessage('Your cart can contain items in only one currency.')
      return
    }
    try {
      const next = { ...item, quantity: (existing?.quantity ?? 0) + 1 }
      saveCart(existing ? cart.map(line => itemKey(line) === key ? next : line) : [...cart, next])
      setMessage('Added to cart.')
    } catch { setMessage('This browser could not save your cart.') }
  }

  return <div className="cart-actions">
    {item.variantId !== null && <select aria-label="Variant" value={selected}
      onChange={event => { setSelected(Number(event.target.value)); setMessage('') }}>
      {items.map((line, index) => <option key={itemKey(line)} value={index}>{line.name} — {formatPrice(line.price, line.currency)}</option>)}
    </select>}
    <button type="button" onClick={add}>Add to cart</button>
    <small role="status">{message}</small>
  </div>
}

export function Cart({ mode, chipEnabled, paidSession, awaitingPayment, quotedShipping, quotedPaymentAvailable }: {
  mode?: 'test' | 'live'; chipEnabled: boolean; paidSession?: string; awaitingPayment: boolean
  quotedShipping?: boolean; quotedPaymentAvailable?: boolean
}) {
  const items = readCart(useSyncExternalStore(subscribe, snapshot, serverSnapshot))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (paidSession) clearPaidCart(paidSession)
  }, [paidSession])

  function update(key: string, quantity: number) {
    setError('')
    try { saveCart(readCart().flatMap(item => itemKey(item) !== key ? [item] : quantity ? [{ ...item, quantity }] : [])) }
    catch { setError('This browser could not save your cart.') }
  }

  async function checkout(provider: 'stripe' | 'chip', form: FormData) {
    if (busy || awaitingPayment) return
    const deliveryAddress = items[0]?.currency === 'MYR' ? parseDeliveryAddress(Object.fromEntries(form)) : null
    if (items[0]?.currency === 'MYR' && !deliveryAddress) {
      setError('Enter the recipient name, Malaysian phone number, street address, city, five-digit postcode and state.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = await openCheckout(provider, { items, deliveryAddress, ...(provider === 'chip' ? { email: form.get('email') } : {}) })
      if ('error' in result) {
        setError(result.error)
        setBusy(false)
        return
      }
      window.location.assign(result.url)
    } catch {
      setError('Checkout is unavailable. Please try again.')
      setBusy(false)
    }
  }

  if (!items.length) return <p>Your cart is empty.</p>
  const chipAvailable = chipEnabled && items[0].currency === 'MYR'
  const cartLocked = busy || (quotedShipping && awaitingPayment)
  return <>
    <ul className="cart-lines">{items.map(item => <li key={itemKey(item)}>
      <strong>{item.name}</strong> — {formatPrice(item.price, item.currency)} each
      <div className="cart-actions">
        <label>Quantity <select value={item.quantity} disabled={cartLocked} onChange={event => update(itemKey(item), Number(event.target.value))}>
          {Array.from({ length: MAX_QUANTITY }, (_, i) => <option key={i + 1}>{i + 1}</option>)}
        </select></label>
        <button type="button" disabled={cartLocked} onClick={() => update(itemKey(item), 0)}>Remove</button>
      </div>
    </li>)}</ul>
    <p>{quotedShipping ? 'Subtotal' : 'Total'}: <strong>{formatPrice(items.reduce((sum, item) => sum + item.price * item.quantity, 0), items[0].currency)}</strong></p>
    {quotedShipping && !awaitingPayment && (items.some(item => item.currency !== 'MYR')
      ? <p>Delivery checkout is available for MYR carts only.</p>
      : quotedPaymentAvailable ? <Link href="/checkout">Continue to checkout</Link>
        : <p>Checkout is not available for this cart.</p>)}
    {!quotedShipping && !mode && !chipAvailable && <p>Checkout is not available for this cart.</p>}
    {!quotedShipping && (mode || chipAvailable) && <form method="post" className="staff-form" autoComplete="off" onSubmit={event => {
      event.preventDefault()
      const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
      void checkout(submitter?.value === 'chip' || !mode ? 'chip' : 'stripe', new FormData(event.currentTarget))
    }}>
      {items[0].currency === 'MYR' && <fieldset className="staff-form" disabled={busy || awaitingPayment}>
        <legend>Delivery address · Malaysia</legend>
        {mode !== 'live' ? <p>Use sample delivery details for test checkout.</p> : chipAvailable && <p>Use sample delivery details if paying with CHIP in test mode.</p>}
        <DeliveryFields />
      </fieldset>}
      {chipAvailable && <label>Email for CHIP only <input name="email" type="email" required maxLength={254} disabled={busy || awaitingPayment} /></label>}
      <div className="cart-actions">
        {mode && <button type="submit" value="stripe" formNoValidate disabled={busy || awaitingPayment}>Pay by card with Stripe{mode === 'test' ? ' (test mode)' : ''}</button>}
        {chipAvailable && <button type="submit" value="chip" disabled={busy || awaitingPayment}>Pay via FPX or DuitNow QR (test mode)</button>}
      </div>
    </form>}
    {busy && <p role="status">Opening checkout…</p>}
    <p role="alert">{error}</p>
  </>
}

type PaymentProvider = 'stripe' | 'chip'

async function openCheckout(provider: PaymentProvider, body: object) {
  const key = provider === 'chip' ? `${CHECKOUT_KEY}-chip` : CHECKOUT_KEY
  const attempt = localStorage.getItem(key) || crypto.randomUUID()
  localStorage.setItem(key, attempt)
  const response = await fetch('/api/checkout', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, attempt, provider }),
  })
  const result = await response.json()
  if (!response.ok) {
    if (response.status === 410 && localStorage.getItem(key) === attempt) localStorage.removeItem(key)
    return { error: (typeof result?.error === 'string' && result.error) || 'Checkout is unavailable.', status: response.status } as const
  }
  if (typeof result?.url !== 'string' || typeof result.session !== 'string') throw new Error('Invalid checkout response')
  if (localStorage.getItem(key) === attempt) localStorage.setItem(SESSION_KEY, result.session)
  return { url: result.url } as const
}

function DeliveryFields() {
  return <>
    <label>Recipient name <input name="name" required maxLength={100} /></label>
    <label>Malaysian phone number <input name="phone" type="tel" required maxLength={24} /></label>
    <label>Address line 1 <input name="address" required maxLength={100} /></label>
    <label>Address line 2 (optional) <input name="address2" maxLength={100} /></label>
    <label>City <input name="city" required maxLength={100} /></label>
    <label>Postcode <input name="postcode" inputMode="numeric" pattern="[0-9]{5}" required /></label>
    <label>State <select name="state" defaultValue="" required>
      <option value="" disabled>Choose a state</option>
      {shippingStates.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
    </select></label>
  </>
}

type QuoteOption = { id: string; label: string; amount: number; parcelCount: number }
type Quote = { options: QuoteOption[]; subtotal: number }
type PaymentOptions = { mode?: 'test' | 'live'; chipEnabled: boolean }

function isQuote(value: unknown): value is Quote {
  const quote = value as Quote | null
  return !!quote && Number.isSafeInteger(quote.subtotal) && quote.subtotal >= 0 && Array.isArray(quote.options) &&
    quote.options.every(option => option && typeof option.id === 'string' && option.id.length > 0 &&
      typeof option.label === 'string' && Number.isSafeInteger(option.amount) && option.amount >= 0 &&
      Number.isSafeInteger(option.parcelCount) && option.parcelCount > 0 && Number.isSafeInteger(quote.subtotal + option.amount))
}

export function QuotedCheckout({ mode, chipEnabled }: PaymentOptions) {
  const raw = useSyncExternalStore(subscribe, snapshot, serverSnapshot)
  const items = readCart(raw)
  if (!items.length) return <p>Your cart is empty.</p>
  if (items.some(item => item.currency !== 'MYR')) return <p>Delivery checkout is available for MYR carts only.</p>
  if (!mode && !chipEnabled) return <p>Checkout is not available for this cart.</p>
  return <QuoteForm key={raw} raw={raw} items={items} mode={mode} chipEnabled={chipEnabled} />
}

function QuoteForm({ raw, items, mode, chipEnabled }: PaymentOptions & { raw: string; items: CartItem[] }) {
  const [quote, setQuote] = useState<Quote & { address: string }>()
  const [selected, setSelected] = useState<QuoteOption>()
  const [busy, setBusy] = useState<'quote' | 'payment'>()
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [])

  function invalidateQuote() {
    setQuote(undefined)
    setSelected(undefined)
    setError('')
  }

  async function submit(action: string, data: FormData) {
    if (request.current || snapshot() !== raw) return
    const deliveryAddress = parseDeliveryAddress(Object.fromEntries(data))
    if (!deliveryAddress) {
      setError('Enter the recipient name, Malaysian phone number, street address, city, five-digit postcode and state.')
      return
    }
    const address = JSON.stringify(deliveryAddress)
    const gettingQuote = action === 'quote'
    const provider = action === 'chip' && chipEnabled ? 'chip' : action === 'stripe' && mode ? 'stripe' : null
    if (!gettingQuote) {
      if (!provider || !selected) return
      if (quote?.address !== address) {
        invalidateQuote()
        setError('The delivery address changed. Get a new quote before paying.')
        return
      }
    }

    const controller = new AbortController()
    request.current = controller
    setBusy(gettingQuote ? 'quote' : 'payment')
    setError('')
    let leaving = false
    try {
      if (gettingQuote) {
        invalidateQuote()
        const response = await fetch('/api/checkout/quote', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items, deliveryAddress }), signal: controller.signal,
        })
        const result = await response.json()
        if (controller.signal.aborted || snapshot() !== raw) return
        if (!response.ok || !isQuote(result)) {
          setError((typeof result?.error === 'string' && result.error) || 'Could not get courier rates. Try again shortly.')
        } else if (!result.options.length) setError('No delivery option is available for this cart and address.')
        else setQuote({ ...result, address })
      } else if (provider && selected) {
        const result = await openCheckout(provider, {
          items, deliveryAddress, shippingQuote: selected.id, ...(provider === 'chip' ? { email: data.get('email') } : {}),
        })
        if (controller.signal.aborted || snapshot() !== raw) return
        if ('error' in result) {
          if (result.status === 422) invalidateQuote()
          setError(result.error)
        } else {
          window.location.assign(result.url)
          leaving = true
        }
      }
    } catch {
      if (!controller.signal.aborted) setError(gettingQuote ? 'Could not get courier rates. Try again shortly.' : 'Checkout is unavailable. Please try again.')
    } finally {
      if (!leaving) {
        request.current = null
        if (!controller.signal.aborted) setBusy(undefined)
      }
    }
  }

  const subtotal = quote?.subtotal ?? items.reduce((sum, item) => sum + item.price * item.quantity, 0)
  return <>
    <ul className="cart-lines">{items.map(item => <li key={itemKey(item)}>{item.name} × {item.quantity}</li>)}</ul>
    <form method="post" className="staff-form" autoComplete="off" onSubmit={event => {
      event.preventDefault()
      const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
      void submit(button?.value || 'quote', new FormData(event.currentTarget))
    }}>
      <fieldset className="staff-form" disabled={Boolean(busy)} onChange={invalidateQuote}>
        <legend>Delivery address · Malaysia</legend>
        {mode !== 'live' && <p>Use sample delivery details for test checkout.</p>}
        <DeliveryFields />
      </fieldset>
      <button type="submit" value="quote" formNoValidate disabled={Boolean(busy)}>{quote ? 'Refresh delivery quotes' : 'Get delivery quotes'}</button>
      {quote && <fieldset disabled={Boolean(busy)}>
        <legend>Choose a courier</legend>
        {quote.options.map((option, index) => <div className="cart-actions" key={option.id}>
          <input type="radio" id={`courier-${index}`} name="courier" checked={selected === option}
            onChange={() => { setSelected(option); setError('') }} />
          <label htmlFor={`courier-${index}`}>{option.label} — {formatPrice(option.amount, 'MYR')} ({option.parcelCount} {option.parcelCount === 1 ? 'parcel' : 'parcels'})</label>
        </div>)}
      </fieldset>}
      <dl>
        <dt>Subtotal</dt><dd>{formatPrice(subtotal, 'MYR')}</dd>
        <dt>Delivery</dt><dd>{selected ? formatPrice(selected.amount, 'MYR') : 'Choose a courier for the delivery cost'}</dd>
        {selected && <><dt>Total</dt><dd><strong>{formatPrice(subtotal + selected.amount, 'MYR')}</strong></dd></>}
      </dl>
      {chipEnabled && <label>Email for CHIP only <input name="email" type="email" required maxLength={254} disabled={Boolean(busy)} /></label>}
      <div className="cart-actions">
        {mode && <button type="submit" value="stripe" formNoValidate disabled={!selected || Boolean(busy)}>Pay by card with Stripe{mode === 'test' ? ' (test mode)' : ''}</button>}
        {chipEnabled && <button type="submit" value="chip" disabled={!selected || Boolean(busy)}>Pay via FPX or DuitNow QR (test mode)</button>}
      </div>
      <p role="status">{busy === 'quote' ? 'Getting delivery quotes…' : busy === 'payment' ? 'Opening checkout…' : ''}</p>
      <p role="alert">{error}</p>
    </form>
  </>
}
