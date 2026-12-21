import { getPayload } from 'payload'

import config from '@/payload.config'
import { reconcileInventory } from '@/shop/reconcileInventory'

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response(null, { status: 401 })
  }
  try {
    const results = await reconcileInventory(await getPayload({ config }))
    return Response.json({ checked: results.length, settled: results.filter(result => result === true).length }, {
      status: results.includes(null) ? 502 : 200, headers: { 'Cache-Control': 'no-store' },
    })
  } catch {
    console.error('Inventory reconciliation could not finish')
    return new Response(null, { status: 500 })
  }
}
