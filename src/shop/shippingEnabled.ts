export function shopperShippingEnabled() {
  return process.env.SHOPPER_SHIPPING_QUOTES === 'true'
}
