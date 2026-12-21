import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'

import { GET } from '@/app/(frontend)/api/checkout/status/route'
import { PaymentStatus } from '@/app/(frontend)/checkout/success/paymentStatus'
import { CART_KEY, SESSION_KEY } from '@/shop/cart'

const { count, query } = vi.hoisted(() => ({ count: vi.fn(), query: vi.fn() }))
vi.mock('payload', () => ({ getPayload: async () => ({ count, db: { pool: { query } } }) }))
vi.mock('@/payload.config', () => ({ default: {} }))
vi.mock('@/shop/stripe', () => ({ checkoutConfig: () => ({ mode: 'test' }) }))
vi.mock('@/shop/chip', async (original) => ({
  ...await original<typeof import('@/shop/chip')>(), chipConfig: () => ({}),
}))

const chip = '00000000-0000-4000-8000-000000000001'
const stripe = 'cs_test_fixture'
const request = (query: string) => new Request(`https://shop.example.com/api/checkout/status?${query}`)
let container: HTMLDivElement
let root: Root | undefined
function renderPayment(id: string, provider: 'stripe' | 'chip') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  root = createRoot(container)
  act(() => root!.render(createElement(PaymentStatus, { id, provider, mode: 'test' })))
}
const announcement = () => container.querySelector('[role="status"]')?.textContent

afterEach(() => {
  if (root) act(() => root!.unmount())
  root = undefined
  vi.useRealTimers()
  vi.unstubAllGlobals()
  count.mockReset()
  query.mockReset().mockResolvedValue({ rows: [] })
  localStorage.clear()
})

it.each([
  [`session=${stripe}`, 'stripe', { stripeSession: { equals: stripe } }],
  [`chip=${chip}`, 'chip', { chipReference: { equals: `shop-${chip}` } }],
])('checks paid orders for %s and returns only an uncached confirmation', async (query, provider, id) => {
  count.mockResolvedValueOnce({ totalDocs: 0 }).mockResolvedValueOnce({ totalDocs: 1 })
  const pending = await GET(request(query))
  expect(pending.headers.get('cache-control')).toBe('private, no-store')
  expect(await pending.json()).toEqual({ confirmed: false })
  expect(await (await GET(request(query))).json()).toEqual({ confirmed: true })
  expect(count).toHaveBeenCalledWith({ collection: 'orders', overrideAccess: true, where: {
    provider: { equals: provider }, status: { equals: 'paid' }, mode: { equals: 'test' }, ...id,
  } })
})

it('returns a private tracking link only after verified payment', async () => {
  const token = 'b8aec223-df25-4cc5-8be1-6af777bdcaef'
  count.mockResolvedValueOnce({ totalDocs: 0 }).mockResolvedValueOnce({ totalDocs: 1 })
  query.mockResolvedValueOnce({ rows: [{ token }] })
  expect(await (await GET(request(`session=${stripe}`))).json()).toEqual({ confirmed: false })
  expect(query).not.toHaveBeenCalled()
  expect(await (await GET(request(`session=${stripe}`))).json()).toEqual({ confirmed: true, tracking: `/orders/${token}` })
})

it.each(['session=cs_live_fixture', `session=${stripe}&session=${stripe}`, `session=${stripe}&chip=${chip}`])(
  'rejects invalid or ambiguous returns without querying orders: %s', async query => {
    expect((await GET(request(query))).status).toBe(400)
    expect(count).not.toHaveBeenCalled()
  },
)

it.each([true, false])('polls until confirmation and clears only a matching cart (matching: %s)', async matches => {
  vi.useFakeTimers()
  const fetchStatus = vi.fn()
    .mockResolvedValueOnce(Response.json({ confirmed: false }))
    .mockResolvedValueOnce(Response.json({ confirmed: true }))
  vi.stubGlobal('fetch', fetchStatus)
  localStorage.setItem(CART_KEY, '["cart"]')
  localStorage.setItem(SESSION_KEY, matches ? stripe : chip)
  renderPayment(stripe, 'stripe')
  expect(announcement()).toBe('Confirming payment…')
  expect(localStorage.getItem(CART_KEY)).toBe('["cart"]')
  await act(() => vi.advanceTimersByTimeAsync(2_000))
  expect(announcement()).toBe('Payment confirmed (test mode).')
  expect(localStorage.getItem(CART_KEY)).toBe(matches ? '[]' : '["cart"]')
  await act(() => vi.advanceTimersByTimeAsync(30_000))
  expect(fetchStatus).toHaveBeenCalledTimes(2)
})

it('times out a stalled request, offers a retry, and aborts on departure', async () => {
  vi.useFakeTimers()
  const fetchStatus = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(() => {}))
  vi.stubGlobal('fetch', fetchStatus)
  renderPayment(chip, 'chip')
  await act(() => vi.advanceTimersByTimeAsync(30_000))
  expect(announcement()).toContain('not confirmed yet')
  const calls = fetchStatus.mock.calls
  expect(calls[0][1].signal?.aborted).toBe(true)
  const retry = container.querySelector('button')
  expect(retry?.textContent).toBe('Check again')
  act(() => retry!.click())
  expect(announcement()).toBe('Confirming payment…')
  expect(calls[1][0]).toBe(`/api/checkout/status?chip=${chip}`)
  act(() => root!.unmount())
  root = undefined
  expect(calls[1][1].signal?.aborted).toBe(true)
})
