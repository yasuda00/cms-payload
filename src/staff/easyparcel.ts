import { parseDeliveryAddress } from '@/shop/deliveryAddress'
import { shipmentLabelUrl, shipmentStatusByCode, type TrackingEvent } from './shippingState'

type Contact = NonNullable<ReturnType<typeof contact>>
export function contact(fields: Record<string, unknown>) {
  const parsed = parseDeliveryAddress(fields)
  if (!parsed) return null
  const { name, phone, address, address2, city, postcode, state } = parsed
  return { name, phone_number: phone, phone_number_country_code: 'MY', address_1: address,
    ...(address2 && { address_2: address2 }), city, postcode, subdivision_code: state, country_code: 'MY' }
}

export function easyParcelConfig() {
  const { EASYPARCEL_MODE: mode = 'test', VERCEL_ENV, EASYPARCEL_ENABLE_PRODUCTION } = process.env
  if (mode !== 'test' && mode !== 'live') return null
  if (mode === 'live' ? VERCEL_ENV !== 'production' :
    VERCEL_ENV === 'production' && EASYPARCEL_ENABLE_PRODUCTION !== 'true') return null
  const prefix = mode === 'live' ? 'EASYPARCEL_LIVE' : 'EASYPARCEL_SANDBOX'
  const token = process.env[`${prefix}_TOKEN`], account = process.env[`${prefix}_ACCOUNT_ID`],
    senderJson = process.env[`${prefix}_SENDER`]
  if (mode === 'live' && (account === process.env.EASYPARCEL_SANDBOX_ACCOUNT_ID ||
    token?.trim() === process.env.EASYPARCEL_SANDBOX_TOKEN?.trim())) return null
  if (!token?.trim() || !account || !/^\d+$/.test(account) || !senderJson) return null
  try {
    const sender = contact(JSON.parse(senderJson))
    return sender ? { mode: mode === 'live' ? 'live' as const : 'test' as const, token: token.trim(), account, sender } : null
  } catch { return null }
}

type Config = NonNullable<ReturnType<typeof easyParcelConfig>>
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : {}
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const label = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 120) : ''
const identifier = (value: unknown) => typeof value === 'string' && /^[\w-]{1,64}$/.test(value) ? value : ''
const money = (value: unknown) => (typeof value === 'number' || typeof value === 'string') && /^\d+(\.\d{1,2})?$/.test(String(value)) && Number.isFinite(Number(value)) ? Number(value) : null

type Operation = 'quotations' | 'submit_orders' | 'details' | 'tracking_status'

export class EasyParcelRequestError extends Error {
  constructor(readonly operation: Operation,
    readonly kind: 'timeout' | 'network' | 'http' | 'invalid_json' | 'api' | 'invalid_response' | 'quote_rejected',
    readonly httpStatus?: number, readonly apiStatus?: number) {
    super('EasyParcel request failed')
  }
}

