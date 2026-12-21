// @vitest-environment node
import { getPayload } from 'payload'
import { afterEach, expect, it, vi } from 'vitest'
import config from '@/payload.config'
import { fulfillmentQueue, fulfillOrder } from '@/staff/fulfillment'
import { malaysiaDate, shippingOrder, updateShipping } from '@/staff/shipping'
import type { User } from '@/payload-types'

const contact = { name: 'Sample', address: 'Sample address', phone: '1123456789', city: 'Sample city', postcode: '11950', state: 'MY-07' }
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it('quotes from the provider envelope, claims only one booking, and updates an initially missing AWB', async () => {
  const payload = await getPayload({ config })
  const operator = { id: 1, roles: ['staff'], departments: ['Store Operations'] } as User
  const seed = { provider: 'stripe', status: 'paid', currency: 'myr', amount: 5000, items: [{ name: 'Shirt', quantity: 1 }] } as const
  const orders = await Promise.all((['test', 'live', 'test'] as const).map(mode => payload.create({ collection: 'orders', data: { ...seed, items: [...seed.items], mode } })))
  const [order, live, uncertain] = orders
  vi.stubEnv('EASYPARCEL_MODE', 'test')
  vi.stubEnv('VERCEL_ENV', 'preview')
  vi.stubEnv('EASYPARCEL_SANDBOX_TOKEN', 'fixture')
  vi.stubEnv('EASYPARCEL_SANDBOX_ACCOUNT_ID', '101')
  vi.stubEnv('EASYPARCEL_SANDBOX_SENDER', JSON.stringify(contact))
  let failBooking = false
  const fetchProvider = vi.fn(async (url: string, opts: RequestInit) => {
    const body = JSON.parse(String(opts.body))
    expect(opts.headers).toMatchObject(process.env.EASYPARCEL_MODE === 'live'
      ? { 'X-Account-Id': '202', Authorization: 'Bearer fixture-live' }
      : { 'X-Account-Id': '101', Authorization: 'Bearer fixture' })
    const envelope = (data: unknown) => Response.json({ status_code: 200, data })
    if (url.endsWith('/quotations')) {
      expect(body.shipment[0]).toMatchObject({ receiver: { postcode: '11950', country: 'MY' }, parcel_value: 50 })
      expect(body.shipment[0].receiver).not.toHaveProperty('name')
      const pricing = { currency: 'MYR', total_amount: 10.84, seller_payable_amount: 10.84 }
      const courier = { service_id: 'EP-CS096', service_name: 'Aramex pickup', is_pickup: true, is_dropoff: false, unavailable_collection_dates: [] }
      return envelope([{ status: 'success', quotations: [{ courier, pricing }, { courier: { ...courier, service_id: 'dropoff', is_dropoff: true }, pricing }] }])
    }
    if (url.endsWith('/details')) {
      expect(body).toEqual({ shipment_number: 'ES-sample' })
      return envelope([{ shipment_number: 'ES-sample', order_number: 'EI-sample', shipment_details: { awb_number: 'AWB-1', shipment_status: 'In transit' } }])
    }
    expect(url).toMatch(/\/submit_orders$/)
    expect(opts.headers).toHaveProperty('Idempotency-Key', body.shipment[0].reference)
    expect(body.shipment[0]).toMatchObject({ service_id: 'EP-CS096', receiver: { name: 'Sample' }, item: [{ value: 50 }] })
    if (failBooking) throw new Error('fixture timeout')
    return envelope([{ order_details: { order_number: 'EI-sample' }, shipments: [{ status: 'success', shipment_number: 'ES-sample', awb_number: null }] }])
  })
  vi.stubGlobal('fetch', fetchProvider)
  const form = (values: Record<string, string>) => {
    const f = new FormData()
    for (const [key, value] of Object.entries(values)) f.set(key, value)
    return f
  }
  const quote = form({ ...contact, command: 'quote', date: malaysiaDate(), weight: '1', length: '20', width: '15', height: '10' })
  try {
    expect(await updateShipping(payload, { ...operator, departments: ['IT'] }, order.id, quote)).toBe('unavailable')
    expect(await updateShipping(payload, operator, live.id, quote)).toBe('unavailable')
    vi.stubEnv('VERCEL_ENV', 'production')
    vi.stubEnv('EASYPARCEL_ENABLE_PRODUCTION', undefined)
    expect(await updateShipping(payload, operator, order.id, quote)).toBe('disabled')
    vi.stubEnv('EASYPARCEL_ENABLE_PRODUCTION', 'true')
    expect(await updateShipping(payload, operator, live.id, quote)).toBe('unavailable')
    expect(fetchProvider).not.toHaveBeenCalled()
    const get = async (id: number, mode: 'test' | 'live' = 'test') => (await shippingOrder(payload, operator, id, mode))?.easy_parcel
    const quoteOrder = async (id: number, mode: 'test' | 'live' = 'test') => {
      expect(await updateShipping(payload, operator, id, quote)).toBe('quoted')
      const state = await get(id, mode)
      expect(state?.stage === 'quoted' && state.draft.rates).toEqual([{ service: 'EP-CS096', name: 'Aramex pickup', price: 10.84, date: malaysiaDate() }])
      if (state?.stage !== 'quoted') throw new Error('Expected a legacy quote')
      return form({ command: 'book', quote: state.key, service: 'EP-CS096' })
    }
    const choose = await quoteOrder(order.id)
    expect((await Promise.all([1, 2].map(() => updateShipping(payload, operator, order.id, choose)))).sort()).toEqual(['booked', 'stale'])
    expect(fetchProvider.mock.calls.filter(([url]) => url.endsWith('/submit_orders'))).toHaveLength(1)
    expect(await updateShipping(payload, operator, order.id, form({ command: 'refresh' }))).toBe('refreshed')
    expect(await get(order.id)).toMatchObject({ stage: 'booked', result: { awb: 'AWB-1', status: 'In transit' } })
    const staff = await payload.create({ collection: 'users', data: {
      email: `shipping-${order.id}@example.test`, password: crypto.randomUUID(), roles: ['staff'], departments: ['Store Operations'],
    } })
    expect(await fulfillOrder(payload, staff, order.id)).toBe(true)
    expect((await payload.findByID({ collection: 'orders', id: order.id })).status).toBe('paid')

    const uncertainChoice = await quoteOrder(uncertain.id)
    failBooking = true
    expect(await updateShipping(payload, operator, uncertain.id, uncertainChoice)).toBe('unconfirmed')
    expect(await updateShipping(payload, operator, uncertain.id, uncertainChoice)).toBe('stale')
    expect(await fulfillOrder(payload, operator, uncertain.id)).toBe(false)
    expect(fetchProvider.mock.calls.filter(([url]) => url.endsWith('/submit_orders'))).toHaveLength(2)

    const beforeLive = fetchProvider.mock.calls.length
    vi.stubEnv('EASYPARCEL_MODE', 'live')
    vi.stubEnv('EASYPARCEL_LIVE_TOKEN', '')
    expect(await updateShipping(payload, staff, live.id, quote)).toBe('disabled')
    vi.stubEnv('EASYPARCEL_LIVE_TOKEN', 'fixture-live')
    vi.stubEnv('EASYPARCEL_LIVE_ACCOUNT_ID', '101')
    vi.stubEnv('EASYPARCEL_LIVE_SENDER', JSON.stringify(contact))
    expect(await updateShipping(payload, staff, live.id, quote)).toBe('disabled')
    vi.stubEnv('EASYPARCEL_LIVE_ACCOUNT_ID', '202')
    vi.stubEnv('VERCEL_ENV', 'preview')
    expect(await updateShipping(payload, staff, live.id, quote)).toBe('disabled')
    vi.stubEnv('VERCEL_ENV', 'production')
    expect(await updateShipping(payload, staff, uncertain.id, quote)).toBe('unavailable')
    expect(await fulfillOrder(payload, staff, uncertain.id)).toBe(false)
    expect(fetchProvider).toHaveBeenCalledTimes(beforeLive)
    const queue = await fulfillmentQueue(payload, staff, 1)
    expect(queue?.docs.map(row => row.id)).toContain(live.id)
    expect(queue?.docs.map(row => row.id)).not.toContain(uncertain.id)
    failBooking = false
    const liveChoice = await quoteOrder(live.id, 'live')
    expect(await updateShipping(payload, staff, live.id, liveChoice)).toBe('booked')
    expect(await updateShipping(payload, staff, live.id, form({ command: 'refresh' }))).toBe('refreshed')
    expect(await fulfillOrder(payload, staff, live.id)).toBe(true)
  } finally {
    await payload.delete({ collection: 'orders', where: { id: { in: orders.map(row => row.id) } } })
    await payload.delete({ collection: 'users', where: { email: { equals: `shipping-${order.id}@example.test` } } })
  }
})
