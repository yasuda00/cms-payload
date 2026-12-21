import type { Parcel, Rate } from '@/staff/easyparcel'

export type ShippingPlan = {
  account: string
  shippingAmount: number
  parcels: { carton: string; parcel: Parcel; value: number; content: string; rate: Rate }[]
}
