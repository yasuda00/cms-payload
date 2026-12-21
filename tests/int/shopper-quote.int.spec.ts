// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { POST as quote } from '@/app/(frontend)/api/checkout/quote/route'
import { POST as checkout } from '@/app/(frontend)/api/checkout/route'

const { find, query, create } = vi.hoisted(() => ({ find: vi.fn(), query: vi.fn(), create: vi.fn() }))
vi.mock('payload', () => ({ getPayload: async () => ({ find, db: { pool: { query, connect: async () => ({ query, release() {} }) } } }) }))
vi.mock('@/payload.config', () => ({ default: {} }))
vi.mock('@/shop/stripe', () => ({ checkoutConfig: () => ({ origin: 'https://shop.example.test', mode: 'test', stripe: { checkout: { sessions: { create } } } }) }))
vi.mock('@/shop/chip', async original => ({ ...await original<typeof import('@/shop/chip')>(), chipConfig: () => null }))

const address = { name: 'Sample', address: 'Sample Street', city: 'Kuala Lumpur', phone: '1123456789', postcode: '50450', state: 'MY-14' }
const request = (body: object) => new Request('https://shop.example.test/api/checkout', {
  method: 'POST', headers: { origin: 'https://shop.example.test', 'content-type': 'application/json' }, body: JSON.stringify(body),
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks() })

it.each([1, 2])('quotes and charges each packed parcel (%i)', async parcels => {
  vi.stubEnv('SHOPPER_SHIPPING_QUOTES', 'true')
  vi.stubEnv('PAYLOAD_SECRET', 'shopper-quote-fixture')
  vi.stubEnv('EASYPARCEL_MODE', 'test')
  vi.stubEnv('VERCEL_ENV', '')
  vi.stubEnv('EASYPARCEL_SANDBOX_ACCOUNT_ID', '123')
  vi.stubEnv('EASYPARCEL_SANDBOX_TOKEN', 'sandbox_fixture')
  vi.stubEnv('EASYPARCEL_SANDBOX_SENDER', JSON.stringify({ ...address, postcode: '11950', state: 'MY-07' }))
  const carton = { name: 'Demo carton', innerLength: 20, innerWidth: parcels === 1 ? 20 : 10, innerHeight: 10,
    outerLength: 21, outerWidth: parcels === 1 ? 21 : 11, outerHeight: 11, tareWeight: 0.25, maxWeight: 5 }
  const packing = { weight: 1, length: 20, width: 10, height: 10 }
  const items = [1, 2].map(id => ({ productId: id, variantId: null, quantity: 1, price: 2000, currency: 'MYR', name: `Item ${id}` }))
  find.mockImplementation(async ({ collection }) => ({ docs: collection === 'shipping-cartons' ? [carton] : items.map(item => ({ ...item, id: item.productId, packing })) }))
  const rate = (service_id: string, price: number, is_pickup = true) => ({
    courier: { service_id, service_name: `Test courier ${service_id}`, is_pickup, is_dropoff: false, unavailable_collection_dates: [] },
    pricing: { currency: 'MYR', total_amount: price, seller_payable_amount: price },
  })
  const provider = vi.fn(async () => {
    const firstOfSplit = parcels === 2 && provider.mock.calls.length === 1
    return Response.json({ status_code: 200, data: [{ status: 'success', quotations: [
      rate('EP-standard', 8.5), rate('EP-competing', firstOfSplit ? 2 : 16), rate('EP-ineligible', 0, false),
      ...(firstOfSplit ? [rate('EP-partial', 1)] : []),
    ] }] })
  })
  vi.stubGlobal('fetch', provider)
  const response = await quote(request({ items, deliveryAddress: address }))
  expect(response.status).toBe(200)
  const { options, subtotal } = await response.json()
  expect(subtotal).toBe(4000)
  expect(options).toEqual([{ id: expect.any(String), label: 'Standard delivery', parcelCount: parcels, amount: 850 * parcels }])
  const [selected] = options
  expect(provider).toHaveBeenCalledTimes(parcels)
  const body = { items, attempt: randomUUID(), deliveryAddress: address, shippingQuote: selected.id }
  expect((await checkout(request({ ...body, shippingQuote: selected.id.replace(/^./, 'z') }))).status).toBe(422)
  expect((await checkout(request({ ...body, deliveryAddress: { ...address, postcode: '50451' } }))).status).toBe(422)
  expect(create).not.toHaveBeenCalled()
  query.mockImplementation(async (sql: string) => ({
    rowCount: sql.includes('SELECT 1 FROM products_variants') ? 0 : sql.includes('SELECT id FROM products WHERE') ? 2 : 1,
    rows: sql.includes('INSERT INTO orders') ? [{ id: 42, status: 'pending' }] : [],
  }))
  create.mockResolvedValue({ id: 'cs_test_fixture', url: 'https://checkout.stripe.com/fixture', amount_total: 4000 + 850 * parcels, currency: 'myr', livemode: false })
  const expired = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000)
  try {
    expect((await checkout(request(body))).status).toBe(422)
    expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO orders'))).toBe(false)
    expect(create).not.toHaveBeenCalled()
  } finally { expired.mockRestore() }
  expect((await checkout(request(body))).status).toBe(200)
  const insert = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO orders'))
  expect(insert?.[1][2]).toBe(4000 + 850 * parcels)
  const plan = JSON.parse(insert?.[1][9])
  expect(plan).toMatchObject({ deliveryTerms: 'standard', shippingAmount: 850 * parcels })
  expect(plan.parcels.map((parcel: { rate: { service: string } }) => parcel.rate.service)).toEqual(Array(parcels).fill('EP-standard'))
  expect(create.mock.calls[0][0].line_items.at(-1)).toMatchObject({ quantity: 1, price_data: {
    unit_amount: 850 * parcels, product_data: { name: 'Standard delivery' },
  } })
})