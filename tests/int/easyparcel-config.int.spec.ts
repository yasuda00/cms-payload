// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { easyParcelAccount, easyParcelConfig, easyParcelWebhookSecret } from '@/staff/easyparcel'

const sandbox = { mode: 'test', account: '101', prefix: 'EASYPARCEL_SANDBOX' } as const

afterEach(() => vi.unstubAllEnvs())

it.each([
  ['production', 'sandbox', undefined, sandbox],
  ['production', undefined, 'true', sandbox],
  ['production', 'test', 'true', sandbox],
  ['production', undefined, undefined, null],
  ['production', '', 'true', null],
  ['preview', undefined, undefined, sandbox],
  ['preview', 'live', undefined, null],
  ['production', 'live', undefined, { mode: 'live', account: '202', prefix: 'EASYPARCEL_LIVE' }],
] as const)('selects shipping for %s with mode %s and legacy flag %s', (deployment, mode, legacy, expected) => {
  vi.stubEnv('VERCEL_ENV', deployment)
  vi.stubEnv('EASYPARCEL_MODE', mode)
  vi.stubEnv('EASYPARCEL_ENABLE_PRODUCTION', legacy)
  vi.stubEnv('EASYPARCEL_SANDBOX_ACCOUNT_ID', '101')
  vi.stubEnv('EASYPARCEL_LIVE_ACCOUNT_ID', '202')
  expect(easyParcelAccount()).toEqual(expected)
})

it('uses one production sandbox setting for OAuth and automatic tracking', () => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('EASYPARCEL_MODE', 'sandbox')
  vi.stubEnv('EASYPARCEL_ENABLE_PRODUCTION', undefined)
  vi.stubEnv('EASYPARCEL_SANDBOX_ACCOUNT_ID', '101')
  vi.stubEnv('EASYPARCEL_SANDBOX_SENDER', JSON.stringify({ name: 'Sample', address: 'Sample address',
    phone: '1123456789', city: 'Sample city', postcode: '11950', state: 'MY-07' }))
  vi.stubEnv('PAYLOAD_SECRET', 'fixture')
  vi.stubEnv('EASYPARCEL_SANDBOX_TOKEN', undefined)
  vi.stubEnv('EASYPARCEL_SANDBOX_WEBHOOK_SECRET', undefined)
  vi.stubEnv('EASYPARCEL_SANDBOX_OAUTH', JSON.stringify({ clientId: 'id', clientSecret: 'secret',
    refreshToken: 'seed', webhookSecret: 'webhook' }))
  expect(easyParcelConfig()?.oauth).toMatchObject({ mode: 'test', clientId: 'id', clientSecret: 'secret', seed: 'seed' })
  expect(easyParcelWebhookSecret(sandbox.prefix)).toBe('webhook')
  vi.stubEnv('EASYPARCEL_SANDBOX_TOKEN', 'old-token')
  vi.stubEnv('EASYPARCEL_SANDBOX_OAUTH', '{}')
  expect(easyParcelConfig()).toBeNull()
  expect(easyParcelWebhookSecret(sandbox.prefix)).toBeUndefined()
})
