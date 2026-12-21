import { randomUUID } from 'node:crypto'
import type { Payload } from 'payload'
import type { User } from '@/payload-types'
import type { DeliveryAddress } from '@/shop/deliveryAddress'
import { book, contact, easyParcelConfig, quotes, shipmentDetails, type Shipment, type ShippingDraft } from './easyparcel'
import { canFulfill, orderLines } from './fulfillment'

type Shipping = { account: string; key: string } & (
  { stage: 'quoted'; expires: number; draft: ShippingDraft } |
  { stage: 'submitting'; service: string; staff: number } |
  { stage: 'booked'; service: string; staff: number; result: Shipment }
)
type ShippingOrder = { id: number; amount: string; items: unknown; easy_parcel: Shipping | null; fulfilled_at: Date | null;
  delivery_address: DeliveryAddress | null }

export function malaysiaDate() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'short' }).format(new Date())
}

export async function shippingOrder(payload: Payload, user: User | null, id: number, mode: 'test' | 'live') {
  if (!canFulfill(user) || !Number.isInteger(id) || id <= 0 || id > 2147483647) return null
  const { rows } = await payload.db.pool.query<ShippingOrder>(`
    SELECT id, amount, items, easy_parcel, fulfilled_at, delivery_address FROM orders
    WHERE id = $1 AND status = 'paid' AND mode = $2 AND lower(currency) = 'myr'
  `, [id, mode])
  return rows[0] ?? null
}

export async function updateShipping(payload: Payload, user: User, id: number, form: FormData) {
  const config = easyParcelConfig()
  if (!config) return 'disabled'
  const order = await shippingOrder(payload, user, id, config.mode)
  if (!order) return 'unavailable'
  const current = order.easy_parcel
  const command = form.get('command')
  if (command === 'quote' && !order.fulfilled_at && (!current || current.stage === 'quoted')) {
    const receiver = contact(Object.fromEntries(form))
    const parcel = Object.fromEntries(['weight', 'width', 'length', 'height'].map(key => {
      const raw = form.get(key)
      return [key, typeof raw === 'string' && /^\d{1,4}(\.\d{1,2})?$/.test(raw) ? Number(raw) : 0]
    })) as ShippingDraft['parcel']
    const date = form.get('date')
    const value = Number(order.amount) / 100
    const content = orderLines(order.items).map(line => `${line.quantity} × ${line.name}`).join(', ').slice(0, 100)
    if (!receiver || !content || !Number.isFinite(value) || value <= 0 || Object.values(parcel).some(n => n <= 0) ||
        typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < malaysiaDate() ||
        Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return 'invalid'
    const input = { receiver, sender: config.sender, parcel, value, content }
    const rates = await quotes(config, input, date)
    const next: Shipping = { stage: 'quoted', account: config.account, key: randomUUID(),
      expires: Date.now() + 10 * 60_000, draft: { ...input, rates } }
    const result = await payload.db.pool.query(`UPDATE orders SET easy_parcel = $2::jsonb, updated_at = now()
      WHERE id = $1 AND status = 'paid' AND mode = $4 AND fulfilled_at IS NULL
        AND easy_parcel IS NOT DISTINCT FROM $3::jsonb`, [id, JSON.stringify(next), current && JSON.stringify(current), config.mode])
    return result.rowCount === 1 ? 'quoted' : 'stale'
  }
  if (command === 'book' && !order.fulfilled_at && current?.stage === 'quoted' && current.account === config.account &&
      current.key === form.get('quote') && current.expires > Date.now()) {
    const rate = current.draft.rates.find(r => r.service === form.get('service'))
    if (!rate || rate.date < malaysiaDate()) return 'stale'
    // Claim before dispatch. Fail closed after an uncertain write; never submit another booking for this order.
    const pending = { stage: 'submitting', account: config.account, key: current.key, service: rate.name, staff: user.id } as const
    const claim = await payload.db.pool.query(`UPDATE orders SET easy_parcel = $2::jsonb, updated_at = now()
      WHERE id = $1 AND status = 'paid' AND mode = $4 AND fulfilled_at IS NULL
        AND easy_parcel->>'stage' = 'quoted' AND easy_parcel->>'key' = $3`, [id, JSON.stringify(pending), current.key, config.mode])
    if (claim.rowCount !== 1) return 'stale'
    try {
      const booked = await book(config, current.draft, rate, current.key)
      const saved = await payload.db.pool.query(`UPDATE orders SET easy_parcel = $2::jsonb, updated_at = now()
        WHERE id = $1 AND easy_parcel->>'stage' = 'submitting' AND easy_parcel->>'key' = $3`,
      [id, JSON.stringify({ ...pending, stage: 'booked', result: booked }), current.key])
      return saved.rowCount === 1 ? 'booked' : 'unconfirmed'
    } catch {
      return 'unconfirmed'
    }
  }
  if (command === 'refresh' && current?.stage === 'booked' && current.account === config.account) {
    const result = await shipmentDetails(config, current.result)
    const saved = await payload.db.pool.query(`UPDATE orders SET easy_parcel = $2::jsonb, updated_at = now()
      WHERE id = $1 AND easy_parcel = $3::jsonb`, [id, JSON.stringify({ ...current, result }), JSON.stringify(current)])
    return saved.rowCount === 1 ? 'refreshed' : 'stale'
  }
  return 'stale'
}