async function request(config: Config, operation: Operation, body: object, key?: string) {
  const res = await fetch(`https://api.easyparcel.com/open_api/2026-12/shipment/${operation}`, {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.token}`,
      'X-Account-Id': config.account, ...(key && { 'Idempotency-Key': key }) },
    body: JSON.stringify(body),
  }).catch((cause: unknown) => {
    throw new EasyParcelRequestError(operation, cause instanceof Error && cause.name === 'TimeoutError' ? 'timeout' : 'network')
  })
  if (!res.ok) throw new EasyParcelRequestError(operation, 'http', res.status)
  const envelope = record(await res.json().catch((cause: unknown) => {
    throw new EasyParcelRequestError(operation, cause instanceof Error &&
      (cause.name === 'TimeoutError' || cause.name === 'AbortError') ? 'timeout' : 'invalid_json', res.status)
  }))
  const rows = operation === 'tracking_status' ? record(envelope.data).results : envelope.data
  const code = envelope.status_code
  if (code !== 200 || !Array.isArray(rows)) {
    const apiStatus = typeof code === 'number' && Number.isInteger(code) && code >= 100 && code <= 599 ? code : undefined
    throw new EasyParcelRequestError(operation, apiStatus && apiStatus !== 200 ? 'api' : 'invalid_response', res.status, apiStatus)
  }
  return rows as unknown[]
}

export type Parcel = { weight: number; width: number; length: number; height: number }
export type Rate = { service: string; name: string; price: number; date: string }
export type Shipment = {
  order: string; shipment: string; awb: string; status: string
  labelUrl?: string; courier?: string; events?: TrackingEvent[]; trackingAttemptedAt?: string; trackingConfirmed?: boolean
}
export type ShippingDraft = { sender: Contact; receiver: Contact; parcel: Parcel; value: number; content: string; rates: Rate[] }

export async function quotes(config: Config, draft: Omit<ShippingDraft, 'rates'>, date: string): Promise<Rate[]> {
  const route = ({ postcode, subdivision_code, country_code }: Contact) => ({ postcode, subdivision_code, country: country_code })
  const [result] = await request(config, 'quotations', { auto_apply_coupon: false, shipment: [{
    sender: route(draft.sender), receiver: route(draft.receiver), ...draft.parcel,
    parcel_value: draft.value, parcel_value_currency_code: 'MYR',
  }] })
  if (record(result).status !== 'success' || !Array.isArray(record(result).quotations)) {
    throw new EasyParcelRequestError('quotations', 'quote_rejected')
  }
  const rates = new Map<string, Rate>()
  for (const entry of list(record(result).quotations)) {
    const { courier, pricing } = record(entry)
    const c = record(courier), p = record(pricing)
    const service = identifier(c.service_id), name = label(c.service_name), price = money(p.total_amount)
    // One parcel, door-to-door pickup only. Exclude rates requiring drop-off/pickup points or external courier billing.
    if (!service || !name || price === null || p.currency !== 'MYR' || money(p.seller_payable_amount) !== price ||
        c.is_pickup !== true || c.is_dropoff !== false || c.is_deliver_to_point === true ||
        !Array.isArray(c.unavailable_collection_dates) || c.unavailable_collection_dates.includes(date)) continue
    const rate = { service, name, price, date }
    if (!rates.has(service) || rates.get(service)!.price > price) rates.set(service, rate)
  }
  return [...rates.values()].sort((a, b) => a.price - b.price)
}

export async function book(config: Config, draft: ShippingDraft, rate: Rate, key: string): Promise<Shipment> {
  const [entry] = await request(config, 'submit_orders', { auto_apply_coupon: false, shipment: [{
    reference: key, service_id: rate.service, collection_date: rate.date,
    sender: draft.sender, receiver: draft.receiver, ...draft.parcel,
    item: [{ ...draft.parcel, content: draft.content, value: draft.value, currency_code: 'MYR', quantity: 1 }],
    feature: { email_tracking: false, whatsapp_tracking: false, sms_tracking: false },
  }] }, key)
  const [item] = list(record(entry).shipments)
  const shipment = identifier(record(item).shipment_number), order = identifier(record(record(entry).order_details).order_number)
  if (record(item).status !== 'success' || !shipment || !order) throw new Error('EasyParcel booking unconfirmed')
  const awb = identifier(record(item).awb_number), labelUrl = shipmentLabelUrl(record(item).awb_url)
  return { order, shipment, awb, status: '', ...(labelUrl && { labelUrl }) }
}

const statusByCode = (code: unknown) => typeof code === 'number' ? shipmentStatusByCode[code] : undefined

export async function shipmentDetails(config: Config, current: Shipment): Promise<Shipment> {
  const [entry] = await request(config, 'details', { shipment_number: current.shipment })
  const row = record(entry), detail = record(row.shipment_details)
  if (row.shipment_number !== current.shipment || row.order_number !== current.order || !Object.keys(detail).length) {
    throw new Error('EasyParcel shipment mismatch')
  }
  const awb = identifier(detail.awb_number) || current.awb
  const changedAwb = Boolean(current.awb && awb !== current.awb)
  const result = { ...current, awb }
  if (changedAwb) {
    delete result.events
    delete result.labelUrl
    delete result.trackingConfirmed
  }
  const labelUrl = shipmentLabelUrl(detail.awb_url)
  const courier = label(record(row.courier).courier_name)
  if (labelUrl) result.labelUrl = labelUrl
  if (courier) result.courier = courier
  if (!result.trackingConfirmed) result.status = statusByCode(detail.shipment_status_code) || label(detail.shipment_status) || (changedAwb ? '' : current.status)
  return result
}

export async function shipmentTracking(config: Config, shipments: Shipment[]) {
  const awbs = [...new Set(shipments.map(shipment => identifier(shipment.awb)).filter(Boolean))]
  if (!awbs.length) return shipments
  if (awbs.length > 50) throw new Error('EasyParcel tracking batch too large')
  const rows = (await request(config, 'tracking_status', { awb_numbers: awbs })).map(record)
  return shipments.map(current => {
    const row = rows.find(row => row.status === 'success' && row.awb_number === current.awb &&
      row.shipment_number === current.shipment && row.order_number === current.order)
    if (!row) return current
    // Keep only documented milestones and timestamps, not free-form courier text or location.
    const events = list(row.status_log).slice(0, 25).flatMap(entry => {
      const event = record(entry), status = statusByCode(event.shipment_status_code)
      const date = label(event.event_date).replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/, '$1T$2Z')
      const time = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(date) ? Date.parse(date) : NaN
      return status && Number.isFinite(time) ? [{ status, at: new Date(time).toISOString() }] : []
    })
    const status = statusByCode(row.latest_shipment_status_code) || label(row.latest_tracking_status)
    return status ? { ...current, status, trackingConfirmed: true, ...(events.length && { events }) } : current
  })
}
