import { randomUUID } from 'node:crypto'
import type { Payload } from 'payload'
import type { User } from '@/payload-types'
import type { DeliveryAddress } from '@/shop/deliveryAddress'
import type { ShippingPlan } from '@/shop/shippingPlan'
import { book, contact, easyParcelConfig, prepareBooking, quotes, shipmentDetails, type ShippingDraft } from './easyparcel'
import { assignParcels } from './parcelAssignments'
import { canFulfill, orderLines } from './fulfillment'
import type { PackagedShipping, ParcelShipping, Shipping } from './shippingState'

type ShippingOrder = { id: number; amount: string; items: unknown; easy_parcel: Shipping | PackagedShipping | null;
  fulfilled_at: Date | null; delivery_address: DeliveryAddress | null; shipping_plan: ShippingPlan | null }

export const parcelMeasurements = ['weight', 'length', 'width', 'height'] as const

export function pickupEstimate(parcels: readonly (ParcelShipping | null)[]) {
  return parcels.reduce((sum, parcel) => sum + (parcel && 'estimate' in parcel &&
    typeof parcel.estimate === 'number' ? parcel.estimate : 0), 0)
}

function measurements(form: FormData, suffix = '') {
  return Object.fromEntries(parcelMeasurements.map(key => {
    const raw = form.get(`${key}${suffix}`)
    return [key, typeof raw === 'string' && /^\d{1,4}(\.\d{1,3})?$/.test(raw) ? Number(raw) : 0]
  })) as ShippingDraft['parcel']
}

function pickupDate(date: unknown): date is string {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= malaysiaDate() &&
    !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
}

export function malaysiaDate() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'short' }).format(new Date())
}

export async function shippingOrder(payload: Payload, user: User | null, id: number, mode: 'test' | 'live') {
  if (!canFulfill(user) || !Number.isInteger(id) || id <= 0 || id > 2147483647) return null
  const { rows } = await payload.db.pool.query<ShippingOrder>(`
    SELECT id, amount, items, easy_parcel, fulfilled_at, delivery_address,
      to_jsonb(orders)->'shipping_plan' AS shipping_plan FROM orders
    WHERE id = $1 AND status = 'paid' AND mode = $2 AND lower(currency) = 'myr'
  `, [id, mode])
  return rows[0] ?? null
}

