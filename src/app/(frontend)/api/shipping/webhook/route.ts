import { createHmac, timingSafeEqual } from 'node:crypto'
import { getPayload } from 'payload'
import config from '@/payload.config'
import { applyShippingEvent, parseShippingEvent } from '@/shop/shippingWebhook'
import { easyParcelAccount, easyParcelWebhookSecret } from '@/staff/easyparcel'

export async function POST(request: Request) {
  const shipping = easyParcelAccount()
  if (!shipping) return new Response(null, { status: 503 })
  const secret = easyParcelWebhookSecret(shipping.prefix)
  if (!secret) return new Response(null, { status: 503 })

  const signature = request.headers.get('easyparcel-signature')?.match(/^t=(\d{1,12}),\s*v1=([a-f0-9]{64})$/i)
  const id = request.headers.get('easyparcel-webhook-id')
  if (!signature || !id || !/^[\w-]{1,128}$/.test(id) || Math.abs(Date.now() / 1000 - Number(signature[1])) > 300) {
    return new Response(null, { status: 401 })
  }
  // Bound the raw stream before parsing or authenticating its exact bytes.
  const reader = request.body?.getReader()
  if (!reader) return new Response(null, { status: 400 })
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 256 * 1024) {
      await reader.cancel()
      return new Response(null, { status: 413 })
    }
    chunks.push(value)
  }
  const body = Buffer.concat(chunks)
  const expected = createHmac('sha256', secret).update(`${signature[1]}.`).update(body).digest()
  if (!timingSafeEqual(expected, Buffer.from(signature[2], 'hex'))) return new Response(null, { status: 401 })

  let input: unknown
  try { input = JSON.parse(body.toString('utf8')) } catch { return new Response(null, { status: 400 }) }
  const event = parseShippingEvent(input)
  if (!event) return new Response(null, { status: 200 })
  try {
    const found = await applyShippingEvent(await getPayload({ config }), shipping, event, id)
    // The notification can beat the booking response; ask EasyParcel to retry until the reference is saved.
    return new Response(null, { status: found ? 200 : 503 })
  } catch {
    console.error('[shipping-webhook] could not save event')
    return new Response(null, { status: 503 })
  }
}
