import type { ActualParcel } from './parcelAssignments'
import type { Shipment, ShippingDraft } from './easyparcel'

export const shipmentStatuses = {
  collected: ['collected'],
  inTransit: ['delivery in transit', 'in transit'],
  delivered: ['delivered', 'parcel collected by recipient'],
  exception: ['cancelled', 'cancel', 'returned', 'on hold', 'drop off'],
} as const

export function shipmentPhase(status: unknown): keyof typeof shipmentStatuses | 'booked' {
  const value = typeof status === 'string' ? status.trim().toLowerCase() : ''
  for (const phase of Object.keys(shipmentStatuses) as (keyof typeof shipmentStatuses)[]) {
    if ((shipmentStatuses[phase] as readonly string[]).includes(value)) return phase
  }
  return 'booked'
}

export const shipmentStatusByCode: Readonly<Partial<Record<number, string>>> = {
  0: 'Cancelled', 2: 'To Be Collected', 3: 'Collected', 4: 'Delivery In Transit',
  5: 'Delivered', 6: 'Returned', 7: 'Schedule In Arrangement', 8: 'On Hold', 11: 'Drop Off',
}

export type TrackingEvent = { status: string; at: string }

export type Shipping = { account: string; key: string } & (
  { stage: 'quoted'; expires: number; draft: ShippingDraft } |
  { stage: 'submitting'; service: string; staff: number } |
  { stage: 'booked'; service: string; staff: number; result: Shipment }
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