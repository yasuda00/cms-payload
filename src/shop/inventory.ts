import { isDeepStrictEqual } from 'node:util'
import type { Payload } from 'payload'
import type { DeliveryAddress } from './deliveryAddress'
import type { ShippingPlan } from './shippingPlan'

export type OrderLine = { productId: number; variantId: string | null; name: string; quantity: number; unitAmount: number; currency: string }

type Client = Pick<Payload['db']['pool'], 'query'>
type Order = {
  id: number; status: 'pending' | 'paid' | 'expired'; items: OrderLine[]; amount: string;
  stripe_session: string | null; chip_purchase_id: string | null; checkout_expires_at: Date | null;
  delivery_address: DeliveryAddress | null;
  shipping_plan: ShippingPlan | null;
}

async function transaction<T>(payload: Payload, work: (db: Client) => Promise<T>) {
  const db = await payload.db.pool.connect()
  let discard = false
  try {
    await db.query('BEGIN')
    const result = await work(db)
    await db.query('COMMIT')
    return result
  } catch (error) {
    try { await db.query('ROLLBACK') } catch { discard = true }
    throw error
  } finally { db.release(discard) }
}

export class InventoryUnavailable extends Error {}

export async function reserveOrder(payload: Payload, input: {
  attempt: string; provider: 'stripe' | 'chip'; mode: 'test' | 'live'; amount: number; currency: string;
  lines: OrderLine[]; expiresAt: Date; deliveryAddress: DeliveryAddress | null;
  shippingPlan?: ShippingPlan; shippingQuoteExpired?: boolean;
}) {
  const { attempt, provider, mode, amount, currency, lines, expiresAt, deliveryAddress, shippingPlan, shippingQuoteExpired } = input
  const key = `${provider}-${mode}-${attempt}`
  return transaction(payload, async db => {
    const inserted = shippingQuoteExpired ? null : await db.query<Order>(`
      INSERT INTO orders (provider, mode, status, amount, currency, items, checkout_attempt, checkout_expires_at, chip_reference, delivery_address${shippingPlan ? ', shipping_plan, tracking_token' : ''})
      VALUES ($1, $2, 'pending', $3, $4, $5, $6, $7, $8, $9${shippingPlan ? ', $10, gen_random_uuid()' : ''})
      ON CONFLICT DO NOTHING RETURNING *
    `, [provider, mode, amount, currency, JSON.stringify(lines), key, expiresAt, provider === 'chip' ? `shop-${attempt}` : null,
      deliveryAddress && JSON.stringify(deliveryAddress), ...(shippingPlan ? [JSON.stringify(shippingPlan)] : [])])
    const order = inserted?.rows[0]
    if (!order) {
      const { rows: [existing] } = await db.query<Order>(`
        SELECT * FROM orders WHERE checkout_attempt = $1 OR chip_reference = $2
      `, [key, provider === 'chip' ? `shop-${attempt}` : null])
      if (!existing) {
        if (shippingQuoteExpired) return { quoteExpired: true as const }
        throw new Error('Checkout attempt disappeared')
      }
      return existing.status !== 'expired' && (!isDeepStrictEqual(existing.items, lines) || Number(existing.amount) !== amount ||
          !isDeepStrictEqual(existing.shipping_plan ?? null, shippingPlan ?? null))
        ? { conflict: true as const } : { order: existing, created: false as const,
          addressChanged: !isDeepStrictEqual(existing.delivery_address, deliveryAddress) }
    }

    const products = [...new Set(lines.map(line => line.productId))]
    const locked = await db.query(`
      SELECT id FROM products WHERE id = ANY($1::integer[]) AND status = 'published' ORDER BY id FOR UPDATE
    `, [products])
    if (locked.rowCount !== products.length) throw new InventoryUnavailable()
    // Lock every requested variant before summing holds. The order of locks is also used at settlement.
    const tracked = lines.filter(line => line.variantId !== null)
    const untracked = lines.filter(line => line.variantId === null).map(line => line.productId)
    if (untracked.length && (await db.query(`
      SELECT 1 FROM products_variants WHERE _parent_id = ANY($1::integer[]) LIMIT 1
    `, [untracked])).rowCount) throw new InventoryUnavailable()
    await db.query(`SELECT id FROM products_variants WHERE id = ANY($1::varchar[]) ORDER BY id FOR UPDATE`,
      [tracked.map(line => line.variantId)])
    for (const line of tracked) {
      const held = await db.query(`
        INSERT INTO inventory_reservations (order_id, variant_id, quantity)
        SELECT $1, v.id, $4::integer FROM products_variants v
        WHERE v.id = $2 AND v._parent_id = $3 AND v.inventory >= $4::integer +
          (SELECT COALESCE(sum(r.quantity), 0) FROM inventory_reservations r WHERE r.variant_id = v.id)
      `, [order.id, line.variantId, line.productId, line.quantity])
      if (held.rowCount !== 1) throw new InventoryUnavailable()
    }
    return { order, created: true as const, addressChanged: false }
  })
}

export async function attachCheckout(payload: Payload, id: number, provider: 'stripe' | 'chip', providerId: string) {
  const column = provider === 'stripe' ? 'stripe_session' : 'chip_purchase_id'
  const { rowCount } = await payload.db.pool.query(`
    UPDATE orders SET ${column} = $2, updated_at = now()
    WHERE id = $1 AND status = 'pending' AND ${column} IS NULL AND checkout_expires_at > now()
  `, [id, providerId])
  return rowCount === 1
}

export async function settleOrder(payload: Payload, id: number, status: 'paid' | 'expired', unattached = false) {
  return transaction(payload, async db => {
    // Do not release an unattached attempt if a concurrent creator attached a payable session.
    const { rowCount } = await db.query(`
      UPDATE orders SET status = $2, updated_at = now() WHERE id = $1 AND status = 'pending'
        AND (NOT $3::boolean OR (stripe_session IS NULL AND chip_purchase_id IS NULL AND checkout_expires_at <= now()))
    `, [id, status, unattached])
    if (!rowCount) return false
    await db.query(`
      SELECT v.id FROM products_variants v JOIN inventory_reservations r ON r.variant_id = v.id
      WHERE r.order_id = $1 ORDER BY v.id FOR UPDATE OF v
    `, [id])
    const { rows } = await db.query<{ variant_id: string; quantity: number }>(`
      DELETE FROM inventory_reservations WHERE order_id = $1 RETURNING variant_id, quantity
    `, [id])
    if (status === 'paid') {
      for (const row of rows) {
        const updated = await db.query(`UPDATE products_variants SET inventory = inventory - $2 WHERE id = $1 AND inventory >= $2`,
          [row.variant_id, row.quantity])
        if (updated.rowCount !== 1) throw new Error('Reserved inventory is missing')
      }
    }
    return true
  })
}
