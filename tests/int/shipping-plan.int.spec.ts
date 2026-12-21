// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { getPayload, type Payload } from 'payload'
import config from '@/payload.config'
import type { User } from '@/payload-types'
import type { ShippingPlan } from '@/shop/shippingPlan'
import { fulfillOrder, shippingQueue } from '@/staff/fulfillment'
import { malaysiaDate, shippingOrder, updateShipping } from '@/staff/shipping'
import { shopperShipping } from '@/staff/shippingState'

const operator = { id: 1, roles: ['staff'], departments: ['Store Operations'] } as User
const receiver = { name: 'Sample', address: 'Sample address', phone: '1123456789', city: 'Sample city', postcode: '11950', state: 'MY-07' }
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it('projects only confirmed tracking, not booking references, addresses or labels', () => {
  const booked = { stage: 'booked', key: 'private', result: { order: 'order', shipment: 'shipment', awb: 'awb',
    status: 'In transit', labelUrl: 'https://example.test/private-label' }, receiver }
  expect(shopperShipping({ stage: 'packaged', parcels: [null, { stage: 'submitting', result: booked.result }, booked] }))
    .toEqual([{ parcel: 3, stage: 'booked', awb: 'awb', status: 'In transit' }])
})

it('preserves parcel-level CAS, explicit replacement, uncertainty, and pre-migration compatibility', async () => {
  // A session-local table exercises the real SQL without changing the application's orders or schema.
  const { db } = await getPayload({ config })
  const client = await db.pool.connect()
  const payload = { db: { pool: client } } as unknown as Payload
  const date = malaysiaDate()
  const parcel = { weight: 1.234, length: 20, width: 15, height: 10 }
  const plan: ShippingPlan = { account: '101', shippingAmount: 2000, parcels: [10, 20].map(value => ({
    carton: 'Sample carton', content: 'Sample item', parcel, value, rate: { service: 'original', name: 'Original', price: 10, date },
  })) }
  vi.stubEnv('VERCEL_ENV', 'preview')
  vi.stubEnv('EASYPARCEL_MODE', 'test')
  vi.stubEnv('EASYPARCEL_SANDBOX_TOKEN', 'fixture')
  vi.stubEnv('EASYPARCEL_SANDBOX_ACCOUNT_ID', plan.account)
  vi.stubEnv('EASYPARCEL_SANDBOX_SENDER', JSON.stringify(receiver))
  const submissions: string[] = []
  let uncertain = false
  let uncertainService = ''
  vi.stubGlobal('fetch', vi.fn(async (url: string, opts: RequestInit) => {
    const body = JSON.parse(String(opts.body))
    const envelope = (data: unknown) => Response.json({ status_code: 200, data })
    if (url.endsWith('/quotations')) {
      const item = body.shipment[0]
      expect(item.weight).toBe(parcel.weight)
      const services = item.parcel_value === 10 ? ['original', 'alternative'] : ['alternative']
      return envelope([{ status: 'success', quotations: services.map(service_id => ({
        courier: { service_id, service_name: service_id, is_pickup: true, is_dropoff: false, unavailable_collection_dates: [] },
        pricing: { total_amount: 11, seller_payable_amount: 11, currency: 'MYR' },
      })) }])
    }
    if (url.endsWith('/details')) return envelope([{ order_number: 'order-original', shipment_number: 'shipment-original',
      shipment_details: { awb_number: 'AWB-1', shipment_status: 'In transit' } }])
    expect(url).toMatch(/\/submit_orders$/)
    const service = body.shipment[0].service_id
    submissions.push(service)
    if (uncertain || service === uncertainService) throw new Error('fixture timeout')
    return envelope([{ order_details: { order_number: `order-${service}` },
      shipments: [{ status: 'success', shipment_number: `shipment-${service}` }] }])
  }))
  const submit = (id: number, index: number, command: string, quote = '', service = '', revision = '') => {
    const form = new FormData()
    Object.entries({ ...parcel, date, command, quote, service, revision, parcel: index }).forEach(([key, value]) => form.set(key, String(value)))
    form.set('deliveryChangeApproved', 'yes')
    return updateShipping(payload, operator, id, form)
  }
  const state = async (id: number) => {
    const current = (await shippingOrder(payload, operator, id, 'test'))?.easy_parcel
    if (current?.stage !== 'packaged') throw new Error('Expected packaged state')
    return current
  }
  try {
    await client.query(`CREATE TEMP TABLE orders (id integer, amount numeric, items jsonb, easy_parcel jsonb,
      fulfilled_at timestamptz, fulfilled_by_id integer, updated_at timestamptz, delivery_address jsonb,
      status text DEFAULT 'paid', mode text DEFAULT 'test', currency text DEFAULT 'myr',
      provider text DEFAULT 'stripe', created_at timestamptz DEFAULT now())`)
    await client.query('INSERT INTO orders (id, amount, delivery_address) VALUES (1, 5000, $1), (2, 5000, $1), (3, 5000, $1)', [receiver])
    expect((await shippingOrder(payload, operator, 3, 'test'))?.shipping_plan).toBeNull()
    expect(await fulfillOrder(payload, operator, 3)).toBe(true)
    await client.query('ALTER TABLE orders ADD COLUMN shipping_plan jsonb')
    expect((await shippingOrder(payload, operator, 3, 'test'))?.shipping_plan).toBeNull()
    await client.query('UPDATE orders SET shipping_plan = $1 WHERE id IN (1, 2)', [plan])
    expect(await fulfillOrder(payload, operator, 1)).toBe(false)
    expect(await Promise.all([submit(1, 0, 'quote'), submit(1, 1, 'quote')])).toEqual(['verified', 'replacement'])
    const [first, second] = (await state(1)).parcels
    expect(first?.parcel.weight).toBe(1.234)
    expect(await submit(1, 0, 'book', first!.key, 'alternative')).toBe('stale')
    expect(await submit(1, 1, 'book', second!.key)).toBe('stale')
    expect((await Promise.all([1, 2].map(() => submit(1, 0, 'book', first!.key, 'original')))).sort()).toEqual(['booked', 'stale'])
    expect(await fulfillOrder(payload, operator, 1)).toBe(false)
    expect(await submit(1, 1, 'book', second!.key, 'alternative')).toBe('booked')
    expect(await fulfillOrder(payload, operator, 1)).toBe(true)
    expect(await submit(1, 0, 'refresh', first!.key)).toBe('refreshed')
    expect(shopperShipping(await state(1))[0]).toMatchObject({ awb: 'AWB-1', status: 'In transit' })
    expect(await submit(2, 0, 'quote')).toBe('verified')
    const pendingKey = (await state(2)).parcels[0]!.key
    uncertain = true
    expect(await submit(2, 0, 'book', pendingKey, 'original')).toBe('unconfirmed')
    expect(await submit(2, 0, 'quote', pendingKey)).toBe('stale')
    expect(await submit(2, 0, 'book', pendingKey, 'original')).toBe('stale')
    expect(await fulfillOrder(payload, operator, 2)).toBe(false)
    expect(shopperShipping(await state(2))).toEqual([])
    expect(submissions).toEqual(['original', 'alternative', 'original'])
    await client.query(`INSERT INTO orders (id, amount, delivery_address, shipping_plan, items)
      VALUES (4, 5000, $1, $2, $3)`, [receiver, plan, JSON.stringify([{ name: 'Sample', quantity: 2, unitAmount: 1500 }])])
    const adjust = (quantities: number[][], revision = '') => {
      const form = new FormData()
      form.set('command', 'adjust')
      form.set('revision', revision)
      form.set('assignments', JSON.stringify(quantities.map(counts => ({ ...parcel, quantities: counts }))))
      return updateShipping(payload, operator, 4, form)
    }
    expect(await adjust([[1]])).toBe('invalidPlan')
    expect(await adjust([[1], [2]])).toBe('invalidPlan')
    expect(await adjust([[2]])).toBe('adjusted')
    const combined = await state(4)
    expect(combined.actual).toEqual([{ parcel, value: 30, content: '2 × Sample' }])
    expect(await submit(4, 0, 'quote')).toBe('stale')
    expect(await adjust([[1], [1]], combined.revision)).toBe('adjusted')
    const split = await state(4)
    expect(split.actual).toHaveLength(2)
    expect(await adjust([[2]], split.revision)).toBe('adjusted')
    const final = await state(4)
    expect(await submit(4, 0, 'quote', '', '', final.revision)).toBe('replacement')
    const quoteKey = (await state(4)).parcels[0]!.key
    uncertain = false
    expect(await submit(4, 0, 'book', quoteKey, 'alternative', final.revision)).toBe('booked')
    expect(await adjust([[1], [1]], final.revision)).toBe('stale')
    expect(await fulfillOrder(payload, operator, 4)).toBe(true)
    const adjustedOrder = await shippingOrder(payload, operator, 4, 'test')
    expect(adjustedOrder?.shipping_plan).toEqual(plan)
    expect(Number(adjustedOrder?.amount)).toBe(5000)

    await client.query(`INSERT INTO orders (id, amount, delivery_address, shipping_plan)
      VALUES (5, 5000, $1, $2), (6, 5000, $1, $3)`, [receiver, { ...plan, deliveryTerms: 'standard' }, plan])
    const pickup = (id: number, fields: Record<string, string>) => {
      const data = new FormData()
      Object.entries(fields).forEach(([k, v]) => data.set(k, v))
      return updateShipping(payload, operator, id, data)
    }
    const packed = Object.fromEntries([0, 1].flatMap(i => Object.entries(parcel).map(([k, v]) => [`${k}-${i}`, String(v)])))
    const queueIds = async (queue: 'pack' | 'pickup' | 'attention', mode: 'test' | 'live' = 'test') =>
      (await shippingQueue(payload, operator, mode, queue, 1))?.docs.map(row => row.id)
    expect(await queueIds('pack')).toEqual(expect.arrayContaining([5, 6]))
    expect(await queueIds('pack', 'live')).toEqual([])
    for (const id of [5, 6]) {
      const before = submissions.length
      expect(await pickup(id, { command: 'quotePickup', date, ...packed })).toBe('pickupReview')
      expect(submissions).toHaveLength(before)
      const review = await state(id)
      expect(review.parcels[0]?.stage === 'quoted' && review.parcels[0].draft.rates.map(rate => rate.service))
        .toEqual(id === 5 ? ['original', 'alternative'] : ['original'])
      const request = { command: 'bookPickup', revision: review.revision!, 'service-0': 'original', 'service-1': 'alternative' }
      expect(await pickup(id, request)).toBe('reviewRequired')
      const booking = { ...request, overrunApproved: 'yes', deliveryChangeApproved: 'yes' }
      expect(await pickup(id, { ...booking, 'service-1': '' })).toBe('stale')
      expect(await pickup(id, { ...booking, revision: '' })).toBe('stale')
      expect(submissions).toHaveLength(before)
      if (id === 6) uncertainService = 'alternative'
      const expected = id === 5 ? 'arranged' : 'partiallyBooked'
      expect((await Promise.all([pickup(id, booking), pickup(id, booking)])).sort()).toEqual([expected, 'stale'])
      expect(submissions.slice(before).sort()).toEqual(['alternative', 'original'])
      expect(await pickup(id, booking)).toBe('stale')
      expect(submissions).toHaveLength(before + 2)
      expect((await state(id)).parcels.map(p => p?.stage)).toEqual(['booked', id === 5 ? 'booked' : 'submitting'])
      expect(await fulfillOrder(payload, operator, id)).toBe(id === 5)
      expect(Number((await shippingOrder(payload, operator, id, 'test'))?.amount)).toBe(5000)
    }
    expect(await queueIds('pickup')).toContain(5)
    expect(await queueIds('attention')).toContain(6)
    expect(await queueIds('pack')).not.toContain(5)
    expect(await queueIds('pack')).not.toContain(6)
    await client.query(`UPDATE orders SET easy_parcel = jsonb_set(easy_parcel, '{parcels,0,result,status}', '"On Hold"') WHERE id = 5`)
    expect(await queueIds('pickup')).not.toContain(5)
    expect(await queueIds('attention')).toContain(5)
  } finally {
    await client.query('DROP TABLE IF EXISTS pg_temp.orders')
    client.release()
  }
})
