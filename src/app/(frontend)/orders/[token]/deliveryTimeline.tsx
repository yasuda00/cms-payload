'use client'

import { useEffect, useState } from 'react'
import type { GuestDelivery } from '@/shop/guestTracking'

const stages = {
  preparing: 'Preparing', packed: 'Packed', booked: 'Pickup booked', collected: 'Collected by courier',
  inTransit: 'In transit', delivered: 'Delivered', exception: 'Delivery issue',
}
const time = new Intl.DateTimeFormat('en-MY', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' })

export function DeliveryTimeline({ token, initial }: { token: string; initial: GuestDelivery }) {
  const [delivery, setDelivery] = useState<GuestDelivery | null>(initial)
  const finished = !delivery || delivery.delivered
  useEffect(() => {
    if (finished) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        if (document.visibilityState === 'visible') {
          const res = await fetch(`/orders/${token}/tracking`, { cache: 'no-store', signal: controller.signal })
          if (res.status === 404) setDelivery(null)
          else if (res.ok) setDelivery(await res.json())
        }
      } catch {
        // Keep the last known status during transient failures.
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 60_000)
      }
    }
    timer = setTimeout(poll, 60_000)
    return () => { clearTimeout(timer); controller.abort() }
  }, [finished, token])

  return <section aria-label="Delivery tracking">
    <h2>Delivery</h2>
    {delivery ? <>
      {delivery.delivered && <p>All parcels delivered.</p>}
      <ol>
        {delivery.parcels.map((parcel, index) => <li key={index}>
          <strong>Parcel {index + 1}: {stages[parcel.phase]}</strong>
          {parcel.courier && <> · {parcel.courier}</>}
          {parcel.awb && <> · Tracking number: <strong>{parcel.awb}</strong></>}
          {parcel.events.length > 0 && <ol aria-label={`Tracking events for parcel ${index + 1}`}>
            {parcel.events.map((event, i) => <li key={i}>{event.status} · <time dateTime={event.at}>{time.format(new Date(event.at))} MYT</time></li>)}
          </ol>}
        </li>)}
      </ol>
    </> : <p>This tracking link is no longer available.</p>}
  </section>
}
