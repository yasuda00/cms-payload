import type { CollectionConfig } from 'payload'
import { Forbidden } from 'payload'

import { isPlatformAdmin } from '../access/isPlatformAdmin'

export const departments = ['HR', 'IT', 'Finance', 'Merchandising', 'Marketing', 'Store Operations', 'Customer Support'] as const

export const Users: CollectionConfig = {
  slug: 'users',
  admin: { useAsTitle: 'email' },
  auth: true,
  access: {
    admin: isPlatformAdmin,
    create: isPlatformAdmin,
    read: ({ req }) =>
      isPlatformAdmin({ req }) || (req.user ? { id: { equals: req.user.id } } : false),
    update: isPlatformAdmin,
    delete: isPlatformAdmin,
    unlock: isPlatformAdmin,
  },
  hooks: {
    beforeOperation: [({ args, operation, req }) => {
      // The built-in first-registration operation bypasses collection access.
      if (operation === 'create' && !isPlatformAdmin({ req }) && req.payloadAPI !== 'local') {
        throw new Forbidden(req.t)
      }
      return args
    }],
  },
  fields: [
    {
      name: 'roles',
      type: 'select',
      hasMany: true,
      required: true,
      defaultValue: ['staff'],
      options: [
        { label: 'Platform admin', value: 'platform-admin' },
        { label: 'Staff', value: 'staff' },
        { label: 'Department reviewer', value: 'reviewer' },
      ],
      access: { create: isPlatformAdmin, update: isPlatformAdmin },
    },
    {
      name: 'departments',
      type: 'select',
      hasMany: true,
      options: [...departments],
      access: { create: isPlatformAdmin, update: isPlatformAdmin },
    },
  ],
}
