// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { easyParcelAccount } from '@/staff/easyparcel'

const sandbox = { mode: 'test', account: '101', prefix: 'EASYPARCEL_SANDBOX' }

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
