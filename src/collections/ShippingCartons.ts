import type { CollectionConfig } from 'payload'

import { ValidationError } from 'payload'
import { canFulfill } from '../staff/fulfillment'
import { isShippingCarton } from '../shop/packing'

const allowed: NonNullable<CollectionConfig['access']>['read'] = ({ req }) => canFulfill(req.user)
export const cartonMeasurements = ['innerLength', 'innerWidth', 'innerHeight', 'outerLength', 'outerWidth', 'outerHeight', 'tareWeight', 'maxWeight'] as const

export const ShippingCartons: CollectionConfig = {
  slug: 'shipping-cartons',
  lockDocuments: false,
  admin: { group: 'Storefront', useAsTitle: 'name' },
  access: { read: allowed, create: allowed, update: allowed, delete: () => false },
  hooks: { beforeChange: [({ data, originalDoc }) => {
    if (!isShippingCarton({ ...originalDoc, ...data })) throw new ValidationError({ errors: [{
      path: 'name', message: 'Use positive measurements with up to three decimals, outer sides at least as large as inner sides, and a packed weight limit above the empty weight.',
    }] })
    return data
  }] },
  fields: [
    { name: 'name', type: 'text', required: true, unique: true, maxLength: 100 },
    ...cartonMeasurements
      .map(name => ({ name, type: 'number' as const, required: true, min: 0.001, admin: { description: name.endsWith('Weight') ? 'Kilograms (kg)' : 'Centimetres (cm)' } })),
    { name: 'active', type: 'checkbox', defaultValue: true, admin: { position: 'sidebar' } },
  ],
}