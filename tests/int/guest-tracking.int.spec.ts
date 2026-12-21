// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { getPayload, type Payload } from 'payload'
import { afterEach, expect, it, vi } from 'vitest'
import config from '@/payload.config'
import { guestTracking } from '@/shop/guestTracking'
import { refreshShippingTracking } from '@/shop/refreshShippingTracking'
import { shipmentPhase } from '@/staff/shippingState'
import { GET as reconcile } from '@/app/(frontend)/api/shipping/reconcile/route'
import { GET as tracking } from '@/app/(frontend)/orders/[token]/tracking/route'

const fixtures = { name: 'Sample', address: 'Sample address', phone: '1123456789', city: 'Sample city', postcode: '11950', state: 'MY-07' }
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers() })

it('does not equate pickup booking or returns with delivery', () => {
  expect(['To Be Collected', ' Collected ', 'Delivery In Transit', 'Delivered', 'Returned', 'On Hold'].map(shipmentPhase))
    .toEqual(['booked', 'collected', 'inTransit', 'delivered', 'exception', 'exception'])
})

it('denies the scheduler and invalid guest token without opening the DB', async () => {
  vi.stubEnv('CRON_SECRET', 'fixture-scheduler')
  expect((await reconcile(new Request('http://localhost/api/shipping/reconcile'))).status).toBe(401)
  const response = await tracking(new Request('http://localhost/orders/invalid/tracking'), { params: Promise.resolve({ token: 'invalid' }) })
  expect(response.status).toBe(404)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
})

