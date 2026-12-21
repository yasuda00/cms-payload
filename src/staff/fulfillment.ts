import type { Payload } from 'payload'

import { isStaff } from '@/collections/Staff'
import type { User } from '@/payload-types'
import { easyParcelConfig } from './easyparcel'
import { shipmentStatuses } from './shippingState'

const handedOff = [...shipmentStatuses.collected, ...shipmentStatuses.inTransit, ...shipmentStatuses.delivered]

export function canFulfill(user?: User | null) {
  return isStaff(user) && (user.roles.includes('platform-admin') ||
    Boolean(user.departments?.includes('Store Operations')))
}

export async function fulfillmentQueue(payload: Payload, user: User, page: number) {
  if (!canFulfill(user)) return null
  // Raw orders remain admin-only; the staff queue reads only the fields needed for fulfillment.
  const mode = easyParcelConfig()?.mode ?? 'test'
  return payload.find({
    collection: 'orders', overrideAccess: true, depth: 0,
    where: { status: { equals: 'paid' }, mode: { equals: mode }, fulfilledAt: { exists: false } },
    select: { provider: true, items: true, currency: true }, sort: ['createdAt', 'id'], limit: 10, page,
  })
}

export const shippingQueues = { pack: 'To Pack', pickup: 'Ready for Pickup', attention: 'Needs Attention' } as const
export type ShippingQueue = keyof typeof shippingQueues

export async function shippingQueue(payload: Payload, user: User, mode: 'test' | 'live', queue: ShippingQueue, page: number) {
  if (!canFulfill(user)) return null
  const { rows } = await payload.db.pool.query<{ id: number; provider: string; items: unknown; planned: boolean; currency: string }>(`
    SELECT id, provider, items, currency, to_jsonb(orders)->>'shipping_plan' IS NOT NULL AS planned FROM orders
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN easy_parcel->>'stage' = 'packaged' AND jsonb_typeof(easy_parcel->'parcels') = 'array'
          THEN easy_parcel->'parcels'
        ELSE jsonb_build_array(easy_parcel)
      END AS parcels
    ) AS shipping
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN bool_or(parcel->>'stage' = 'submitting') THEN 'attention'
        WHEN bool_or(parcel->>'stage' = 'booked' AND lower(btrim(parcel#>>'{result,status}')) = ANY($4::text[])) THEN 'attention'
        WHEN bool_and(coalesce(parcel->>'stage' = 'booked', false)) THEN CASE
          WHEN bool_and(coalesce(lower(btrim(parcel#>>'{result,status}')) = ANY($5::text[]), false)) THEN NULL
          ELSE 'pickup' END
        WHEN fulfilled_at IS NULL THEN 'pack'
      END AS queue
      FROM jsonb_array_elements(shipping.parcels) AS p(parcel)
    ) AS work
    WHERE status = 'paid' AND mode = $1 AND work.queue = $2
    ORDER BY created_at, id LIMIT 11 OFFSET $3
  `, [mode, queue, (page - 1) * 10, shipmentStatuses.exception, handedOff])
  return { docs: rows.slice(0, 10), hasNext: rows.length > 10 }
}

export async function fulfillOrder(payload: Payload, user: User, id: number) {
  if (!canFulfill(user) || !Number.isSafeInteger(id) || id <= 0 || id > 2147483647) return false
  const mode = easyParcelConfig()?.mode ?? 'test'
  const { rowCount } = await payload.db.pool.query(`
    UPDATE orders
    SET fulfilled_at = now(), fulfilled_by_id = $1, updated_at = now(),
      easy_parcel = CASE WHEN easy_parcel->>'stage' = 'quoted' THEN NULL ELSE easy_parcel END
    WHERE id = $2 AND mode = $3 AND status = 'paid' AND fulfilled_at IS NULL
      AND (easy_parcel->>'stage') IS DISTINCT FROM 'submitting'
      AND CASE
        WHEN to_jsonb(orders)->>'shipping_plan' IS NULL THEN (easy_parcel->>'stage') IS DISTINCT FROM 'packaged'
        WHEN easy_parcel->>'stage' = 'packaged'
          AND easy_parcel->>'account' = to_jsonb(orders)#>>'{shipping_plan,account}'
          AND jsonb_typeof(easy_parcel->'parcels') = 'array'
          AND jsonb_typeof(to_jsonb(orders)#>'{shipping_plan,parcels}') = 'array'
        THEN jsonb_array_length(easy_parcel->'parcels') > 0
          AND jsonb_array_length(easy_parcel->'parcels') = jsonb_array_length(coalesce(easy_parcel->'actual', to_jsonb(orders)#>'{shipping_plan,parcels}'))
          AND NOT EXISTS (
            SELECT FROM jsonb_array_elements(easy_parcel->'parcels') AS p(parcel)
            WHERE parcel->>'stage' IS DISTINCT FROM 'booked'
              OR parcel->>'account' IS DISTINCT FROM easy_parcel->>'account'
              OR coalesce(parcel#>>'{result,order}', '') = ''
              OR coalesce(parcel#>>'{result,shipment}', '') = ''
          )
        ELSE false
      END
  `, [user.id, id, mode])
  return rowCount === 1
}

export function orderLines(items: unknown) {
  if (!Array.isArray(items)) return []
  return items.flatMap((item: unknown) => {
    if (!item || typeof item !== 'object' || !('name' in item) || !('quantity' in item)) return []
    const { name, quantity } = item
    return typeof name === 'string' && name.trim() && typeof quantity === 'number' &&
      Number.isSafeInteger(quantity) && quantity > 0 ? [{ name, quantity }] : []
  })
}