'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { CART_KEY, CHECKOUT_KEY, formatPrice, isCartItem, itemKey, MAX_LINES, MAX_QUANTITY, SESSION_KEY, type CartItem } from '@/shop/cart'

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
function saveCart(items: CartItem[]) {
  localStorage.removeItem(CHECKOUT_KEY)
  localStorage.removeItem(SESSION_KEY)
  localStorage.setItem(CART_KEY, JSON.stringify(items))
  window.dispatchEvent(new Event('shop-cart'))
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

export function Cart({ mode, paidSession, awaitingPayment }: {
  mode?: 'test' | 'live'; paidSession?: string; awaitingPayment: boolean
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
    try {
      if (paidSession && localStorage.getItem(SESSION_KEY) === paidSession) saveCart([])
    } catch { /* The order is confirmed even if browser storage is unavailable. */ }
  }, [paidSession])

  function update(key: string, quantity: number) {
    setError('')
    try { saveCart(readCart().flatMap(item => itemKey(item) !== key ? [item] : quantity ? [{ ...item, quantity }] : [])) }
    catch { setError('This browser could not save your cart.') }
  }

  async function checkout() {
    setBusy(true)
    setError('')
    try {
      const saved = localStorage.getItem(CHECKOUT_KEY)
      const attempt = saved || crypto.randomUUID()
      localStorage.setItem(CHECKOUT_KEY, attempt)
      const response = await fetch('/api/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items, attempt }),
      })
      const result = await response.json()
      if (!response.ok) {
        if (response.status === 410) localStorage.removeItem(CHECKOUT_KEY)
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
    {!mode ? <p>Checkout is not available yet.</p> : <button type="button" disabled={busy || awaitingPayment}
      onClick={checkout}>{busy ? 'Opening Stripe…' : mode === 'test' ? 'Checkout (test mode)' : 'Checkout'}</button>}
    <p role="alert">{error}</p>
  </>
}