it('refreshes only claimed booked parcels and returns a private, split-order timeline', async () => {
  const { db } = await getPayload({ config })
  const client = await db.pool.connect()
  const payload = { db: { pool: client } } as unknown as Payload
  vi.stubEnv('VERCEL_ENV', 'preview')
  vi.stubEnv('EASYPARCEL_MODE', 'test')
  vi.stubEnv('EASYPARCEL_SANDBOX_TOKEN', 'fixture-tracking')
  vi.stubEnv('EASYPARCEL_SANDBOX_ACCOUNT_ID', '101')
  vi.stubEnv('EASYPARCEL_SANDBOX_SENDER', JSON.stringify(fixtures))
  const firstToken = randomUUID(), pendingToken = randomUUID(), legacyToken = randomUUID()
  const booked = (number: number, account = '101') => ({ stage: 'booked', account, staff: 99, key: 'private', service: 'Not the actual courier',
    result: { shipment: `ES-fixture-${number}`, order: `EI-fixture-${number}`, awb: '', status: '' } })
  const confirmed = booked(2)
  let secondDelivered = false
  let failTracking = false
  const fetchProvider = vi.fn(async (url: string, options: RequestInit) => {
    expect(options.headers).toMatchObject({ 'X-Account-Id': '101', Authorization: 'Bearer fixture-tracking' })
    const input = JSON.parse(String(options.body))
    if (url.endsWith('/details')) {
      const shipment = input.shipment_number as string
      expect(shipment).toMatch(/^ES-fixture-[123]$/)
      const number = shipment.split('-').at(-1)
      return Response.json({ status_code: 200, data: [{ shipment_number: shipment, order_number: `EI-fixture-${number}`,
        courier: { courier_name: 'Fixture Courier' }, shipment_details: { awb_number: `AWB-${number}`, shipment_status_code: 7,
          awb_url: number === '3' ? 'http://example.test/not-https' : 'https://example.test/staff-only-label' },
        receiver: { name: 'Never return this' } }] })
    }
    expect(url).toMatch(/\/tracking_status$/)
    if (failTracking) throw new Error('fixture offline')
    return Response.json({ status_code: 200, data: { results: (input.awb_numbers as string[]).map(awb => {
      const number = awb.split('-').at(-1)
      const code = number === '1' || secondDelivered ? 5 : number === '2' ? 3 : 4
      return { status: 'success', shipment_number: `ES-fixture-${number}`, order_number: `EI-fixture-${number}`, awb_number: awb,
        latest_shipment_status_code: code, status_log: [{ event_date: '2026-12-22 01:20:00', shipment_status_code: code, location: 'Private location' }] }
    }) } })
  })
  vi.stubGlobal('fetch', fetchProvider)
  try {
    await client.query(`CREATE TEMP TABLE orders (id int, amount numeric DEFAULT 5000, currency text DEFAULT 'myr',
      status text, mode text, tracking_token uuid, shipping_plan jsonb, easy_parcel jsonb)`)
    const insert = (id: number, token: string, status: string, mode: string, state: object) => client.query(`INSERT INTO orders
      (id, tracking_token, status, mode, shipping_plan, easy_parcel) VALUES ($1,$2,$3,$4,$5,$6)`,
    [id, token, status, mode, { parcels: [null], shippingAmount: 1000 }, state])
    await insert(1, firstToken, 'paid', 'test', { stage: 'packaged', account: '101', actual: [{}, {}], parcels: [booked(1), confirmed] })
    await insert(2, pendingToken, 'pending', 'test', booked(97))
    await insert(3, randomUUID(), 'paid', 'live', booked(98))
    await insert(4, randomUUID(), 'paid', 'test', booked(99, '202'))
    await insert(5, legacyToken, 'paid', 'test', booked(3))
    fetchProvider.mockClear()
    expect(await guestTracking(payload, pendingToken)).toBeNull()
    expect(await guestTracking(payload, randomUUID())).toBeNull()
    expect((await guestTracking(payload, firstToken))?.delivery.parcels.map(parcel => parcel.phase)).toEqual(['booked', 'booked'])
    expect(fetchProvider).not.toHaveBeenCalled()
    const runs = await Promise.all([refreshShippingTracking(payload), refreshShippingTracking(payload)])
    expect(runs.reduce((n, run) => n + run.checked, 0)).toBe(3)
    expect(fetchProvider.mock.calls.filter(([url]) => url.endsWith('/details'))).toHaveLength(3)
    const trackedAwbs = fetchProvider.mock.calls.filter(([url]) => url.endsWith('/tracking_status'))
      .flatMap(([, options]) => JSON.parse(String(options.body)).awb_numbers).sort()
    expect(trackedAwbs).toEqual(['AWB-1', 'AWB-2', 'AWB-3'])
    const order = await guestTracking(payload, firstToken)
    expect(order?.delivery).toEqual({ delivered: false, parcels: [
      { phase: 'delivered', courier: 'Fixture Courier', awb: 'AWB-1', events: [{ status: 'Delivered', at: '2026-12-22T01:20:00.000Z' }] },
      { phase: 'collected', courier: 'Fixture Courier', awb: 'AWB-2', events: [{ status: 'Collected', at: '2026-12-22T01:20:00.000Z' }] },
    ] })
    expect((await guestTracking(payload, legacyToken))?.delivery.parcels[0].phase).toBe('inTransit')
    const states = (await client.query('SELECT easy_parcel FROM orders WHERE id IN (1,5) ORDER BY id')).rows
    expect(states[0].easy_parcel.parcels[0].result.labelUrl).toBe('https://example.test/staff-only-label')
    expect(states[1].easy_parcel.result).not.toHaveProperty('labelUrl')
    expect(await refreshShippingTracking(payload)).toEqual({ checked: 0, failed: 0 })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 16 * 60_000)
    failTracking = true
    expect(await refreshShippingTracking(payload)).toEqual({ checked: 2, failed: 1 })
    expect((await guestTracking(payload, firstToken))?.delivery).toEqual(order?.delivery)
    expect(await refreshShippingTracking(payload)).toEqual({ checked: 0, failed: 0 })
    vi.setSystemTime(Date.now() + 16 * 60_000)
    failTracking = false
    secondDelivered = true
    expect(await refreshShippingTracking(payload)).toEqual({ checked: 2, failed: 0 })
    expect((await guestTracking(payload, firstToken))?.delivery.delivered).toBe(true)
  } finally {
    await client.query('DROP TABLE IF EXISTS pg_temp.orders')
    client.release()
  }
})