async function updatePlannedShipping(
  payload: Payload, user: User, order: ShippingOrder, plan: ShippingPlan,
  config: NonNullable<ReturnType<typeof easyParcelConfig>>, form: FormData,
) {
  const current = order.easy_parcel
  if (plan.account !== config.account || (current && (current.stage !== 'packaged' ||
    current.account !== plan.account || current.parcels.length !== (current.actual ?? plan.parcels).length))) return 'account'
  const revision = current?.revision ?? ''
  if ((form.get('revision') ?? '') !== revision) return 'stale'
  const command = form.get('command')
  const parcels = current?.parcels ?? plan.parcels.map(() => null)
  const actualParcels = current?.actual ?? plan.parcels
  const unbooked = parcels.flatMap((p, i) => !p || p.stage === 'quoted' ? [i] : [])
  const savePlan = async (next: PackagedShipping) => {
    const { rowCount } = await payload.db.pool.query(`UPDATE orders SET easy_parcel = $2::jsonb, updated_at = now()
      WHERE id = $1 AND status = 'paid' AND mode = $4 AND lower(currency) = 'myr' AND fulfilled_at IS NULL
        AND easy_parcel IS NOT DISTINCT FROM $3::jsonb AND shipping_plan = $5::jsonb`,
    [order.id, JSON.stringify(next), current && JSON.stringify(current), config.mode, JSON.stringify(plan)])
    return rowCount === 1
  }
  if (command === 'quotePickup' && !order.fulfilled_at && unbooked.length) {
    const receiver = order.delivery_address && contact(order.delivery_address)
    const date = form.get('date')
    const sizes = unbooked.map(i => measurements(form, `-${i}`))
    if (!receiver || !pickupDate(date) || sizes.some(size => Object.values(size).some(n => n <= 0))) return 'invalid'
    const next = [...parcels]
    await Promise.all(unbooked.map(async (i, j) => {
      const input = { sender: config.sender, receiver, parcel: sizes[j], value: actualParcels[i].value, content: actualParcels[i].content }
      const available = await quotes(payload.db.pool, config, input, date)
      const preferred = available.find(rate => rate.service === (plan.parcels[i] ?? plan.parcels[0]).rate.service)
      next[i] = { stage: 'quoted', account: plan.account, key: randomUUID(), parcel: sizes[j],
        expires: Date.now() + 10 * 60_000, draft: { ...input, rates: plan.deliveryTerms === 'standard' || !preferred ? available : [preferred] } }
    }))
    return await savePlan({ ...current, stage: 'packaged', account: plan.account, revision: randomUUID(), pickupDate: date, parcels: next }) ? 'pickupReview' : 'stale'
  }
  if (command === 'bookPickup') {
    if (!current?.pickupDate || !pickupDate(current.pickupDate) || order.fulfilled_at || !unbooked.length) return 'stale'
    const now = Date.now()
    const next = [...parcels]
    const jobs = []
    for (const i of unbooked) {
      const quote = parcels[i]
      if (quote?.stage !== 'quoted' || quote.expires <= now) return 'stale'
      const rate = quote.draft.rates.find(r => r.service === form.get(`service-${i}`) && r.date === current.pickupDate)
      if (!rate) return 'stale'
      if (plan.deliveryTerms !== 'standard' && rate.service !== (plan.parcels[i] ?? plan.parcels[0]).rate.service &&
        form.get('deliveryChangeApproved') !== 'yes') return 'reviewRequired'
      const claim = { stage: 'submitting', account: plan.account, key: quote.key, service: rate.name,
        staff: user.id, parcel: quote.parcel, estimate: Math.round(rate.price * 100) } as const
      next[i] = claim
      jobs.push({ i, rate, quote, claim })
    }
    if (pickupEstimate(next) > plan.shippingAmount &&
      form.get('overrunApproved') !== 'yes') return 'reviewRequired'
    await prepareBooking(payload.db.pool, config)
    // Claim the reviewed set before dispatch, then record each result independently.
    if (!await savePlan({ ...current, parcels: next })) return 'stale'
    const results = await Promise.all(jobs.map(async ({ i, rate, quote, claim }) => {
      try {
        const result = await book(payload.db.pool, config, quote.draft, rate, claim.key)
        const path = ['parcels', String(i)]
        const { rowCount } = await payload.db.pool.query(`UPDATE orders
          SET easy_parcel = jsonb_set(easy_parcel, $2::text[], $3::jsonb, false), updated_at = now()
          WHERE id = $1 AND easy_parcel #> $2::text[] = $4::jsonb`,
        [order.id, path, JSON.stringify({ ...claim, stage: 'booked', result }), JSON.stringify(claim)])
        return rowCount === 1
      } catch { return false }
    }))
    return results.every(Boolean) ? 'arranged' : results.some(Boolean) ? 'partiallyBooked' : 'unconfirmed'
  }
  if (command === 'adjust') {
    if (order.fulfilled_at || current?.parcels.some(p => p?.stage === 'booked' || p?.stage === 'submitting')) return 'stale'
    const raw = form.get('assignments')
    if (typeof raw !== 'string' || raw.length > 16_384) return 'invalidPlan'
    let input: unknown
    try { input = JSON.parse(raw) } catch { return 'invalidPlan' }
    const actual = assignParcels(order.items, input)
    if (!actual) return 'invalidPlan'
    const next: PackagedShipping = { stage: 'packaged', account: plan.account, revision: randomUUID(), actual,
      parcels: actual.map(() => null) }
    return await savePlan(next) ? 'adjusted' : 'stale'
  }
  const rawIndex = form.get('parcel')
  if (typeof rawIndex !== 'string' || !/^\d+$/.test(rawIndex)) return 'invalid'
  const index = Number(rawIndex)
  const planned = (current?.actual ?? plan.parcels)[index]
  const preferred = plan.parcels[index]?.rate ?? plan.parcels[0].rate
  if (!planned) return 'invalid'
  const previous = current?.parcels[index] ?? null
  if ((previous?.key ?? '') !== form.get('quote')) return 'stale'
  if (plan.deliveryTerms === 'standard' && (command === 'quote' || command === 'book')) return 'stale'

  // Compare and replace only this slot, so simultaneous updates to different parcels are not lost.
  const save = async (expected: ParcelShipping | null, next: ParcelShipping, allowFulfilled = false) => {
    const path = ['parcels', String(index)]
    const initial: PackagedShipping | null = !current && !expected ? {
      stage: 'packaged', account: plan.account, parcels: plan.parcels.map(() => null),
    } : null
    const { rowCount } = await payload.db.pool.query(`UPDATE orders
      SET easy_parcel = jsonb_set(coalesce(easy_parcel, $8::jsonb), $2::text[], $3::jsonb, false), updated_at = now()
      WHERE id = $1 AND status = 'paid' AND mode = $4 AND lower(currency) = 'myr'
        AND ($5::boolean OR fulfilled_at IS NULL) AND shipping_plan = $6::jsonb
        AND ((easy_parcel IS NULL AND $8::jsonb IS NOT NULL) OR (
          easy_parcel->>'stage' = 'packaged' AND easy_parcel->>'account' = $9
          AND coalesce(easy_parcel->>'revision', '') = $10 AND easy_parcel #> $2::text[] = $7::jsonb
        ))`, [order.id, path, JSON.stringify(next), config.mode, allowFulfilled, JSON.stringify(plan),
      JSON.stringify(expected), initial && JSON.stringify(initial), plan.account, revision])
    return rowCount === 1
  }

  if (command === 'quote' && !current?.pickupDate && !order.fulfilled_at && (!previous || previous.stage === 'quoted')) {
    const receiver = order.delivery_address && contact(order.delivery_address)
    const parcel = measurements(form)
    const date = form.get('date')
    if (!receiver || !pickupDate(date) || Object.values(parcel).some(n => n <= 0)) return 'invalid'
    const input = { receiver, sender: config.sender, parcel, value: planned.value, content: planned.content }
    const available = await quotes(payload.db.pool, config, input, date)
    const selected = available.find(rate => rate.service === preferred.service)
    const rates = selected ? [selected] : available
    const next: ParcelShipping = { stage: 'quoted', account: plan.account, key: randomUUID(), parcel,
      expires: Date.now() + 10 * 60_000, draft: { ...input, rates } }
    return await save(previous, next) ? selected ? 'verified' : 'replacement' : 'stale'
  }

  if (command === 'book' && !current?.pickupDate && !order.fulfilled_at && previous?.stage === 'quoted' && previous.expires > Date.now()) {
    const rate = previous.draft.rates.find(r => r.service === form.get('service'))
    if (!rate || rate.date < malaysiaDate()) return 'stale'
    if (rate.service !== preferred.service && form.get('deliveryChangeApproved') !== 'yes') return 'reviewRequired'
    const pending = { stage: 'submitting', account: plan.account, key: previous.key, service: rate.name,
      staff: user.id, parcel: previous.parcel } as const
    await prepareBooking(payload.db.pool, config)
    if (!await save(previous, pending)) return 'stale'
    // Any post-claim failure leaves this parcel locked for reconciliation, not retry.
    try {
      const result = await book(payload.db.pool, config, previous.draft, rate, previous.key)
      return await save(pending, { ...pending, stage: 'booked', result }) ? 'booked' : 'unconfirmed'
    } catch { return 'unconfirmed' }
  }

  if (command === 'refresh' && previous?.stage === 'booked') {
    const result = await shipmentDetails(payload.db.pool, config, previous.result)
    return await save(previous, { ...previous, result }, true) ? 'refreshed' : 'stale'
  }
  return 'stale'
}

