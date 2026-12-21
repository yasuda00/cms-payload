import type { Parcel } from './easyparcel'

export const MAX_SHIPMENT_PARCELS = 10
export type ActualParcel = { parcel: Parcel; value: number; content: string }

export function assignParcels(items: unknown, input: unknown): ActualParcel[] | null {
  if (!Array.isArray(items) || !items.length || !Array.isArray(input) || !input.length || input.length > MAX_SHIPMENT_PARCELS) return null
  const remaining = items.map(line => line?.quantity)
  if (items.some(line => !line || typeof line.name !== 'string' || !Number.isSafeInteger(line.quantity) || line.quantity < 1 ||
    !Number.isSafeInteger(line.unitAmount) || line.unitAmount < 0)) return null
  const result: ActualParcel[] = []
  for (const entry of input) {
    if (!entry || !Array.isArray(entry.quantities) || entry.quantities.length !== items.length) return null
    const measurements = ['weight', 'length', 'width', 'height'] as const
    const parcel = Object.fromEntries(measurements.map(key => [key, entry[key]])) as Parcel
    if (Object.values(parcel).some(n => typeof n !== 'number' || n < 0.001 || n > 9999.999 || Math.round(n * 1000) / 1000 !== n)) return null
    let value = 0
    const content: string[] = []
    for (let index = 0; index < items.length; index++) {
      const count = entry.quantities[index]
      if (!Number.isSafeInteger(count) || count < 0 || count > remaining[index]) return null
      remaining[index] -= count
      if (count) {
        value += count * items[index].unitAmount
        content.push(`${count} × ${items[index].name}`)
      }
    }
    if (!content.length || !Number.isSafeInteger(value)) return null
    result.push({ parcel, value: value / 100, content: content.join(', ').slice(0, 100) })
  }
  return remaining.every(n => n === 0) ? result : null
}
