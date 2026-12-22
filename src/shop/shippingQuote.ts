import { createHmac, timingSafeEqual } from 'node:crypto'
import { contact, easyParcelConfig, quotes } from '@/staff/easyparcel'
import type { EasyParcelPool } from '@/staff/easyparcelOAuth'
import type { DeliveryAddress } from './deliveryAddress'
import type { OrderLine } from './inventory'
import { packOrder, type PackingUnit } from './packing'
import type { ShippingPlan } from './shippingPlan'

function sign(value: string) {
  const secret = process.env.PAYLOAD_SECRET
  if (!secret) throw new Error('Checkout signing is not configured')
  return createHmac('sha256', secret).update('shop-shipping-v1\0').update(value).digest()
}

function binding(lines: OrderLine[], address: DeliveryAddress) {
  return sign(JSON.stringify([lines, address])).toString('base64url')
}

export function verifyShippingQuote(id: unknown, lines: OrderLine[], address: DeliveryAddress, account: string, allowExpired = false) {
  if (typeof id !== 'string' || id.length > 12_000 || !/^[\w-]+\.[\w-]{43}$/.test(id)) return null
  const [encoded, signature] = id.split('.')
  if (!timingSafeEqual(sign(encoded), Buffer.from(signature, 'base64url'))) return null
  const data = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
    expires: number; binding: string; plan: ShippingPlan
  }
  if ((!allowExpired && Date.now() >= data.expires) || data.binding !== binding(lines, address) || data.plan.account !== account) return null
  return data.plan
}

export async function shippingOptions(pool: EasyParcelPool, config: NonNullable<ReturnType<typeof easyParcelConfig>>, lines: OrderLine[],
  units: PackingUnit[], address: DeliveryAddress, cartons: unknown[]) {
  const receiver = contact(address)
  if (!receiver) return []
  const parcels = packOrder(units, cartons)
  if (!parcels?.length || parcels.length > 10) return []
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'short' })
    .format(Date.now() + 24 * 60 * 60_000)
  const rates = await Promise.all(parcels.map(p => quotes(pool, config, { ...p, sender: config.sender, receiver }, date)))
  // Compare whole-order totals only for services that can carry every parcel.
  const plans = rates[0].flatMap<ShippingPlan>(first => {
    const selections = rates.map(list => list.find(rate => rate.service === first.service))
    if (selections.some(rate => !rate)) return []
    const chosen = parcels.map((p, i) => ({ ...p, rate: selections[i]! }))
    const amount = chosen.reduce((sum, p) => sum + Math.round(p.rate.price * 100), 0)
    if (!Number.isSafeInteger(amount) || amount < 0) return []
    return [{ account: config.account, shippingAmount: amount, deliveryTerms: 'standard', parcels: chosen }]
  }).sort((a, b) => a.shippingAmount - b.shippingAmount)
  for (const plan of plans) {
    const encoded = Buffer.from(JSON.stringify({ expires: Date.now() + 10 * 60_000, binding: binding(lines, address), plan })).toString('base64url')
    if (encoded.length <= 11_900) {
      return [{ id: `${encoded}.${sign(encoded).toString('base64url')}`, label: 'Standard delivery', amount: plan.shippingAmount, parcelCount: parcels.length }]
    }
  }
  return []
}