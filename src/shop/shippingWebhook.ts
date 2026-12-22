import type { Payload } from 'payload'
import type { Shipment } from '@/staff/easyparcel'
import { shipmentLabelUrl, shipmentStatusByCode, type TrackingEvent } from '@/staff/shippingState'

const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : {}
const identifier = (value: unknown) => typeof value === 'string' && /^[\w-]{1,64}$/.test(value) ? value : ''
const status = (value: unknown) => typeof value === 'number' ? shipmentStatusByCode[value] : undefined

function eventTime(value: unknown) {
  // The webhook's unzoned event_date is Malaysia time, not server time.
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) return ''
  const time = Date.parse(value.replace(' ', 'T') + '+08:00')
  return Number.isFinite(time) ? new Date(time).toISOString() : ''
}

export function parseShippingEvent(input: unknown) {
  const row = record(input)
  const topic = row.topic
  if (topic !== 'shipment.status.update' && topic !== 'shipment.tracking.update' && topic !== 'shipment.awb.update') return null
  const shipment = identifier(row.shipment_number)
  const awb = identifier(row.awb_number)
  if (!shipment || (row.awb_number != null && !awb)) return null
  if (topic === 'shipment.awb.update') {
    if (!awb) return null
    return { shipment, awb, labelUrl: shipmentLabelUrl(row.awb_url) ?? undefined }
  }
  const tracking = topic === 'shipment.tracking.update'
  const orderInfo = record(row.order_info)
  const order = identifier(orderInfo.order_number)
  const accountId = orderInfo.account_id
  const account = typeof accountId === 'number' && Number.isSafeInteger(accountId) ? String(accountId) : accountId
  if (tracking && (!order || typeof account !== 'string' || !/^\d+$/.test(account))) return null
  const at = eventTime(row.event_date)
  const phase = status(tracking ? row.latest_shipment_status_code : row.shipment_status_code)
  if (!at || !phase) return null
  const events: TrackingEvent[] = Object.values(record(row.status_log)).slice(0, 25).flatMap(entry => {
    const data = record(entry), when = eventTime(data.event_date), name = status(data.shipment_status_code)
    return when && when <= at && name ? [{ at: when, status: name }] : []
  })
  return { shipment, awb, order: order || undefined, account: typeof account === 'string' ? account : undefined, at, status: phase, events }
}

type Event = NonNullable<ReturnType<typeof parseShippingEvent>>
type Config = { account: string; mode: 'test' | 'live' }
type Booked = { stage: 'booked'; account: string; result: Shipment }

export async function applyShippingEvent(payload: Payload, config: Config, event: Event, id: string) {
  if (event.account && event.account !== config.account) return true
  const match = { stage: 'booked', account: config.account, result: { shipment: event.shipment, ...(event.order && { order: event.order }) } }
  const client = await payload.db.pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query<{ id: number; easy_parcel: Booked | { stage: 'packaged'; parcels: (Booked | null)[] } }>(`
      SELECT id, easy_parcel FROM orders
      WHERE status = 'paid' AND mode = $1 AND lower(currency) = 'myr' AND easy_parcel->>'account' = $2
        AND (easy_parcel @> $3::jsonb OR easy_parcel @> $4::jsonb)
      ORDER BY id LIMIT 2 FOR UPDATE`, [config.mode, config.account, match, { stage: 'packaged', parcels: [match] }])
    const row = rows[0]
    let found = false
    if (rows.length === 1) {
      const state = row.easy_parcel
      const parcels = state.stage === 'packaged' ? state.parcels : [state]
      const matches = parcels.flatMap((parcel, index) => parcel?.stage === 'booked' && parcel.account === config.account &&
        parcel.result.shipment === event.shipment && (!event.order || event.order === parcel.result.order) ? [index] : [])
      if (matches.length === 1) {
        found = true
        const index = matches[0], current = parcels[index]!.result
        if (!current.webhookIds?.includes(id) && (!event.at || !event.awb || !current.awb || current.awb === event.awb) &&
          (!event.at || !current.statusAt || event.at > current.statusAt)) {
          const result: Shipment = { ...current, awb: event.awb || current.awb, webhookIds: [id, ...(current.webhookIds ?? [])].slice(0, 32) }
          if (result.awb !== current.awb) delete result.labelUrl
          if (event.labelUrl) result.labelUrl = event.labelUrl
          if (event.at && event.status) {
            result.status = event.status
            result.statusAt = event.at
            const events = [{ at: event.at, status: event.status }, ...(event.events ?? []), ...(current.events ?? [])]
            result.events = [...new Map(events.map(item => [`${item.at}:${item.status}`, item])).values()]
              .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 25)
          }
          await client.query(`UPDATE orders SET easy_parcel = jsonb_set(easy_parcel, $2::text[], $3::jsonb, false) WHERE id = $1`,
            [row.id, state.stage === 'packaged' ? ['parcels', String(index), 'result'] : ['result'], result])
        }
      }
    }
    await client.query('COMMIT')
    return found
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
