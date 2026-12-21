const states = ['Johor', 'Kedah', 'Kelantan', 'Melaka', 'Negeri Sembilan', 'Pahang', 'Pulau Pinang', 'Perak', 'Perlis', 'Selangor', 'Terengganu', 'Sabah', 'Sarawak', 'Kuala Lumpur', 'Labuan', 'Putrajaya']
export const shippingStates = states.map((name, i) => ({ name, code: `MY-${String(i + 1).padStart(2, '0')}` }))

type Contact = NonNullable<ReturnType<typeof contact>>
export function contact(fields: Record<string, unknown>) {
  if (!fields || typeof fields !== 'object') return null
  const text = (key: string) => typeof fields[key] === 'string' ? fields[key].trim() : ''
  const { name, phone, address, address2, city, postcode, state } = Object.fromEntries(
    ['name', 'phone', 'address', 'address2', 'city', 'postcode', 'state'].map(key => [key, text(key)]),
  )
  if ([name, address, city].some(s => !s || s.length > 100) || address2.length > 100 ||
      !/^1\d{8,9}$|^[3-9]\d{7,8}$/.test(phone) || !/^\d{5}$/.test(postcode) ||
      !shippingStates.some(s => s.code === state)) return null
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

async function request(config: Config, operation: 'quotations' | 'submit_orders' | 'details', body: object, key?: string) {
  const res = await fetch(`https://api.easyparcel.com/open_api/2026-12/shipment/${operation}`, {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.token}`,
      'X-Account-Id': config.account, ...(key && { 'Idempotency-Key': key }) },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error('EasyParcel HTTP failure')
  const envelope = record(await res.json())
  if (envelope.status_code !== 200 || !Array.isArray(envelope.data)) throw new Error('EasyParcel API failure')
  return envelope.data as unknown[]
}

export type Parcel = { weight: number; width: number; length: number; height: number }
export type Rate = { service: string; name: string; price: number; date: string }
export type Shipment = { order: string; shipment: string; awb: string; status: string }
export type ShippingDraft = { sender: Contact; receiver: Contact; parcel: Parcel; value: number; content: string; rates: Rate[] }

export async function quotes(config: Config, draft: Omit<ShippingDraft, 'rates'>, date: string): Promise<Rate[]> {
  const route = ({ postcode, subdivision_code, country_code }: Contact) => ({ postcode, subdivision_code, country: country_code })
  const [result] = await request(config, 'quotations', { auto_apply_coupon: false, shipment: [{
    sender: route(draft.sender), receiver: route(draft.receiver), ...draft.parcel,
    parcel_value: draft.value, parcel_value_currency_code: 'MYR',
  }] })
  if (record(result).status !== 'success' || !Array.isArray(record(result).quotations)) throw new Error('EasyParcel quote failure')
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
  const awb = identifier(record(item).awb_number)
  return { order, shipment, awb, status: '' }
}

export async function shipmentDetails(config: Config, current: Shipment): Promise<Shipment> {
  const [entry] = await request(config, 'details', { shipment_number: current.shipment })
  const row = record(entry), detail = record(row.shipment_details)
  if (row.shipment_number !== current.shipment || row.order_number !== current.order) throw new Error('EasyParcel shipment mismatch')
  return { ...current, awb: identifier(detail.awb_number) || current.awb, status: label(detail.shipment_status) }
}