export async function updateShipping(payload: Payload, user: User, id: number, form: FormData) {
  const config = easyParcelConfig()
  if (!config) return 'disabled'
  const order = await shippingOrder(payload, user, id, config.mode)
  if (!order) return 'unavailable'
  if (order.shipping_plan) return updatePlannedShipping(payload, user, order, order.shipping_plan, config, form)
  const current = order.easy_parcel
  if (current?.stage === 'packaged') return 'stale'
  const command = form.get('command')
  if (command === 'quote' && !order.fulfilled_at && (!current || current.stage === 'quoted')) {
    const receiver = contact(Object.fromEntries(form))
    const parcel = measurements(form)
    const date = form.get('date')
    const value = Number(order.amount) / 100
    const content = orderLines(order.items).map(line => `${line.quantity} × ${line.name}`).join(', ').slice(0, 100)
    if (!receiver || !content || !Number.isFinite(value) || value <= 0 || Object.values(parcel).some(n => n <= 0) ||
        !pickupDate(date)) return 'invalid'
    const input = { receiver, sender: config.sender, parcel, value, content }
    const rates = await quotes(payload.db.pool, config, input, date)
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
    await prepareBooking(payload.db.pool, config)
    // Claim before dispatch. Fail closed after an uncertain write; never submit another booking for this order.
    const pending = { stage: 'submitting', account: config.account, key: current.key, service: rate.name, staff: user.id } as const
    const claim = await payload.db.pool.query(`UPDATE orders SET easy_parcel = $2::jsonb, updated_at = now()
      WHERE id = $1 AND status = 'paid' AND mode = $4 AND fulfilled_at IS NULL
        AND easy_parcel->>'stage' = 'quoted' AND easy_parcel->>'key' = $3`, [id, JSON.stringify(pending), current.key, config.mode])
    if (claim.rowCount !== 1) return 'stale'
    try {
      const booked = await book(payload.db.pool, config, current.draft, rate, current.key)
      const saved = await payload.db.pool.query(`UPDATE orders SET easy_parcel = $2::jsonb, updated_at = now()
        WHERE id = $1 AND easy_parcel->>'stage' = 'submitting' AND easy_parcel->>'key' = $3`,
      [id, JSON.stringify({ ...pending, stage: 'booked', result: booked }), current.key])
      return saved.rowCount === 1 ? 'booked' : 'unconfirmed'
    } catch {
      return 'unconfirmed'
    }
  }
  if (command === 'refresh' && current?.stage === 'booked' && current.account === config.account) {
    const result = await shipmentDetails(payload.db.pool, config, current.result)
    const saved = await payload.db.pool.query(`UPDATE orders SET easy_parcel = $2::jsonb, updated_at = now()
      WHERE id = $1 AND easy_parcel = $3::jsonb`, [id, JSON.stringify({ ...current, result }), JSON.stringify(current)])
    return saved.rowCount === 1 ? 'refreshed' : 'stale'
  }
  return 'stale'
}