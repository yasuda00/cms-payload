import { getPayload } from 'payload'
import config from '@/payload.config'
import { guestTracking, trackingHeaders, validTrackingToken } from '@/shop/guestTracking'

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const order = validTrackingToken(token) ? await guestTracking(await getPayload({ config }), token) : null
  return order ? Response.json(order.delivery, { headers: trackingHeaders })
    : new Response(null, { status: 404, headers: trackingHeaders })
}
