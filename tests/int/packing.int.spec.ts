// @vitest-environment node
import { expect, it } from 'vitest'
import { packOrder, type PackingUnit } from '@/shop/packing'

const inner = { length: 10, width: 6, height: 2 }
const outer = { length: 11, width: 7, height: 3 }
const carton = { name: 'flat', inner, outer, tareWeight: 0.1, maxWeight: 0.7 }
const unit: PackingUnit = {
  productId: 1,
  variantId: 'blue',
  name: 'Blue shirt',
  quantity: 2,
  unitAmount: 1099,
  spec: { weight: 0.3, length: 2, width: 3, height: 10 },
}

it('rotates onto the carton floor and reports outer dimensions, exact gross weight and MYR', () => {
  expect(packOrder([unit], [carton])).toEqual([{
    carton: 'flat',
    parcel: { ...outer, weight: 0.7 },
    value: 21.98,
    content: '2 × Blue shirt',
  }])
})

it('splits into two cartons when either its exact width or gross weight limit is exceeded', () => {
  const other = { ...unit, productId: 2, name: 'Red shirt', quantity: 1, unitAmount: 550 }
  const order = [{ ...unit, quantity: 1 }, other]
  const expected = [
    { carton: 'flat', parcel: { ...outer, weight: 0.4 }, value: 10.99, content: '1 × Blue shirt' },
    { carton: 'flat', parcel: { ...outer, weight: 0.4 }, value: 5.5, content: '1 × Red shirt' },
  ]
  expect(packOrder(order, [{ ...carton, inner: { ...inner, width: 5.999 } }])).toEqual(expected)
  expect(packOrder(order, [{ ...carton, maxWeight: 0.699 }])).toEqual(expected)
})

it('fails closed for unshippable items, missing measurements, invalid cartons or abusive quantities', () => {
  expect(packOrder([unit], [{ ...carton, inner: { ...inner, length: 9.999 } }])).toBeNull()
  expect(packOrder([unit], [{ ...carton, maxWeight: 0.399 }])).toBeNull()
  expect(packOrder([{ ...unit, spec: null }], [carton])).toBeNull()
  expect(packOrder([{ ...unit, spec: { ...inner, weight: 0.0009 } }], [carton])).toBeNull()
  expect(packOrder([unit], [{ ...carton, outer: { ...outer, height: 1 } }])).toBeNull()
  expect(packOrder([{ ...unit, quantity: Number.MAX_SAFE_INTEGER }], [carton])).toBeNull()
  expect(packOrder(Array(21).fill(unit), [carton])).toBeNull()
})

it('chooses the smallest fitting carton regardless of configuration order', () => {
  const large = { ...carton, name: 'large', outer: { ...outer, width: 20 } }
  for (const boxes of [[large, carton], [carton, large]]) {
    expect(packOrder([unit], boxes)?.map(p => p.carton)).toEqual(['flat'])
  }
  expect(packOrder([unit], [{ ...carton, maxWeight: 0.4 }, { ...carton, name: 'second' }])?.map(p => p.carton)).toEqual(['second'])
})
