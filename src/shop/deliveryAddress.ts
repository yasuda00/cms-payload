const states = ['Johor', 'Kedah', 'Kelantan', 'Melaka', 'Negeri Sembilan', 'Pahang', 'Pulau Pinang', 'Perak', 'Perlis', 'Selangor', 'Terengganu', 'Sabah', 'Sarawak', 'Kuala Lumpur', 'Labuan', 'Putrajaya']
export const shippingStates = states.map((name, i) => ({ name, code: `MY-${String(i + 1).padStart(2, '0')}` }))

export type DeliveryAddress = {
  name: string; phone: string; address: string; address2: string; city: string; postcode: string; state: string
}

export function parseDeliveryAddress(input: unknown): DeliveryAddress | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const fields = input as Record<string, unknown>
  const text = (key: string) => typeof fields[key] === 'string' ? fields[key].trim() : ''
  const name = text('name'), address = text('address'), address2 = text('address2'), city = text('city')
  const rawPhone = text('phone')
  if (!/^\+?[0-9 ()-]+$/.test(rawPhone) || rawPhone.length > 24) return null
  const phone = rawPhone.replace(/[ ()-]/g, '').replace(/^(\+60|0)/, '')
  const postcode = text('postcode'), state = text('state')
  if ([name, address, city].some(s => !s || s.length > 100) || address2.length > 100 ||
      !/^(1\d{8,9}|[3-9]\d{7,8})$/.test(phone) || !/^\d{5}$/.test(postcode) ||
      !shippingStates.some(s => s.code === state)) return null
  return { name, phone, address, address2, city, postcode, state }
}
