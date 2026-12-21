'use server'

import { redirect } from 'next/navigation'

import { departments } from '@/collections/Users'
import { fulfillOrder } from '@/staff/fulfillment'
import { reviewRequest } from '@/staff/review'
import { staffSession } from '@/staff/session'

export async function submitRequest(form: FormData) {
  const { payload, user } = await staffSession()
  if (!user) redirect('/staff')
  const department = departments.find(value => value === form.get('department'))
  const title = form.get('title')
  const details = form.get('details')
  if (!department || typeof title !== 'string' || !title.trim() || title.trim().length > 160 ||
      typeof details !== 'string' || !details.trim() || details.trim().length > 5000) {
    redirect('/staff?result=invalid#new-request')
  }
  await payload.create({
    collection: 'staff-requests', user, overrideAccess: false, depth: 0,
    data: { department, title: title.trim(), details: details.trim(), requester: user.id, status: 'pending' },
  })
  redirect('/staff?result=submitted#my-requests')
}

export async function decideRequest(form: FormData) {
  const { payload, user } = await staffSession()
  if (!user) redirect('/staff')
  const id = form.get('id')
  const decision = form.get('decision')
  const changed = typeof id === 'string' && /^\d+$/.test(id) && typeof decision === 'string' &&
    await reviewRequest(payload, user, Number(id), decision)
  redirect(`/staff?result=${changed ? 'reviewed' : 'not-reviewed'}#review-queue`)
}

export async function markOrderFulfilled(form: FormData) {
  const { payload, user } = await staffSession()
  if (!user) redirect('/staff')
  const id = form.get('id')
  const changed = typeof id === 'string' && /^\d+$/.test(id) &&
    await fulfillOrder(payload, user, Number(id))
  redirect(`/staff?result=${changed ? 'fulfilled' : 'not-fulfilled'}#fulfillment`)
}
