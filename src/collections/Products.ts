import type { CollectionConfig } from 'payload'

import { canManageMerchandising } from '../access/canManageMerchandising'

const nonnegativeInteger = (value: unknown) =>
  (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) ||
  'Enter a nonnegative whole number.'

export const Products: CollectionConfig = {
  slug: 'products',
  admin: {
    group: 'Storefront',
    useAsTitle: 'name',
    defaultColumns: ['name', 'status', 'price', 'currency', 'updatedAt'],
  },
  access: {
    read: ({ req }) => canManageMerchandising({ req }) || { status: { equals: 'published' } },
    create: canManageMerchandising,
    update: canManageMerchandising,
    delete: canManageMerchandising,
  },
  fields: [
    { name: 'name', type: 'text', required: true, index: true },
    { name: 'slug', type: 'text', required: true, unique: true, index: true },
    { name: 'description', type: 'textarea' },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'draft',
      options: [
        { label: 'Draft', value: 'draft' },
        { label: 'Published', value: 'published' },
      ],
      admin: { position: 'sidebar' },
    },
    {
      name: 'currency',
      type: 'text',
      required: true,
      validate: (value: unknown) =>
        (typeof value === 'string' && Intl.supportedValuesOf('currency').includes(value)) ||
        'Enter an uppercase currency code, such as MYR.',
    },
    {
      name: 'price',
      type: 'number',
      required: true,
      min: 0,
      validate: nonnegativeInteger,
      admin: { description: 'In the currency’s smallest unit (e.g. 1200 for MYR 12.00).' },
    },
    {
      name: 'category',
      type: 'relationship',
      relationTo: 'categories',
      required: true,
      admin: { position: 'sidebar' },
    },
    {
      name: 'image',
      type: 'upload',
      relationTo: 'media',
      filterOptions: { visibility: { equals: 'public' } },
    },
    {
      name: 'variants',
      type: 'array',
      fields: [
        { name: 'name', type: 'text', required: true },
        { name: 'sku', type: 'text', required: true },
        { name: 'price', type: 'number', min: 0, validate: (value: unknown) =>
          value == null || nonnegativeInteger(value) },
        {
          name: 'inventory',
          type: 'number',
          required: true,
          min: 0,
          defaultValue: 0,
          validate: nonnegativeInteger,
          access: { read: canManageMerchandising },
        },
      ],
    },
  ],
}