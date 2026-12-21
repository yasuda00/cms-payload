// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { getPayload } from 'payload'
import Stripe from 'stripe'
import { expect, it, vi } from 'vitest'

import config from '@/payload.config'
import { POST as checkout } from '@/app/(frontend)/api/checkout/route'
import { POST as webhook } from '@/app/(frontend)/api/stripe/webhook/route'
import { fulfillmentQueue, fulfillOrder, orderLines } from '@/staff/fulfillment'

const { create } = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock('@/shop/stripe', async (original) => {
  const actual = await original<typeof import('@/shop/stripe')>()
  return { ...actual, checkoutConfig: () => ({
    stripe: { checkout: { sessions: { create } }, webhooks: Stripe.webhooks },
    origin: 'http://localhost:3000', mode: 'test', webhookSecret: 'whsec_local_fixture',
  }) }
})

it('prices a published variant on the server and records payment once after a valid matching event', async () => {
  const payload = await getPayload({ config })
  const key = randomUUID()
  const session = `cs_test_${key.replaceAll('-', '')}`
  const category = await payload.create({ collection: 'categories', data: { name: key, slug: key } })
  const product = await payload.create({ collection: 'products', data: {
    name: 'Shirt', slug: key, status: 'published', currency: 'MYR', price: 1200, category: category.id,
    variants: [{ name: 'Small', sku: key, price: 1500, inventory: 2 }],
  } })
  const item = { name: 'Untrusted name', productId: product.id, variantId: product.variants![0].id,
    price: 1500, currency: 'MYR', quantity: 2 }
  const start = (line = item) => checkout(new Request('http://localhost:3000/api/checkout', {
    method: 'POST', headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
    body: JSON.stringify({ items: [line], attempt: key }),
  }))
  const where = { stripeSession: { equals: session } }
  const operator = await payload.create({ collection: 'users', data: {
    email: `${key}@example.test`, password: randomUUID(), roles: ['staff'], departments: ['Store Operations'],
  } })
  const otherStaff = { ...operator, departments: ['IT'] as ['IT'] }
  const queue = async () => (await fulfillmentQueue(payload, operator, 1))!.docs
  const order = async () => (await payload.find({ collection: 'orders', where })).docs[0]
  const delivery = (values = {}, signed = true) => {
    const body = JSON.stringify({ type: 'checkout.session.completed', livemode: false, data: { object: {
      id: session, mode: 'payment', status: 'complete', payment_status: 'paid', livemode: false,
      amount_total: 3000, currency: 'myr', ...values,
    } } })
    const signature = signed ? Stripe.webhooks.generateTestHeaderString({ payload: body, secret: 'whsec_local_fixture' }) : 'invalid'
    return webhook(new Request('http://localhost:3000/api/stripe/webhook', {
      method: 'POST', body, headers: { 'stripe-signature': signature },
    }))
  }
  try {
    expect((await start({ ...item, price: 1 })).status).toBe(409)
    expect((await start({ ...item, quantity: 3 })).status).toBe(409)
    expect(create).not.toHaveBeenCalled()
    create.mockResolvedValue({ id: session, url: 'https://checkout.stripe.com/fixture', status: 'open',
      amount_total: 3000, currency: 'myr', livemode: false })
    expect((await start()).status).toBe(200)
    expect((await start()).status).toBe(200)
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      success_url: 'http://localhost:3000/checkout/success?session={CHECKOUT_SESSION_ID}',
      line_items: [{ quantity: 2,
      price_data: { currency: 'myr', unit_amount: 1500, product_data: { name: 'Shirt — Small' } } }] }),
    { idempotencyKey: `shop-test-${key}` })
    expect((await payload.count({ collection: 'orders', where })).totalDocs).toBe(1)
    expect((await delivery({}, false)).status).toBe(400)
    expect((await delivery({ amount_total: 1 })).status).toBe(400)
    expect((await delivery({ livemode: true })).status).toBe(400)
    expect((await delivery({ payment_status: 'unpaid' })).status).toBe(204)
    const pending = await order()
    expect(pending.status).toBe('pending')
    expect(await queue()).not.toContainEqual(expect.objectContaining({ id: pending.id }))
    expect(await fulfillOrder(payload, operator, pending.id)).toBe(false)
    expect((await Promise.all([delivery(), delivery()])).map(response => response.status)).toEqual([204, 204])
    const paid = await order()
    expect(paid.status).toBe('paid')
    expect((await delivery()).status).toBe(204)
    expect(await order()).toEqual(paid)
    expect(await fulfillmentQueue(payload, otherStaff, 1)).toBeNull()
    expect(await fulfillOrder(payload, otherStaff, paid.id)).toBe(false)
    await expect(payload.findByID({ collection: 'orders', id: paid.id, user: operator, overrideAccess: false }))
      .rejects.toMatchObject({ status: 403 })
    await expect(payload.update({ collection: 'orders', id: paid.id, user: operator, overrideAccess: false,
      data: { status: 'pending' } })).rejects.toMatchObject({ status: 403 })
    const card = (await queue()).find(doc => doc.id === paid.id)
    expect(card?.provider).toBe('stripe')
    expect(card).not.toHaveProperty('stripeSession')
    expect(orderLines(card?.items)).toEqual([{ name: 'Shirt — Small', quantity: 2 }])
    const live = await payload.create({ collection: 'orders', data: {
      provider: 'stripe', mode: 'live', status: 'paid', amount: paid.amount, currency: paid.currency, items: paid.items,
    } })
    try {
      expect(await queue()).not.toContainEqual(expect.objectContaining({ id: live.id }))
      expect(await fulfillOrder(payload, operator, live.id)).toBe(false)
    } finally {
      await payload.delete({ collection: 'orders', id: live.id })
    }
    expect((await Promise.all([fulfillOrder(payload, operator, paid.id), fulfillOrder(payload, operator, paid.id)]))
      .filter(Boolean)).toEqual([true])
    expect(await queue()).not.toContainEqual(expect.objectContaining({ id: paid.id }))
    const fulfilled = await payload.findByID({ collection: 'orders', id: paid.id, depth: 0 })
    expect(fulfilled).toMatchObject({ status: 'paid', fulfilledBy: operator.id, fulfilledAt: expect.any(String) })
    expect((await delivery()).status).toBe(204)
    expect(await payload.findByID({ collection: 'orders', id: paid.id, depth: 0 })).toEqual(fulfilled)
    expect((await payload.findByID({ collection: 'products', id: product.id })).variants?.[0].inventory).toBe(2)
  } finally {
    await payload.delete({ collection: 'orders', where })
    await payload.delete({ collection: 'users', id: operator.id })
    await payload.delete({ collection: 'products', id: product.id })
    await payload.delete({ collection: 'categories', id: category.id })
  }
})
