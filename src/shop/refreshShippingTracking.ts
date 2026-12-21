import type { Payload } from 'payload'
import { easyParcelConfig, shipmentDetails, shipmentTracking, type Shipment } from '@/staff/easyparcel'
import { shipmentStatuses, type Shipping } from '@/staff/shippingState'

type Booked = Extract<Shipping, { stage: 'booked' }>
type Candidate = { id: number; path: string[]; parcel: Booked }
const terminal = [...shipmentStatuses.delivered, 'cancel', 'cancelled', 'returned']

export async function refreshShippingTracking(payload: Payload) {
  const config = easyParcelConfig()
  if (!config) return { checked: 0, failed: 0 }
  const pool = payload.db.pool
  const now = new Date().toISOString()
  const cutoff = new Date(Date.now() - 15 * 60_000).toISOString()
  // Oldest attempts first. Only the scheduler reaches this path; cap provider calls per run.
  const { rows } = await pool.query<Candidate>(`SELECT o.id, p.path, p.parcel FROM orders o
    CROSS JOIN LATERAL (
      SELECT ARRAY['parcels', (n - 1)::text] AS path, parcel
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o.easy_parcel->'parcels') = 'array'
        THEN o.easy_parcel->'parcels' ELSE '[]'::jsonb END) WITH ORDINALITY AS slots(parcel, n)
      WHERE o.easy_parcel->>'stage' = 'packaged'
      UNION ALL
      SELECT ARRAY[]::text[], o.easy_parcel WHERE o.easy_parcel->>'stage' = 'booked'
    ) p
    WHERE o.status = 'paid' AND o.mode = $1 AND lower(o.currency) = 'myr' AND o.easy_parcel->>'account' = $2
      AND p.parcel->>'stage' = 'booked' AND p.parcel->>'account' = $2
      AND p.parcel#>>'{result,order}' ~ '^[a-zA-Z0-9_-]{1,64}$' AND p.parcel#>>'{result,shipment}' ~ '^[a-zA-Z0-9_-]{1,64}$'
      AND coalesce(p.parcel#>>'{result,trackingAttemptedAt}', '') <= $3
      AND (NOT (coalesce(lower(trim(p.parcel#>>'{result,status}')), '') = ANY($4::text[]))
        OR p.parcel#>>'{result,courier}' IS NULL
        OR p.parcel#>>'{result,trackingConfirmed}' IS DISTINCT FROM 'true')
    ORDER BY coalesce(p.parcel#>>'{result,trackingAttemptedAt}', ''), o.id, p.path LIMIT 10`,
  [config.mode, config.account, cutoff, terminal])

  // Compare-and-set just the result of this exact booked parcel, preserving concurrent sibling edits.
  const save = async ({ id, path, parcel }: Candidate, result: Shipment) => {
    const { rowCount } = await pool.query(`UPDATE orders SET easy_parcel = jsonb_set(easy_parcel, $2::text[] || ARRAY['result'], $3::jsonb, false)
      WHERE id = $1 AND easy_parcel #> $2::text[] = $4::jsonb AND status = 'paid' AND mode = $5
        AND lower(currency) = 'myr' AND easy_parcel->>'account' = $6`,
    [id, path, JSON.stringify(result), JSON.stringify(parcel), config.mode, config.account])
    return rowCount === 1
  }
  const claimed = (await Promise.all(rows.map(async row => {
    const result = { ...row.parcel.result, trackingAttemptedAt: now }
    return await save(row, result) ? { ...row, parcel: { ...row.parcel, result } } : null
  }))).filter(row => row !== null)
  let failed = 0
  const details = await Promise.all(claimed.map(async ({ parcel: { result } }) => {
    if (result.awb && result.labelUrl && result.courier) return result
    try {
      return await shipmentDetails(config, result)
    } catch {
      failed++
      return result
    }
  }))
  let results = details
  try {
    results = await shipmentTracking(config, details)
  } catch {
    failed++
  }
  await Promise.all(claimed.map((row, index) => results[index] === row.parcel.result ? null : save(row, results[index])))
  return { checked: claimed.length, failed }
}
