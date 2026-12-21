'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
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
function readCart(): CartItem[] {
  try {
    const items: unknown = JSON.parse(snapshot())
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

export function Cart({ mode, chipEnabled, paidSession, awaitingPayment }: {
  mode?: 'test' | 'live'; chipEnabled: boolean; paidSession?: string; awaitingPayment: boolean
}) {
  const raw = useSyncExternalStore(subscribe, snapshot, serverSnapshot)
  let items: CartItem[] = []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) items = parsed.filter(isCartItem).slice(0, MAX_LINES)
  } catch { /* A damaged cart is treated as empty. */ }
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
      const key = provider === 'chip' ? `${CHECKOUT_KEY}-chip` : CHECKOUT_KEY
      const saved = localStorage.getItem(key)
      const attempt = saved || crypto.randomUUID()
      localStorage.setItem(key, attempt)
      const response = await fetch('/api/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, attempt, provider, deliveryAddress, ...(provider === 'chip' ? { email: form.get('email') } : {}) }),
      })
      const result = await response.json()
      if (!response.ok) {
        if (response.status === 410) localStorage.removeItem(key)
        setError(result.error ?? 'Checkout is unavailable.')
        setBusy(false)
        return
      }
      localStorage.setItem(SESSION_KEY, result.session)
      window.location.assign(result.url)
    } catch {
      setError('Checkout is unavailable. Please try again.')
      setBusy(false)
    }
  }

  if (!items.length) return <p>Your cart is empty.</p>
  const chipAvailable = chipEnabled && items[0].currency === 'MYR'
  return <>
    <ul className="cart-lines">{items.map(item => <li key={itemKey(item)}>
      <strong>{item.name}</strong> — {formatPrice(item.price, item.currency)} each
      <div className="cart-actions">
        <label>Quantity <select value={item.quantity} disabled={busy} onChange={event => update(itemKey(item), Number(event.target.value))}>
          {Array.from({ length: MAX_QUANTITY }, (_, i) => <option key={i + 1}>{i + 1}</option>)}
        </select></label>
        <button type="button" disabled={busy} onClick={() => update(itemKey(item), 0)}>Remove</button>
      </div>
    </li>)}</ul>
    <p>Total: <strong>{formatPrice(items.reduce((sum, item) => sum + item.price * item.quantity, 0), items[0].currency)}</strong></p>
    {!mode && !chipAvailable && <p>Checkout is not available for this cart.</p>}
    {(mode || chipAvailable) && <form method="post" className="staff-form" autoComplete="off" onSubmit={event => {
      event.preventDefault()
      const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
      void checkout(submitter?.value === 'chip' || !mode ? 'chip' : 'stripe', new FormData(event.currentTarget))
    }}>
      {items[0].currency === 'MYR' && <fieldset className="staff-form" disabled={busy || awaitingPayment}>
        <legend>Delivery address · Malaysia</legend>
        {mode !== 'live' ? <p>Use sample delivery details for test checkout.</p> : chipAvailable && <p>Use sample delivery details if paying with CHIP in test mode.</p>}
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
