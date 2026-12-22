// @vitest-environment node
import { getPayload } from 'payload'
import { afterEach, expect, it, vi } from 'vitest'
import config from '@/payload.config'
import { book, easyParcelConfig, quotes } from '@/staff/easyparcel'

const sender = { name: 'Sample', address: 'Sample address', phone: '1123456789', city: 'Sample city', postcode: '11950', state: 'MY-07' }
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

function sandbox() {
  vi.stubEnv('VERCEL_ENV', 'preview')
  vi.stubEnv('EASYPARCEL_MODE', 'test')
  vi.stubEnv('EASYPARCEL_SANDBOX_ACCOUNT_ID', '101')
  vi.stubEnv('EASYPARCEL_SANDBOX_SENDER', JSON.stringify(sender))
  vi.stubEnv('EASYPARCEL_SANDBOX_TOKEN', undefined)
  vi.stubEnv('EASYPARCEL_SANDBOX_CLIENT_ID', 'example-id')
  vi.stubEnv('EASYPARCEL_SANDBOX_CLIENT_SECRET', 'example-secret')
  vi.stubEnv('EASYPARCEL_SANDBOX_REFRESH_TOKEN', `seed-${crypto.randomUUID()}`)
  const settings = easyParcelConfig()!
  const draft = { sender: settings.sender, receiver: settings.sender, content: 'Shirt', value: 50,
    parcel: { weight: 1, width: 12, length: 20, height: 5 }, rates: [] }
  return { settings, draft }
}

it('shares concurrent refreshes, persists rotation, and retries a 401 booking with the same idempotency key', async () => {
  const { db: { pool } } = await getPayload({ config })
  const { settings, draft } = sandbox()
  const seed = process.env.EASYPARCEL_SANDBOX_REFRESH_TOKEN
  const grants: unknown[] = []
  const submissions: { body: unknown; key: string | null }[] = []
  let version = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
    const headers = new Headers(options.headers)
    if (url === 'https://api.easyparcel.com/oauth/token') {
      expect(options).toMatchObject({ method: 'POST', cache: 'no-store', redirect: 'error' })
      expect(headers.get('Authorization')).toBe(`Basic ${Buffer.from('example-id:example-secret').toString('base64')}`)
      expect(headers.get('Content-Type')).toBe('application/x-www-form-urlencoded')
      const form = new URLSearchParams(String(options.body))
      expect(form.get('grant_type')).toBe('refresh_token')
      grants.push(form.get('refresh_token'))
      const next = ++version
      return Response.json({ status_code: 200, data: { token_type: 'Bearer', expires_in: 3600,
        access_token: `access-${next}`, refresh_token: `rotated-${next}` } })
    }
    expect(headers.get('X-Account-Id')).toBe('101')
    if (url.endsWith('/quotations')) {
      expect(headers.get('Authorization')).toBe('Bearer access-1')
      return Response.json({ status_code: 200, data: [{ status: 'success', quotations: [] }] })
    }
    expect(url).toMatch(/\/submit_orders$/)
    submissions.push({ body: options.body, key: headers.get('Idempotency-Key') })
    if (headers.get('Authorization') === 'Bearer access-1') return new Response(null, { status: 401 })
    expect(headers.get('Authorization')).toBe('Bearer access-2')
    return Response.json({ status_code: 200, data: [{ order_details: { order_number: 'EI-one' },
      shipments: [{ status: 'success', shipment_number: 'ES-one' }] }] })
  }))
  const date = '2027-01-01'
  await expect(Promise.all([quotes(pool, settings, draft, date), quotes(pool, settings, draft, date)])).resolves.toEqual([[], []])
  expect(grants).toEqual([seed])
  await expect(book(pool, easyParcelConfig()!, draft, { service: 'EP-test', name: 'Sample', price: 5, date }, 'booking-1'))
    .resolves.toMatchObject({ shipment: 'ES-one' })
  expect(grants).toEqual([seed, 'rotated-1'])
  expect(submissions).toHaveLength(2)
  expect(submissions[0].key).toBe('booking-1')
  expect(submissions[1]).toEqual(submissions[0])
})

it('does not submit when OAuth fails and does not retry an uncertain booking', async () => {
  const { db: { pool } } = await getPayload({ config })
  const { settings, draft } = sandbox()
  const rate = { service: 'EP-test', name: 'Sample', price: 5, date: '2027-01-01' }
  let allow = false
  const fetchProvider = vi.fn(async (url: string) => {
    if (!url.endsWith('/oauth/token')) throw new Error('Fixture transport failure')
    return allow ? Response.json({ token_type: 'Bearer', expires_in: 3600, access_token: 'example-access' }) :
      Response.json({ error: 'secret fixture text' }, { status: 400 })
  })
  vi.stubGlobal('fetch', fetchProvider)
  await expect(book(pool, settings, draft, rate, 'booking-2')).rejects.toMatchObject({ kind: 'oauth_http', httpStatus: 400, message: 'EasyParcel request failed' })
  expect(fetchProvider).toHaveBeenCalledTimes(1)
  allow = true
  await expect(book(pool, settings, draft, rate, 'booking-2')).rejects.toMatchObject({ kind: 'network' })
  expect(fetchProvider.mock.calls.map(([url]) => url.split('/').at(-1))).toEqual(['token', 'token', 'submit_orders'])
})
