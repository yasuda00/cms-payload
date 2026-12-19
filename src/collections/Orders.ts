import type { CollectionConfig } from 'payload'

import { isPlatformAdmin } from '../access/isPlatformAdmin'

export const Orders: CollectionConfig = {
  slug: 'orders',
  lockDocuments: false,
  admin: {
    group: 'Storefront',
    useAsTitle: 'stripeSession',
    defaultColumns: ['mode', 'status', 'amount', 'currency', 'createdAt'],
  },
  access: {
    read: isPlatformAdmin,
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  fields: [
    { name: 'stripeSession', type: 'text', required: true, unique: true },
    { name: 'mode', type: 'select', required: true, options: ['test', 'live'], index: true },
    { name: 'status', type: 'select', required: true, options: ['pending', 'paid'], defaultValue: 'pending' },
    { name: 'amount', type: 'number', required: true },
    { name: 'currency', type: 'text', required: true },
    { name: 'items', type: 'json', required: true },
  ],
}
