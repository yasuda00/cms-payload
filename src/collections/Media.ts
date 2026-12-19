import type { CollectionConfig } from 'payload'

import { isPlatformAdmin } from '../access/isPlatformAdmin'

export const Media: CollectionConfig = {
  slug: 'media',
  access: {
    read: ({ req }) => isPlatformAdmin({ req }) || { visibility: { equals: 'public' } },
    create: isPlatformAdmin,
    update: isPlatformAdmin,
    delete: isPlatformAdmin,
  },
  fields: [
    {
      name: 'alt',
      type: 'text',
      required: true,
    },
    {
      name: 'visibility',
      type: 'select',
      required: true,
      defaultValue: 'internal',
      options: [
        { label: 'Public', value: 'public' },
        { label: 'Internal', value: 'internal' },
      ],
    },
  ],
  upload: true,
}
