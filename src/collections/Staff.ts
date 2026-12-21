import type { Access, CollectionConfig } from 'payload'

import { isPlatformAdmin } from '../access/isPlatformAdmin'
import type { User } from '../payload-types'
import { departments } from './Users'

export const isStaff = (user?: User | null): user is User =>
  Boolean(user?.roles?.some(role => role === 'staff' || role === 'reviewer' || role === 'platform-admin'))

export const canReview = (user: User) =>
  user.roles.includes('platform-admin') || (user.roles.includes('reviewer') && Boolean(user.departments?.length))

const readRequests: Access = ({ req }) => {
  const { user } = req
  if (!isStaff(user)) return false
  if (isPlatformAdmin({ req })) return true
  const own = { requester: { equals: user.id } }
  return canReview(user) ? { or: [own, { department: { in: user.departments } }] } : own
}

export const StaffPolicies: CollectionConfig = {
  slug: 'staff-policies',
  lockDocuments: false,
  admin: { group: 'Staff', useAsTitle: 'title' },
  access: {
    read: ({ req }) => isStaff(req.user),
    create: isPlatformAdmin,
    update: isPlatformAdmin,
    delete: isPlatformAdmin,
  },
  fields: [
    { name: 'title', type: 'text', required: true, maxLength: 160 },
    { name: 'body', type: 'textarea', required: true },
  ],
}

export const StaffRequests: CollectionConfig = {
  slug: 'staff-requests',
  lockDocuments: false,
  admin: { group: 'Staff', useAsTitle: 'title' },
  access: {
    read: readRequests,
    create: ({ req }) => isStaff(req.user),
    update: () => false,
    delete: () => false,
  },
  hooks: {
    beforeValidate: [({ data, operation, req }) => {
      if (operation === 'create' && data && req.user) {
        return { ...data, requester: req.user.id, status: 'pending', reviewer: null, reviewedAt: null }
      }
      return data
    }],
  },
  fields: [
    { name: 'department', type: 'select', required: true, options: [...departments], index: true },
    { name: 'title', type: 'text', required: true, maxLength: 160 },
    { name: 'details', type: 'textarea', required: true, maxLength: 5000 },
    { name: 'requester', type: 'relationship', relationTo: 'users', required: true, index: true },
    { name: 'status', type: 'select', required: true, options: ['pending', 'approved', 'declined'], defaultValue: 'pending', index: true },
    { name: 'reviewer', type: 'relationship', relationTo: 'users' },
    { name: 'reviewedAt', type: 'date' },
  ],
}
