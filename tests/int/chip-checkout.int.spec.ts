// @vitest-environment node
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { getPayload } from 'payload'
import { expect, it, vi } from 'vitest'

import config from '@/payload.config'
import { POST as checkout } from '@/app/(frontend)/api/checkout/route'
import { POST as callback } from '@/app/(frontend)/api/chip/webhook/route'
import { GET as reconcile } from '@/app/(frontend)/api/checkout/reconcile/route'

it.each(['paid', 'expired'] as const)('settles a CHIP sandbox reservation as %s', async (outcome) => {
  const payload = await getPayload({ config })
  const attempt = randomUUID()
  const id = randomUUID()
  const brand_id = randomUUID()
  const origin = 'https://shop.example.com'
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  vi.stubEnv('SHOP_URL', origin)
  vi.stubEnv('CHIP_TEST_SECRET_KEY', 'fixture-only')
  vi.stubEnv('CHIP_BRAND_ID', brand_id)
  vi.stubEnv('CHIP_PUBLIC_KEY', publicKey.export({ type: 'spki', format: 'pem' }).toString())
  vi.stubEnv('CRON_SECRET', 'fixture-only')
  const category = await payload.create({ collection: 'categories', data: { name: attempt, slug: attempt } })
  const product = await payload.create({ collection: 'products', data: {
    name: 'Shirt', slug: attempt, category: category.id, status: 'published', currency: 'MYR', price: 1500,
    variants: [{ name: 'Small', sku: attempt, inventory: 2 }],
  } })
  const reference = `shop-${attempt}`
  const purchase = { id, brand_id, reference, is_test: true, status: 'created',
    checkout_url: `https://gate.chip-in.asia/p/${id}/`, purchase: { currency: 'MYR', total: 3000 } }
  const transport = vi.fn(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    if (path.endsWith('/payment_methods/')) return Response.json({ available_payment_methods: ['fpx', 'dnqr', 'duitnow_qr', 'visa'] })
    if (path.endsWith(`/purchases/${id}/`)) return Response.json(purchase)
    expect(path).toBe('/api/v1/purchases/')
    expect(JSON.parse(String(init.body))).toMatchObject({ brand_id, reference,
      payment_method_whitelist: ['fpx', 'dnqr'], success_callback: `${origin}/api/chip/webhook`,
      success_redirect: `${origin}/checkout/success?chip=${attempt}`,
      purchase: { due_strict: true, products: [{ name: 'Shirt — Small', price: 1500, quantity: 2 }] },
    })
    return Response.json(purchase, { status: 201 })
  })
  vi.stubGlobal('fetch', transport)
  const where = { chipReference: { equals: reference } }
  const order = async () => (await payload.find({ collection: 'orders', where })).docs[0]
  const deliveryAddress = { name: 'Sample Recipient', phone: '+60 11-2345 6789', address: 'Sample Street', city: 'George Town', postcode: '11950', state: 'MY-07' }
  const start = (price = 1500, address: unknown = deliveryAddress) => checkout(new Request(`${origin}/api/checkout`, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'chip', attempt, email: 'buyer@example.com', deliveryAddress: address, items: [
      { productId: product.id, variantId: product.variants![0].id, name: 'Untrusted name', price, currency: 'MYR', quantity: 2 },
    ] }),
  }))
  const deliver = (fields = {}, signed = true) => {
    const body = JSON.stringify({ ...purchase, event_type: 'purchase.paid', status: 'paid', ...fields })
    return callback(new Request(`${origin}/api/chip/webhook`, { method: 'POST', body,
      headers: { 'x-signature': signed ? sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64') : 'invalid' },
    }))
  }
  try {
    expect((await start(1)).status).toBe(409)
    expect((await start(1500, { ...deliveryAddress, postcode: '123' })).status).toBe(400)
    expect(transport).not.toHaveBeenCalled()
    const started = await start()
    expect(started.status).toBe(200)
    expect(await started.json()).toEqual({ url: purchase.checkout_url, session: attempt })
    expect((await start()).status).toBe(200)
    expect((await start(1500, { ...deliveryAddress, name: 'Different Recipient' })).status).toBe(409)
    expect(transport.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1)
    expect((await deliver({}, false)).status).toBe(400)
    expect((await deliver({ is_test: false })).status).toBe(400)
    expect((await deliver({ purchase: { total: 1, currency: 'MYR' } })).status).toBe(400)
    expect(await order()).toMatchObject({ provider: 'chip', status: 'pending', mode: 'test', currency: 'myr', chipPurchaseId: id })
    await payload.db.pool.query(`UPDATE orders SET checkout_expires_at = now() - interval '1 minute' WHERE chip_reference = $1`, [reference])
    const job = (authorized = true) => reconcile(new Request(`${origin}/api/checkout/reconcile`, {
      headers: authorized ? { authorization: 'Bearer fixture-only' } : {},
    }))
    expect((await job(false)).status).toBe(401)
    purchase.status = 'pending_execute'
    expect((await job()).status).toBe(200)
    expect((await order()).status).toBe('pending')
    expect((await payload.db.pool.query(`SELECT quantity FROM inventory_reservations WHERE order_id = $1`, [(await order()).id])).rows)
      .toEqual([{ quantity: 2 }])
    if (outcome === 'expired') {
      purchase.status = 'expired'
      expect(await (await job()).json()).toMatchObject({ settled: 1 })
      expect((await order()).status).toBe('expired')
      expect((await start()).status).toBe(410)
      expect((await payload.db.pool.query(`SELECT quantity FROM inventory_reservations WHERE order_id = $1`, [(await order()).id])).rows)
        .toEqual([])
      expect((await payload.findByID({ collection: 'products', id: product.id })).variants?.[0].inventory).toBe(2)
      return
    }
    expect((await Promise.all([deliver(), deliver()])).map(response => response.status)).toEqual([204, 204])
    const paid = await order()
    expect(paid.status).toBe('paid')
    expect(paid.deliveryAddress).toEqual({ ...deliveryAddress, phone: '1123456789', address2: '' })
    expect((await payload.findByID({ collection: 'products', id: product.id })).variants?.[0].inventory).toBe(0)
    expect(await (await start()).json()).toEqual({ url: `${origin}/checkout/success?chip=${attempt}`, session: attempt })
    expect((await deliver()).status).toBe(204)
    expect(await order()).toEqual(paid)
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await payload.delete({ collection: 'orders', where })
    await payload.delete({ collection: 'products', id: product.id })
    await payload.delete({ collection: 'categories', id: category.id })
  }
})
