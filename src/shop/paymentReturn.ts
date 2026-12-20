import { getPayload } from 'payload'

import config from '@/payload.config'
import { isChipId } from './chip'

type Mode = 'test' | 'live'
type PaymentReturn = { id: string; provider: 'stripe' | 'chip'; mode: Mode }

export function findPaymentReturn({ session, chip }: { session?: unknown; chip?: unknown },
  mode: Mode | undefined, chipEnabled: boolean): PaymentReturn | undefined {
  if (session !== undefined && chip !== undefined) return
  if (chipEnabled && isChipId(chip)) return { id: chip, provider: 'chip', mode: 'test' }
  if (mode && typeof session === 'string' && /^cs_(test|live)_[a-zA-Z0-9]{1,200}$/.test(session) &&
      session.startsWith(`cs_${mode}_`)) return { id: session, provider: 'stripe', mode }
}

export async function isPaymentConfirmed({ id, provider, mode }: PaymentReturn) {
  const payload = await getPayload({ config })
  // Guest checkout exposes only confirmation for the opaque return ID, never order details.
  const { totalDocs } = await payload.count({ collection: 'orders', overrideAccess: true, where: {
    provider: { equals: provider }, mode: { equals: mode }, status: { equals: 'paid' },
    ...(provider === 'chip' ? { chipReference: { equals: `shop-${id}` } } : { stripeSession: { equals: id } }),
  } })
  return totalDocs === 1
}
