import { afterEach, expect, it, vi } from 'vitest'
import { Cart } from '@/app/(frontend)/cart/controls'
import { CART_KEY } from '@/shop/cart'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

it.each(['stripe', 'chip'] as const)('sends the shared delivery address with %s checkout', async provider => {
  localStorage.setItem(CART_KEY, JSON.stringify([
    { productId: 1, variantId: null, price: 1200, currency: 'MYR', name: 'Sample item', quantity: 1 },
  ]))
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ error: 'Fixture stop' }, { status: 409 }))
  vi.stubGlobal('fetch', request)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    await act(async () => root.render(createElement(Cart, { mode: 'test', chipEnabled: true, awaitingPayment: false })))
    const form = container.querySelector('form')!
    const submit = (value: string) => act(async () => {
      const submitter = form.querySelector<HTMLButtonElement>(`button[value="${value}"]`)!
      form.dispatchEvent(new SubmitEvent('submit', { submitter, bubbles: true, cancelable: true }))
    })
    const error = () => container.querySelector('[role="alert"]')?.textContent
    await submit('stripe')
    expect(error()).toMatch(/Enter the recipient name/)
    expect(request).not.toHaveBeenCalled()

    for (const [name, value] of Object.entries({
      name: 'Sample Recipient', phone: '011-2345 6789', address: 'Sample Street',
      city: 'George Town', postcode: '11950', state: 'MY-07',
      ...(provider === 'chip' && { email: 'buyer@example.test' }),
    })) (form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement).value = value
    await submit(provider)
    expect(error()).toBe('Fixture stop')
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
  expect(request).toHaveBeenCalledTimes(1)
  const [url, init] = request.mock.calls[0]
  expect(url).toBe('/api/checkout')
  const body = JSON.parse(String(init.body))
  expect(body).toMatchObject({ provider, deliveryAddress: {
    name: 'Sample Recipient', phone: '1123456789', address: 'Sample Street', address2: '',
    city: 'George Town', postcode: '11950', state: 'MY-07',
  } })
  if (provider === 'chip') expect(body.email).toBe('buyer@example.test')
  else expect(body).not.toHaveProperty('email')
  expect(Object.values(localStorage)).not.toContainEqual(expect.stringContaining('Sample Street'))
})
