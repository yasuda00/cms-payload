import type { CollectionConfig } from 'payload'

import { isPlatformAdmin } from '../access/isPlatformAdmin'

export const Orders: CollectionConfig = {
  slug: 'orders',
  lockDocuments: false,
  admin: {
    group: 'Storefront',
    defaultColumns: ['id', 'provider', 'mode', 'status', 'fulfilledAt', 'amount', 'currency', 'createdAt'],
  },
  access: {
    read: isPlatformAdmin,
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  fields: [
    { name: 'provider', type: 'select', required: true, defaultValue: 'stripe', options: ['stripe', 'chip'] },
    { name: 'stripeSession', type: 'text', unique: true },
    { name: 'chipReference', type: 'text', unique: true },
    { name: 'chipPurchaseId', type: 'text', unique: true },
    { name: 'checkoutAttempt', type: 'text', unique: true },
    { name: 'checkoutExpiresAt', type: 'date' },
    { name: 'mode', type: 'select', required: true, options: ['test', 'live'], index: true },
    { name: 'status', type: 'select', required: true, options: ['pending', 'paid', 'expired'], defaultValue: 'pending' },
    { name: 'fulfilledAt', type: 'date' },
    { name: 'easyParcel', type: 'json', admin: { hidden: true } },
    { name: 'deliveryAddress', type: 'json', admin: { readOnly: true } },
    ...(process.env.SHOPPER_SHIPPING_QUOTES === 'true' ? [{ name: 'shippingPlan', type: 'json' as const, admin: { readOnly: true } }] : []),
    { name: 'fulfilledBy', type: 'relationship', relationTo: 'users' },
    { name: 'amount', type: 'number', required: true },
    { name: 'currency', type: 'text', required: true },
    { name: 'items', type: 'json', required: true },
  ],
}
