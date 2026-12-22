import { parseDeliveryAddress } from '@/shop/deliveryAddress'
import { shipmentLabelUrl, shipmentStatusByCode, type TrackingEvent } from './shippingState'
import { easyParcelAccessToken, EasyParcelOAuthError, type EasyParcelPool } from './easyparcelOAuth'

type Contact = NonNullable<ReturnType<typeof contact>>
export function contact(fields: Record<string, unknown>) {
  const parsed = parseDeliveryAddress(fields)
  if (!parsed) return null
  const { name, phone, address, address2, city, postcode, state } = parsed
  return { name, phone_number: phone, phone_number_country_code: 'MY', address_1: address,
    ...(address2 && { address_2: address2 }), city, postcode, subdivision_code: state, country_code: 'MY' }
}

export function easyParcelAccount() {
  const { EASYPARCEL_MODE: setting = 'test', VERCEL_ENV, EASYPARCEL_ENABLE_PRODUCTION } = process.env
  if (setting !== 'test' && setting !== 'sandbox' && setting !== 'live') return null
  const mode = setting === 'live' ? 'live' : 'test'
  const production = VERCEL_ENV === 'production'
  if (mode === 'live' && !production) return null
  // Keep the old opt-in working until existing deployments switch to MODE=sandbox.
  if (setting === 'test' && production && EASYPARCEL_ENABLE_PRODUCTION !== 'true') return null
  const prefix = mode === 'live' ? 'EASYPARCEL_LIVE' : 'EASYPARCEL_SANDBOX'
  const account = process.env[`${prefix}_ACCOUNT_ID`]
  if (!account || !/^\d+$/.test(account) || (mode === 'live' && account === process.env.EASYPARCEL_SANDBOX_ACCOUNT_ID)) return null
  return { mode, account, prefix } as const
}

type EasyParcelPrefix = NonNullable<ReturnType<typeof easyParcelAccount>>['prefix']

function easyParcelOAuthSettings(prefix: EasyParcelPrefix) {
  const raw = process.env[`${prefix}_OAUTH`]
  if (raw === undefined) return undefined
  try {
    const fields = record(JSON.parse(raw))
    const { clientId, clientSecret, refreshToken, webhookSecret } = fields
    if (typeof clientId !== 'string' || !clientId.trim() ||
        typeof clientSecret !== 'string' || !clientSecret.trim() ||
        typeof refreshToken !== 'string' || !refreshToken.trim() ||
        (webhookSecret !== undefined && (typeof webhookSecret !== 'string' || !webhookSecret.trim()))) return null
    return { clientId: clientId.trim(), clientSecret: clientSecret.trim(), seed: refreshToken.trim(),
      webhookSecret: webhookSecret?.trim() }
  } catch { return null }
}

export function easyParcelWebhookSecret(prefix: EasyParcelPrefix) {
  return easyParcelOAuthSettings(prefix)?.webhookSecret || process.env[`${prefix}_WEBHOOK_SECRET`]?.trim()
}

export function easyParcelConfig() {
  const shipping = easyParcelAccount()
  if (!shipping) return null
  const { mode, account, prefix } = shipping
  const token = process.env[`${prefix}_TOKEN`]?.trim(), senderJson = process.env[`${prefix}_SENDER`]
  const bundled = easyParcelOAuthSettings(prefix)
  if (bundled === null) return null
  const { seed, clientId, clientSecret } = bundled ?? {
    seed: process.env[`${prefix}_REFRESH_TOKEN`]?.trim(),
    clientId: process.env[`${prefix}_CLIENT_ID`]?.trim(),
    clientSecret: process.env[`${prefix}_CLIENT_SECRET`]?.trim(),
  }
  const secret = process.env.PAYLOAD_SECRET
  const oauth = seed && clientId && clientSecret && secret ? { mode, account, seed, clientId, clientSecret, secret } : null
  if (!senderJson || ((seed || clientId || clientSecret) && !oauth)) return null
  if (oauth ? mode === 'live' && (seed === easyParcelOAuthSettings('EASYPARCEL_SANDBOX')?.seed ||
    seed === process.env.EASYPARCEL_SANDBOX_REFRESH_TOKEN?.trim()) :
    !token || (mode === 'live' && token === process.env.EASYPARCEL_SANDBOX_TOKEN?.trim())) return null
  try {
    const sender = contact(JSON.parse(senderJson))
    return sender ? { mode, token, oauth, account, sender } : null
  } catch { return null }
}

type Config = NonNullable<ReturnType<typeof easyParcelConfig>>
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : {}
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const label = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 120) : ''
const identifier = (value: unknown) => typeof value === 'string' && /^[\w-]{1,64}$/.test(value) ? value : ''
const money = (value: unknown) => (typeof value === 'number' || typeof value === 'string') && /^\d+(\.\d{1,2})?$/.test(String(value)) && Number.isFinite(Number(value)) ? Number(value) : null

