'use client'

import { useState } from 'react'
import { useFormStatus } from 'react-dom'
import type { Rate } from '@/staff/easyparcel'

function BookButton({ ready }: { ready: boolean }) {
  const { pending } = useFormStatus()
  return <button name="command" value="bookPickup" disabled={!ready || pending}>{pending ? 'Booking pickup…' : 'Book pickup'}</button>
}

export function PickupReview({ action, revision, date, parcels, paid, live, allParcels }: {
  action: (data: FormData) => Promise<void>; revision: string; date: string
  parcels: { index: number; rates: Rate[]; preferred: string }[]; paid: number; live: boolean; allParcels: boolean
}) {
  const [choices, setChoices] = useState<Record<number, string>>({})
  const selected = parcels.map(p => p.rates.find(r => r.service === (choices[p.index] ?? p.preferred)))
  const ready = selected.every(Boolean)
  const total = selected.reduce((sum, rate) => sum + Math.round((rate?.price ?? 0) * 100), 0)
  const money = (cents: number) => `RM ${(cents / 100).toFixed(2)}`
  return <form action={action} className="staff-form">
    <h3>Review pickup · {date}</h3>
    <input type="hidden" name="revision" value={revision} />
    {parcels.map(({ index, rates, preferred }) => preferred ? <p key={index}>
      Parcel {index + 1}: {rates[0].name} · {money(Math.round(rates[0].price * 100))}
      <input type="hidden" name={`service-${index}`} value={preferred} />
    </p> : rates.length ? <label key={index}>Parcel {index + 1}: original courier unavailable
      <select name={`service-${index}`} required value={choices[index] ?? ''} onChange={e => setChoices({ ...choices, [index]: e.target.value })}>
        <option value="" disabled>Choose a replacement</option>
        {rates.map(rate => <option key={rate.service} value={rate.service}>{rate.name} · {money(Math.round(rate.price * 100))}</option>)}
      </select>
    </label> : <p key={index}>Parcel {index + 1}: no eligible courier. Try another pickup date.</p>)}
    <p aria-live="polite">{ready ? `Estimated courier total for these parcels: ${money(total)}.` : 'Select a courier for each parcel to see the total.'} Customer paid {money(paid)} for delivery; their total stays unchanged.</p>
    {allParcels && ready && total > paid && <p>The store covers the difference of {money(total - paid)}.</p>}
    {live && <p>Confirming charges the live EasyParcel account.</p>}
    <BookButton ready={ready} />
  </form>
}
