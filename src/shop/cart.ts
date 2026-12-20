export const MAX_LINES = 20
export const MAX_QUANTITY = 10
export const CART_KEY = 'shop-cart-v1'
export const CHECKOUT_KEY = 'shop-checkout-v1'
export const SESSION_KEY = 'shop-session-v1'

export function saveCart(items: CartItem[]) {
  localStorage.removeItem(CHECKOUT_KEY)
  localStorage.removeItem(`${CHECKOUT_KEY}-chip`)
  localStorage.removeItem(SESSION_KEY)
  localStorage.setItem(CART_KEY, JSON.stringify(items))
  window.dispatchEvent(new Event('shop-cart'))
}

export function clearPaidCart(session: string) {
  try {
    if (localStorage.getItem(SESSION_KEY) === session) saveCart([])
  } catch { /* The order is confirmed even if browser storage is unavailable. */ }
}

export type CartItem = {
  productId: number
  variantId: string | null
  name: string
  price: number
  currency: string
  quantity: number
}

export function isCartItem(item: unknown): item is CartItem {
  if (typeof item !== 'object' || item === null) return false
  const { productId, variantId, name, price, currency, quantity } = item as CartItem
  return Number.isSafeInteger(productId) && productId > 0 &&
    (variantId === null || (typeof variantId === 'string' && variantId.length > 0 && variantId.length <= 64)) &&
    typeof name === 'string' && typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) &&
    Number.isSafeInteger(price) && price >= 0 &&
    Number.isSafeInteger(quantity) && quantity > 0 && quantity <= MAX_QUANTITY
}

export const itemKey = ({ productId, variantId }: Pick<CartItem, 'productId' | 'variantId'>) =>
  `${productId}:${variantId ?? ''}`

export function formatPrice(amount: number, currency: string) {
  const formatter = new Intl.NumberFormat('en', { style: 'currency', currency })
  return formatter.format(amount / 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 2))
}
