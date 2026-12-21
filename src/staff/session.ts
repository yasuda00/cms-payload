import { headers } from 'next/headers'
import { getPayload } from 'payload'

import config from '@/payload.config'
import { isStaff } from '@/collections/Staff'

export async function staffSession() {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  return { payload, user: isStaff(user) ? user : null }
}
