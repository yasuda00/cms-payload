import { afterAll, beforeAll, expect, it } from 'vitest'
import { getPayload, type Payload } from 'payload'
import { randomUUID } from 'node:crypto'

import config from '@/payload.config'
import type { User } from '@/payload-types'
import { reviewRequest } from '@/staff/review'

let payload: Payload
let staff: User, hr: User, itReviewer: User, admin: User
const requests: number[] = []
const users: number[] = []
let policy: number | undefined

beforeAll(async () => {
  payload = await getPayload({ config })
  async function createUser(roles: User['roles'], departments: User['departments'] = []) {
    const user = await payload.create({ collection: 'users', data: {
      email: `${randomUUID()}@example.test`, password: randomUUID(), roles, departments,
    } })
    users.push(user.id)
    return user
  }
  staff = await createUser(['staff'])
  hr = await createUser(['reviewer'], ['HR'])
  itReviewer = await createUser(['reviewer'], ['IT'])
  admin = await createUser(['platform-admin'])
})

afterAll(async () => {
  if (!payload) return
  if (policy) await payload.delete({ collection: 'staff-policies', id: policy })
  for (const id of requests) await payload.delete({ collection: 'staff-requests', id })
  for (const id of users) await payload.delete({ collection: 'users', id })
})

it('restricts policies to authenticated staff and policy writes to platform admins', async () => {
  const data = { title: 'Example policy', body: 'For staff only' }
  const options = { collection: 'staff-policies', overrideAccess: false } as const
  await expect(payload.create({ ...options, user: staff, data })).rejects.toMatchObject({ status: 403 })
  policy = (await payload.create({ ...options, user: admin, data })).id
  await expect(payload.find(options)).rejects.toMatchObject({ status: 403 })
  expect(await payload.findByID({ ...options, id: policy, user: staff })).toMatchObject(data)
})

it('binds submissions to the caller, scopes request reads and records only one decision', async () => {
  const options = { collection: 'staff-requests', overrideAccess: false, depth: 0 } as const
  const data = { title: 'Example request', details: 'Staff only', department: 'HR', requester: hr.id,
    status: 'approved', reviewer: itReviewer.id, reviewedAt: new Date().toISOString() } as const
  await expect(payload.create({ ...options, data })).rejects.toMatchObject({ status: 403 })
  const request = await payload.create({ ...options, user: staff, data })
  requests.push(request.id)
  expect(request).toMatchObject({ requester: staff.id, status: 'pending', reviewer: null, reviewedAt: null })
  await expect(payload.find(options)).rejects.toMatchObject({ status: 403 })
  const lookup = { ...options, where: { id: { equals: request.id } } }
  for (const user of [staff, hr, admin]) expect((await payload.find({ ...lookup, user })).totalDocs).toBe(1)
  expect((await payload.find({ ...lookup, user: itReviewer })).totalDocs).toBe(0)
  await expect(payload.update({ ...options, user: admin, id: request.id, data: { status: 'approved' } }))
    .rejects.toMatchObject({ status: 403 })
  expect(await reviewRequest(payload, itReviewer, request.id, 'approved')).toBe(false)
  expect(await reviewRequest(payload, staff, request.id, 'approved')).toBe(false)
  const own = await payload.create({ ...options, user: hr, data })
  requests.push(own.id)
  expect(await reviewRequest(payload, hr, own.id, 'approved')).toBe(false)
  expect(await Promise.all([
    reviewRequest(payload, hr, request.id, 'approved'),
    reviewRequest(payload, admin, request.id, 'declined'),
  ]).then(results => results.filter(Boolean))).toEqual([true])
  const decided = await payload.findByID({ ...options, user: staff, id: request.id })
  expect(decided).toMatchObject(decided.status === 'approved'
    ? { status: 'approved', reviewer: hr.id } : { status: 'declined', reviewer: admin.id })
  expect(decided.reviewedAt).toBeTruthy()
})
