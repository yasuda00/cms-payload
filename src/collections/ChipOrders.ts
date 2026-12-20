import type { CollectionConfig } from 'payload'

import { isPlatformAdmin } from '../access/isPlatformAdmin'

export const ChipOrders: CollectionConfig = {
  slug: 'chip-orders',
  lockDocuments: false,
  admin: { group: 'Storefront', useAsTitle: 'purchaseId', defaultColumns: ['purchaseId', 'status', 'amount', 'createdAt'] },
  access: { read: isPlatformAdmin, create: () => false, update: () => false, delete: () => false },
  fields: [
    { name: 'reference', type: 'text', required: true, unique: true },
    { name: 'purchaseId', type: 'text', unique: true },
    { name: 'status', type: 'select', required: true, options: ['pending', 'paid'], defaultValue: 'pending' },
    { name: 'amount', type: 'number', required: true },
    { name: 'items', type: 'json', required: true },
  ],
}
