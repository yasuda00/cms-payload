// @vitest-environment node
import { createHmac, randomUUID } from 'node:crypto'
import { getPayload } from 'payload'
import { afterEach, expect, it, vi } from 'vitest'
import config from '@/payload.config'
import { guestTracking } from '@/shop/guestTracking'
import { shipmentPhase } from '@/staff/shippingState'
import { POST as webhook } from '@/app/(frontend)/api/shipping/webhook/route'
import { GET as tracking } from '@/app/(frontend)/orders/[token]/tracking/route'

const { override } = vi.hoisted(() => ({ override: { client: null as unknown } }))
vi.mock('payload', async original => {
  const actual = await original<typeof import('payload')>()
  return { ...actual, getPayload: (options: Parameters<typeof actual.getPayload>[0]) => override.client
    ? Promise.resolve({ db: { pool: { connect: async () => override.client, query: (override.client as { query: Function }).query } } })
    : actual.getPayload(options) }
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

function configure() {
  vi.stubEnv('VERCEL_ENV', 'preview')
  vi.stubEnv('EASYPARCEL_MODE', 'test')
  vi.stubEnv('EASYPARCEL_SANDBOX_TOKEN', '')
  vi.stubEnv('EASYPARCEL_SANDBOX_ACCOUNT_ID', '101')
  vi.stubEnv('EASYPARCEL_SANDBOX_WEBHOOK_SECRET', 'fixture-app-secret')
}

function request(payload: object, id = randomUUID() as string, { stale = false, altered = false } = {}) {
  const body = JSON.stringify(payload, null, 2)
  const timestamp = Math.floor(Date.now() / 1000) - (stale ? 301 : 0)
  const signature = createHmac('sha256', 'fixture-app-secret').update(`${timestamp}.${body}`).digest('hex')
  return new Request('http://localhost/api/shipping/webhook', { method: 'POST', body: altered ? body + ' ' : body,
    headers: { 'Easyparcel-Webhook-Id': id, 'Easyparcel-Signature': `t=${timestamp},v1=${signature}` } })
}

it('does not equate pickup booking or returns with delivery', () => {
  expect(['To Be Collected', ' Collected ', 'Delivery In Transit', 'Delivered', 'Returned', 'On Hold'].map(shipmentPhase))
    .toEqual(['booked', 'collected', 'inTransit', 'delivered', 'exception', 'exception'])
})

it('rejects unsigned, stale and altered webhook bytes and invalid guest links', async () => {
  configure()
  const payload = { topic: 'shipment.status.update', shipment_number: 'ES-1', shipment_status_code: 5, event_date: '2026-12-22 09:20:00' }
  expect((await webhook(new Request('http://localhost', { method: 'POST', body: JSON.stringify(payload) }))).status).toBe(401)
  expect((await webhook(request(payload, undefined, { stale: true }))).status).toBe(401)
  expect((await webhook(request(payload, undefined, { altered: true }))).status).toBe(401)
  expect((await webhook(request({ topic: 'ondemand.status.update' }))).status).toBe(200)
  const response = await tracking(new Request('http://localhost/orders/invalid/tracking'), { params: Promise.resolve({ token: 'invalid' }) })
  expect(response.status).toBe(404)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
})

it('applies signed per-parcel updates once without calling EasyParcel', async () => {
  if (new URL(process.env.DATABASE_URL ?? 'http://invalid').hostname !== '127.0.0.1') throw new Error('Use disposable loopback Postgres')
  const payload = await getPayload({ config: { ...await config, telemetry: false } })
  const client = await payload.db.pool.connect()
  const query = client.query.bind(client)
  override.client = { query, release() {} }
  configure()
  const provider = vi.fn(() => { throw new Error('webhooks must not call EasyParcel') })
  vi.stubGlobal('fetch', provider)
  const token = randomUUID(), pending = randomUUID()
  const booked = (n: number, account = '101') => ({ stage: 'booked', account,
    result: { shipment: `ES-${n}`, order: `EI-${n}`, awb: '', status: '', courier: 'Fixture Courier' } })
  const status = (n: number, code: number, at = '2026-12-22 09:20:00') => ({ topic: 'shipment.status.update',
    shipment_number: `ES-${n}`, awb_number: null, shipment_status_code: code, event_date: at })
  try {
    await query(`CREATE TEMP TABLE orders (id int, amount numeric DEFAULT 5000, currency text DEFAULT 'myr',
      status text, mode text, tracking_token uuid, shipping_plan jsonb, easy_parcel jsonb)`)
    const insert = (id: number, key: string, state: string, mode: string, parcel: object) => query(`INSERT INTO orders
      (id, tracking_token, status, mode, shipping_plan, easy_parcel) VALUES ($1,$2,$3,$4,$5,$6)`,
    [id, key, state, mode, { parcels: [null], shippingAmount: 1000 }, parcel])
    await insert(1, token, 'paid', 'test', { stage: 'packaged', account: '101', parcels: [booked(1), booked(2)] })
    await insert(2, pending, 'pending', 'test', booked(3))
    await insert(3, randomUUID(), 'paid', 'live', booked(4))
    await insert(4, randomUUID(), 'paid', 'test', booked(5, '202'))
    await insert(5, randomUUID(), 'paid', 'test', booked(6))
    for (const n of [3, 4, 5]) expect((await webhook(request(status(n, 5)))).status).toBe(503)
    expect(await guestTracking(payloadFor(query), pending)).toBeNull()
    expect((await webhook(request(status(6, 3)))).status).toBe(200)
    expect((await webhook(request({ topic: 'shipment.awb.update', shipment_number: 'ES-1', awb_number: 'AWB-1',
      awb_url: 'https://example.test/staff-only-label' }))).status).toBe(200)
    const delivered = { topic: 'shipment.tracking.update', shipment_number: 'ES-1', awb_number: 'AWB-1',
      latest_shipment_status_code: 5, event_date: '2026-12-22 09:20:00',
      order_info: { account_id: 101, order_number: 'EI-1' },
      status_log: { 0: { event_date: '2026-12-22 08:00:00', shipment_status_code: 3, tracking_status: 'Private location' } } }
    expect((await webhook(request({ ...delivered, order_info: { account_id: 202, order_number: 'EI-1' } }))).status).toBe(200)
    const id = randomUUID()
    expect((await webhook(request(delivered, id))).status).toBe(200)
    expect((await webhook(request(delivered, id))).status).toBe(200)
    expect((await webhook(request(status(1, 4, '2026-12-22 09:00:00')))).status).toBe(200)
    const guest = await guestTracking(payloadFor(query), token)
    expect(guest?.delivery).toEqual({ delivered: false, parcels: [
      { phase: 'delivered', courier: 'Fixture Courier', awb: 'AWB-1', events: [
        { status: 'Delivered', at: '2026-12-22T01:20:00.000Z' }, { status: 'Collected', at: '2026-12-22T00:00:00.000Z' },
      ] },
      { phase: 'booked', courier: 'Fixture Courier', awb: null, events: [] },
    ] })
    const { rows: [stored] } = await query('SELECT easy_parcel FROM orders WHERE id = 1')
    expect(stored.easy_parcel.parcels[0].result.labelUrl).toBe('https://example.test/staff-only-label')
    expect(stored.easy_parcel.parcels[0].result.webhookIds.filter((value: string) => value === id)).toHaveLength(1)
    expect(JSON.stringify(guest)).not.toMatch(/Private location|staff-only-label/)
    expect((await webhook(request(status(2, 5)))).status).toBe(200)
    expect((await guestTracking(payloadFor(query), token))?.delivery.delivered).toBe(true)
    expect(provider).not.toHaveBeenCalled()
  } finally {
    override.client = null
    await query('DROP TABLE IF EXISTS pg_temp.orders')
    client.release()
  }
})

function payloadFor(query: unknown) {
  return { db: { pool: { query } } } as Awaited<ReturnType<typeof getPayload>>
}
