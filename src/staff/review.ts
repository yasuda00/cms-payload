import type { Payload } from 'payload'

import { canReview } from '@/collections/Staff'
import type { User } from '@/payload-types'

export async function reviewRequest(payload: Payload, user: User, id: number, decision: string) {
  if (!canReview(user) || !Number.isSafeInteger(id) || id <= 0 || id > 2147483647 ||
      (decision !== 'approved' && decision !== 'declined')) return false

  // Check scope and transition in the same write so concurrent reviews cannot overwrite a decision.
  const { rowCount } = await payload.db.pool.query(`
    UPDATE staff_requests
    SET status = $1, reviewer_id = $2, reviewed_at = now(), updated_at = now()
    WHERE id = $3 AND requester_id <> $2 AND status = 'pending'
      AND ($4::boolean OR department = ANY($5::enum_staff_requests_department[]))
  `, [decision, user.id, id, user.roles.includes('platform-admin'), user.departments ?? []])
  return rowCount === 1
}
