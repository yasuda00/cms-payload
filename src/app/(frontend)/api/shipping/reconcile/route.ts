import { getPayload } from 'payload'
import config from '@/payload.config'
import { refreshShippingTracking } from '@/shop/refreshShippingTracking'

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response(null, { status: 401 })
  }
  try {
    const result = await refreshShippingTracking(await getPayload({ config }))
    return Response.json(result, { status: result.failed ? 502 : 200, headers: { 'Cache-Control': 'no-store' } })
  } catch {
    console.error('Shipping tracking reconciliation could not finish')
    return new Response(null, { status: 500 })
  }
}