type Operation = 'quotations' | 'submit_orders' | 'details'

export class EasyParcelRequestError extends Error {
  constructor(readonly operation: Operation,
    readonly kind: 'timeout' | 'network' | 'http' | 'invalid_json' | 'api' | 'invalid_response' | 'quote_rejected' | EasyParcelOAuthError['kind'],
    readonly httpStatus?: number, readonly apiStatus?: number) {
    super('EasyParcel request failed')
  }
}

async function tokenFor(pool: EasyParcelPool, config: Config, operation: Operation, rejected?: string) {
  if (!config.oauth) return config.token!
  try { return await easyParcelAccessToken(pool, config.oauth, rejected) } catch (cause) {
    if (cause instanceof EasyParcelOAuthError) throw new EasyParcelRequestError(operation, cause.kind, cause.status)
    throw cause
  }
}

export async function prepareBooking(pool: EasyParcelPool, config: Config) {
  if (config.oauth) await tokenFor(pool, config, 'submit_orders')
}

async function request(pool: EasyParcelPool, config: Config, operation: Operation, body: object, key?: string) {
  const send = (token: string) => fetch(`https://api.easyparcel.com/open_api/2026-12/shipment/${operation}`, {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`,
      'X-Account-Id': config.account, ...(key && { 'Idempotency-Key': key }) },
    body: JSON.stringify(body),
  }).catch((cause: unknown) => {
    throw new EasyParcelRequestError(operation, cause instanceof Error && cause.name === 'TimeoutError' ? 'timeout' : 'network')
  })
  const token = await tokenFor(pool, config, operation)
  let res = await send(token)
  if (config.oauth && res.status === 401 && (operation !== 'submit_orders' || key)) {
    await res.body?.cancel().catch(() => {})
    res = await send(await tokenFor(pool, config, operation, token))
  }
  if (!res.ok) throw new EasyParcelRequestError(operation, 'http', res.status)
  const envelope = record(await res.json().catch((cause: unknown) => {
    throw new EasyParcelRequestError(operation, cause instanceof Error &&
      (cause.name === 'TimeoutError' || cause.name === 'AbortError') ? 'timeout' : 'invalid_json', res.status)
  }))
  const rows = envelope.data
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
  labelUrl?: string; courier?: string; events?: TrackingEvent[]; trackingConfirmed?: boolean
  statusAt?: string; webhookIds?: string[]
}
export type ShippingDraft = { sender: Contact; receiver: Contact; parcel: Parcel; value: number; content: string; rates: Rate[] }

export async function quotes(pool: EasyParcelPool, config: Config, draft: Omit<ShippingDraft, 'rates'>, date: string): Promise<Rate[]> {
  const route = ({ postcode, subdivision_code, country_code }: Contact) => ({ postcode, subdivision_code, country: country_code })
  const [result] = await request(pool, config, 'quotations', { auto_apply_coupon: false, shipment: [{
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

export async function book(pool: EasyParcelPool, config: Config, draft: ShippingDraft, rate: Rate, key: string): Promise<Shipment> {
  const [entry] = await request(pool, config, 'submit_orders', { auto_apply_coupon: false, shipment: [{
    reference: key, service_id: rate.service, collection_date: rate.date,
    sender: draft.sender, receiver: draft.receiver, ...draft.parcel,
    item: [{ ...draft.parcel, content: draft.content, value: draft.value, currency_code: 'MYR', quantity: 1 }],
    feature: { email_tracking: false, whatsapp_tracking: false, sms_tracking: false },
  }] }, key)
  const [item] = list(record(entry).shipments)
  const shipment = identifier(record(item).shipment_number), order = identifier(record(record(entry).order_details).order_number)
  if (record(item).status !== 'success' || !shipment || !order) throw new Error('EasyParcel booking unconfirmed')
  const awb = identifier(record(item).awb_number), labelUrl = shipmentLabelUrl(record(item).awb_url)
  const courier = label(record(item).courier)
  return { order, shipment, awb, status: '', ...(labelUrl && { labelUrl }), ...(courier && { courier }) }
}

const statusByCode = (code: unknown) => typeof code === 'number' ? shipmentStatusByCode[code] : undefined

export async function shipmentDetails(pool: EasyParcelPool, config: Config, current: Shipment): Promise<Shipment> {
  const [entry] = await request(pool, config, 'details', { shipment_number: current.shipment })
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
    delete result.statusAt
  }
  const labelUrl = shipmentLabelUrl(detail.awb_url)
  const courier = label(record(row.courier).courier_name)
  if (labelUrl) result.labelUrl = labelUrl
  if (courier) result.courier = courier
  if (!result.trackingConfirmed && !result.statusAt) result.status = statusByCode(detail.shipment_status_code) || label(detail.shipment_status) || (changedAwb ? '' : current.status)
  return result
}
