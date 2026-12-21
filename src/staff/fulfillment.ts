import type { Payload } from 'payload'

import { isStaff } from '@/collections/Staff'
import type { User } from '@/payload-types'
import { easyParcelConfig } from './easyparcel'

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

export async function fulfillOrder(payload: Payload, user: User, id: number) {
  if (!canFulfill(user) || !Number.isSafeInteger(id) || id <= 0 || id > 2147483647) return false
  const mode = easyParcelConfig()?.mode ?? 'test'
  const { rowCount } = await payload.db.pool.query(`
    UPDATE orders
    SET fulfilled_at = now(), fulfilled_by_id = $1, updated_at = now(),
      easy_parcel = CASE WHEN easy_parcel->>'stage' = 'quoted' THEN NULL ELSE easy_parcel END
    WHERE id = $2 AND mode = $3 AND status = 'paid' AND fulfilled_at IS NULL
      AND (easy_parcel->>'stage') IS DISTINCT FROM 'submitting'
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
