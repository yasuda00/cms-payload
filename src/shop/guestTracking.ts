import type { Payload } from 'payload'
import { shipmentPhase, type PackagedShipping, type Shipping } from '@/staff/shippingState'

type Order = {
  id: number; amount: string; currency: string; mode: 'test' | 'live'; easy_parcel: Shipping | PackagedShipping | null
  shipping_plan: { parcels: unknown[]; shippingAmount: number }
}

export function validTrackingToken(token: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(token)
}

export const trackingHeaders = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' }

export async function guestTracking(payload: Payload, token: string) {
  if (!validTrackingToken(token)) return null
  const { rows: [order] } = await payload.db.pool.query<Order>(`SELECT id, amount, currency, mode, easy_parcel, shipping_plan
    FROM orders WHERE tracking_token = $1::uuid AND status = 'paid'`, [token]).catch((error: unknown) => {
    // Shipping may not be migrated on a flag-off deployment.
    if (error && typeof error === 'object' && 'code' in error && error.code === '42703') return { rows: [] }
    throw error
  })
  if (!Array.isArray(order?.shipping_plan?.parcels)) return null
  const state = order.easy_parcel
  const packed = state?.stage === 'packaged' && Array.isArray(state.parcels) ? state : null
  const count = (packed?.actual ?? packed?.parcels ?? order.shipping_plan.parcels).length
  const parcels = Array.from({ length: count }, (_, index) => {
    const parcel = packed ? packed.parcels[index] : index === 0 ? state : null
    const result = parcel?.stage === 'booked' ? parcel.result : null
    if (!result?.shipment || !result.order) return {
      phase: packed?.pickupDate ? 'packed' as const : 'preparing' as const, awb: null, courier: null, events: [],
    }
    return { phase: shipmentPhase(result.status), awb: result.awb || null, courier: result.courier || null,
      events: (result.events ?? []).map(({ status, at }) => ({ status, at })) }
  })
  return { id: order.id, amount: Number(order.amount), currency: order.currency.toUpperCase(), mode: order.mode,
    deliveryPaid: order.shipping_plan.shippingAmount,
    delivery: { parcels, delivered: parcels.length > 0 && parcels.every(parcel => parcel.phase === 'delivered') } }
}

export type GuestDelivery = NonNullable<Awaited<ReturnType<typeof guestTracking>>>['delivery']
