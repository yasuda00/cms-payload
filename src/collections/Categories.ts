import type { CollectionConfig } from 'payload'

import { canManageMerchandising } from '../access/canManageMerchandising'

export const Categories: CollectionConfig = {
  slug: 'categories',
  admin: {
    group: 'Storefront',
    useAsTitle: 'name',
  },
  access: {
    read: () => true,
    create: canManageMerchandising,
    update: canManageMerchandising,
    delete: canManageMerchandising,
  },
  fields: [
    { name: 'name', type: 'text', required: true, index: true },
    { name: 'slug', type: 'text', required: true, unique: true, index: true },
  ],
}