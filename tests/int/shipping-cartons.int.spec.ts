// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { getPayload } from 'payload'
import { expect, it } from 'vitest'
import config from '@/payload.config'
import type { User } from '@/payload-types'

it('lets Store Operations manage cartons but denies guests and other departments', async () => {
  const payload = await getPayload({ config })
  const operator = { id: 1, collection: 'users', roles: ['staff'], departments: ['Store Operations'] } as User
  const hr = { ...operator, departments: ['HR'] as User['departments'] }
  const data = { name: randomUUID(), innerLength: 25, innerWidth: 11, innerHeight: 9,
    outerLength: 26, outerWidth: 12, outerHeight: 10, tareWeight: 0.2, maxWeight: 2, active: true }
  const access = { collection: 'shipping-cartons', overrideAccess: false } as const
  await expect(payload.find(access)).rejects.toMatchObject({ status: 403 })
  await expect(payload.create({ ...access, user: hr, data })).rejects.toMatchObject({ status: 403 })
  await expect(payload.create({ ...access, user: operator, data: { ...data, outerLength: 24 } })).rejects.toMatchObject({ status: 400 })
  const carton = await payload.create({ ...access, user: operator, data })
  try {
    expect((await payload.findByID({ ...access, user: operator, id: carton.id })).active).toBe(true)
    await expect(payload.update({ ...access, id: carton.id, user: operator, data: { maxWeight: 0.1 } })).rejects.toMatchObject({ status: 400 })
    const retired = await payload.update({ ...access, id: carton.id, user: operator, data: { active: false } })
    expect(retired.active).toBe(false)
  } finally {
    await payload.delete({ collection: 'shipping-cartons', id: carton.id })
  }
})
