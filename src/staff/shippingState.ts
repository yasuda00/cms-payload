import type { ActualParcel } from './parcelAssignments'
import type { Shipment, ShippingDraft } from './easyparcel'

type ShipmentWithLabel = Shipment & { labelUrl?: string }

export type Shipping = { account: string; key: string } & (
  { stage: 'quoted'; expires: number; draft: ShippingDraft } |
  { stage: 'submitting'; service: string; staff: number } |
  { stage: 'booked'; service: string; staff: number; result: ShipmentWithLabel }
)

export type ParcelShipping = Shipping & { parcel: ShippingDraft['parcel'] }
export type PackagedShipping = { stage: 'packaged'; account: string; parcels: (ParcelShipping | null)[]; actual?: ActualParcel[]; revision?: string; pickupDate?: string }

export function shipmentLabelUrl(value: unknown) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
  } catch { return null }
}

// Pass this only an owned, paid order's easy_parcel; never return the stored staff state itself.
export function shopperShipping(value: unknown) {
  if (!value || typeof value !== 'object') return []
  const state = value as Shipping | PackagedShipping
  const parcels = state.stage === 'packaged' ? state.parcels : [state]
  if (!Array.isArray(parcels)) return []
  return parcels.flatMap((parcel, index) => {
    if (parcel?.stage !== 'booked' || typeof parcel.result?.order !== 'string' || !parcel.result.order ||
      typeof parcel.result?.shipment !== 'string' || !parcel.result.shipment) return []
    return [{ parcel: index + 1, stage: 'booked' as const,
      awb: typeof parcel.result.awb === 'string' ? parcel.result.awb || null : null,
      status: typeof parcel.result.status === 'string' ? parcel.result.status || null : null }]
  })
}