import type { Payload } from 'payload'
import { isCartItem, itemKey, MAX_LINES, type CartItem } from './cart'

export function checkoutItems(items: unknown): items is CartItem[] {
  return Array.isArray(items) && items.length > 0 && items.length <= MAX_LINES &&
    items.every(isCartItem) && new Set(items.map(itemKey)).size === items.length
}

export class CheckoutInputError extends Error {}

export async function checkoutLines(payload: Payload, items: CartItem[]) {
  const { docs } = await payload.find({
    collection: 'products', overrideAccess: true, depth: 0, pagination: false,
    where: { id: { in: [...new Set(items.map(item => item.productId))] }, status: { equals: 'published' } },
  })
  const lines = items.map(item => {
    const product = docs.find(doc => doc.id === item.productId)
    const variant = product?.variants?.find(row => row.id === item.variantId)
    if (!product || (product.variants?.length ? !variant : item.variantId !== null)) {
      throw new CheckoutInputError('An item is no longer available. Update your cart.')
    }
    const price = variant?.price ?? product.price
    if (price !== item.price || product.currency !== item.currency) {
      throw new CheckoutInputError('An item price changed. Remove it and add it again from the shop.')
    }
    const unitAmount = ['ISK', 'UGX'].includes(product.currency) ? price * 100 : price
    const line = { productId: product.id, variantId: item.variantId,
      name: variant ? `${product.name} — ${variant.name}` : product.name,
      quantity: item.quantity, unitAmount, currency: product.currency.toLowerCase() }
    return { line, spec: variant ? variant.packing : product.packing }
  })
  const currency = lines[0].line.currency
  const amount = lines.reduce((total, { line }) => total + line.unitAmount * line.quantity, 0)
  if (!Number.isSafeInteger(amount) || amount <= 0 || lines.some(({ line }) => line.currency !== currency)) {
    throw new CheckoutInputError('Checkout requires a positive total in one currency.')
  }
  return { lines: lines.map(({ line }) => line), packing: lines.map(({ line, spec }) => ({ ...line, spec })), currency, amount }
}
